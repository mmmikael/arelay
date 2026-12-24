import { McpServer } from '@modelcontextprotocol/sdk/server/mcp.js';
import { StdioServerTransport } from '@modelcontextprotocol/sdk/server/stdio.js';
import { readFile } from 'node:fs/promises';
import { basename } from 'node:path';
import { z } from 'zod';
import { ArelayClient, type DeliverFile, type HumanResponse } from './client.js';
import { PACKAGE_VERSION } from './version.js';

const fileInput = z
	.object({
		path: z.string().optional().describe('Path to a file on disk to deliver.'),
		filename: z
			.string()
			.optional()
			.describe(
				'Filename shown in the inbox. Required for inline content; defaults to the basename of path.'
			),
		content: z
			.string()
			.optional()
			.describe('Inline file content (UTF-8 text). Use path for binary files.'),
		content_type: z
			.string()
			.optional()
			.describe('MIME type; guessed from the filename when omitted.')
	})
	.describe('A file to deliver: either {path} or {filename, content}.');

async function resolveFile(input: z.infer<typeof fileInput>): Promise<DeliverFile> {
	if (input.path) {
		return {
			filename: input.filename ?? basename(input.path),
			content: new Uint8Array(await readFile(input.path)),
			contentType: input.content_type
		};
	}
	if (input.filename && input.content !== undefined) {
		return { filename: input.filename, content: input.content, contentType: input.content_type };
	}
	throw new Error('Each file needs either a path, or a filename plus inline content.');
}

const inlineImageInput = z
	.object({
		cid: z
			.string()
			.describe('Identifier referenced in html as <img src="cid:CID">; replaced with the image.'),
		path: z.string().describe('Path to an image file on disk to inline (png, jpg, gif, or webp).')
	})
	.describe('An on-disk image to inline into the html body.');

const INLINE_IMAGE_MIME: Record<string, string> = {
	png: 'image/png',
	jpg: 'image/jpeg',
	jpeg: 'image/jpeg',
	gif: 'image/gif',
	webp: 'image/webp'
};

// Mirrors the relay's inline-attachment limits (email-review-relay validate.ts) so
// oversized images fail here with an actionable message instead of a server 400.
const MAX_INLINE_IMAGE_BYTES = 5 * 1024 * 1024;
const MAX_INLINE_IMAGES_TOTAL_BYTES = 10 * 1024 * 1024;

function formatMb(bytes: number): string {
	return `${(bytes / (1024 * 1024)).toFixed(1)} MB`;
}

/**
 * Inline on-disk images into the html by replacing each `cid:<cid>` reference with
 * a base64 data URI read from disk. The Email Review Relay send pipeline converts
 * those data URIs back into proper CID inline attachments (see
 * extractInlineDataImages), so the caller passes a file path instead of embedding
 * hundreds of kilobytes of base64 in the tool call.
 */
export async function applyInlineImages(
	html: string,
	images: Array<z.infer<typeof inlineImageInput>> | undefined
): Promise<string> {
	if (!images?.length) return html;
	let result = html;
	let totalBytes = 0;
	for (const image of images) {
		const extension = image.path.split('.').pop()?.toLowerCase() ?? '';
		const mime = INLINE_IMAGE_MIME[extension];
		if (!mime) {
			throw new Error(`Unsupported inline image type ".${extension}" for cid "${image.cid}".`);
		}
		const bytes = await readFile(image.path);
		if (bytes.length > MAX_INLINE_IMAGE_BYTES) {
			throw new Error(
				`Inline image "${image.path}" is ${formatMb(bytes.length)}; the relay accepts at most ` +
					`${formatMb(MAX_INLINE_IMAGE_BYTES)} per image. Compress or resize it and retry.`
			);
		}
		totalBytes += bytes.length;
		if (totalBytes > MAX_INLINE_IMAGES_TOTAL_BYTES) {
			throw new Error(
				`Inline images total more than ${formatMb(MAX_INLINE_IMAGES_TOTAL_BYTES)} combined ` +
					`(${formatMb(totalBytes)} so far at "${image.path}"). Reduce image size or count and retry.`
			);
		}
		const base64 = Buffer.from(bytes).toString('base64');
		result = result.split(`cid:${image.cid}`).join(`data:${mime};base64,${base64}`);
	}
	return result;
}

function textResult(value: unknown) {
	return { content: [{ type: 'text' as const, text: JSON.stringify(value, null, 2) }] };
}

function errorResult(err: unknown) {
	return {
		content: [{ type: 'text' as const, text: err instanceof Error ? err.message : String(err) }],
		isError: true
	};
}

const MAX_WAIT_SECONDS = 50;

const replacesInput = z
	.string()
	.optional()
	.describe('session_id of the rejected or withdrawn request that this one corrects.');

/** Explains a response, so the agent knows what to do next. */
export function describeResponse(response: HumanResponse): string {
	const { status, type } = response;
	if (response.replyUnreadable) {
		return (
			'The human replied, but this machine does not have the key for that request, so the reply ' +
			'cannot be read here. Ask them directly.'
		);
	}
	if (status === 'pending') {
		return 'No response yet. Continue with other work and call get_response again later.';
	}
	if (status === 'expired') {
		return 'The question expired without an answer. Do not treat this as approval.';
	}
	if (status === 'withdrawn') {
		return 'You withdrew this request. The human did not decide on it.';
	}
	if (status === 'rejected') {
		return response.reply?.text
			? 'Rejected, with a note. If the note asks for changes, submit a corrected version with replaces set to this session_id.'
			: 'Rejected without a note. Do not submit it again unless the human asks for it.';
	}
	if (status === 'failed') {
		return 'Approved, but it failed. The human can try again in the portal.';
	}
	if (status === 'approved') return 'Approved and being carried out. Not confirmed yet.';
	if (status === 'answered') return 'The human answered.';
	return type === 'email_draft' ? 'Approved and sent.' : 'Approved and paid.';
}

function responseResult(response: HumanResponse) {
	return {
		session_id: response.sessionId,
		type: response.type,
		status: response.status,
		final: response.final,
		choice: response.reply?.choice,
		text: response.reply?.text,
		error: response.error ?? undefined,
		note: describeResponse(response)
	};
}

/** One at a time, and one failure does not stop the rest. */
export async function withdrawAll(client: ArelayClient, sessionIds: string[], reason?: string) {
	const results: Array<{ session_id: string; withdrawn: boolean; error?: string }> = [];
	for (const session_id of new Set(sessionIds)) {
		try {
			await client.withdraw(session_id, { reason });
			results.push({ session_id, withdrawn: true });
		} catch (err) {
			const error = err instanceof Error ? err.message : String(err);
			results.push({ session_id, withdrawn: false, error });
		}
	}
	return results;
}

export async function runMcpServer(env: NodeJS.ProcessEnv = process.env): Promise<void> {
	const server = new McpServer({ name: 'arelay', version: PACKAGE_VERSION });

	// Token problems should surface as tool errors with a fix hint, not crash
	// the server at startup (the host shows startup failures poorly).
	// One client, so reply keys stay in memory when the disk is read-only.
	let client: ArelayClient | null = null;
	const getClient = (): ArelayClient => (client ??= ArelayClient.fromEnv(env));

	server.registerTool(
		'deliver_to_inbox',
		{
			title: 'Deliver files to the Agent Relay inbox',
			description:
				"Deliver finished work (reports, files, artifacts) to the human's end-to-end encrypted Agent Relay inbox. " +
				'Creates a new session unless session_id is given. Use this when work is complete and a human should receive the result.',
			inputSchema: {
				title: z.string().describe('Short human-readable title for the delivery session.'),
				summary: z
					.string()
					.optional()
					.describe('One or two sentences on what was delivered and why.'),
				session_id: z
					.string()
					.optional()
					.describe('Existing session id to add files to instead of creating a new session.'),
				files: z.array(fileInput).min(1).describe('Files to deliver.'),
				thread: z
					.string()
					.optional()
					.describe(
						'Name of a job that delivers regularly, such as "nightly-audit". Use the same name every time: the ' +
							'inbox then shows only the newest delivery and folds the earlier ones. New sessions only.'
					),
				attention: z
					.enum(['info', 'problem'])
					.optional()
					.describe(
						'Default "info": finished work to read when they have time. "problem" interrupts the human with a ' +
							'notification: use it only when something broke, or will break unless they act. A finding, a ' +
							'warning or an important report is "info". If you need a decision, use ask_human instead. ' +
							'New sessions only.'
					),
				allow_reply: z
					.boolean()
					.optional()
					.describe(
						'Show a reply box. Set it only when you will read the reply with get_response. New sessions only.'
					)
			}
		},
		async (args) => {
			try {
				const client = getClient();
				const files = await Promise.all(args.files.map(resolveFile));
				const result = await client.deliver({
					title: args.title,
					summary: args.summary,
					sessionId: args.session_id,
					files,
					allowReply: args.allow_reply,
					problem: args.attention === 'problem',
					thread: args.thread
				});
				return textResult({
					session_id: result.sessionId,
					portal_url: result.portalUrl,
					delivered: result.artifacts.map((artifact) => artifact.filename),
					note: 'Share the portal_url with the human; they unlock it with their passkey.'
				});
			} catch (err) {
				return errorResult(err);
			}
		}
	);

	server.registerTool(
		'ask_human',
		{
			title: 'Ask the human a question',
			description:
				'Ask the human a question in their Agent Relay inbox when you cannot continue without a decision ' +
				'that is theirs to make. They get a notification and can answer from a phone. Returns at once: read ' +
				'the answer with get_response. Ask one thing at a time, and do not ask what you can find out yourself.',
			inputSchema: {
				question: z.string().min(1).describe('One clear question.'),
				context: z
					.string()
					.optional()
					.describe('What they need to know to answer, assuming they have not followed your work.'),
				options: z
					.array(z.string().min(1).max(200))
					.max(4)
					.optional()
					.describe('Up to four suggested answers. They can also write their own.'),
				expires_in_minutes: z
					.number()
					.int()
					.min(2)
					.max(43_200)
					.optional()
					.describe('Close the question after this time. No answer is never approval.'),
				files: z.array(fileInput).optional().describe('Files they need to see to answer.')
			}
		},
		async (args) => {
			try {
				const files = await Promise.all((args.files ?? []).map(resolveFile));
				const result = await getClient().askQuestion({
					question: args.question,
					context: args.context,
					options: args.options,
					expiresInMinutes: args.expires_in_minutes,
					files
				});
				return textResult({
					session_id: result.sessionId,
					portal_url: result.portalUrl,
					status: 'pending',
					note: 'Call get_response with this session_id to read the answer.'
				});
			} catch (err) {
				return errorResult(err);
			}
		}
	);

	server.registerTool(
		'get_response',
		{
			title: 'Read the human response',
			description:
				'Read what the human decided or answered on a question, email draft, spend request, or a delivery ' +
				'sent with allow_reply. Waits up to wait_seconds, then returns status "pending" so you can carry on ' +
				'and check again. A rejection can include a note on what to change.',
			inputSchema: {
				session_id: z.string().describe('The session_id returned when you submitted it.'),
				wait_seconds: z
					.number()
					.int()
					.min(0)
					.max(MAX_WAIT_SECONDS)
					.optional()
					.describe('How long to wait for a response. Default 0, at most 50.')
			}
		},
		async (args) => {
			try {
				const response = await getClient().waitForResponse(args.session_id, {
					timeoutMs: (args.wait_seconds ?? 0) * 1000
				});
				return textResult(responseResult(response));
			} catch (err) {
				return errorResult(err);
			}
		}
	);

	server.registerTool(
		'withdraw_request',
		{
			title: 'Withdraw requests',
			description:
				'Take back questions, email drafts or spend requests that you submitted and that still wait for ' +
				'the human, so they do not have to reject each one. Use it when a request is wrong, outdated or no ' +
				'longer needed. It stays visible to the human as withdrawn. It fails when they already decided. To ' +
				'correct a request, withdraw it, then submit the new one with replaces.',
			inputSchema: {
				session_ids: z
					.array(z.string())
					.min(1)
					.max(50)
					.describe('The session_ids returned when you submitted them.'),
				reason: z
					.string()
					.max(500)
					.optional()
					.describe('Short reason, shown to the human. Encrypted.')
			}
		},
		async (args) => {
			try {
				const results = await withdrawAll(getClient(), args.session_ids, args.reason);
				return { ...textResult(results), isError: results.every((result) => !result.withdrawn) };
			} catch (err) {
				return errorResult(err);
			}
		}
	);

	server.registerTool(
		'list_inbox_sessions',
		{
			title: 'List inbox sessions',
			description:
				'List delivery sessions in the Agent Relay inbox (ids, timestamps, read state). ' +
				'Titles are end-to-end encrypted and cannot be read by agents.',
			inputSchema: {}
		},
		async () => {
			try {
				const sessions = await getClient().listSessions();
				return textResult(
					sessions.map((session) => ({
						session_id: session.id,
						is_read: session.is_read,
						created_at: session.created_at,
						updated_at: session.updated_at
					}))
				);
			} catch (err) {
				return errorResult(err);
			}
		}
	);

	server.registerTool(
		'submit_email_draft',
		{
			title: 'Submit an email draft for human review',
			description:
				'Submit an outbound email draft to the Agent Relay inbox for human approval before it is sent ' +
				'(requires the Email Review Relay plugin, enabled on arelay.app). Nothing is sent until the human approves.',
			inputSchema: {
				to: z.string().describe('Recipient email address.'),
				cc: z.string().optional().describe('CC email address.'),
				bcc: z
					.string()
					.optional()
					.describe('BCC email address (e.g. to keep a copy for the sender).'),
				from_email: z
					.string()
					.describe('Sender email address (must be one the account can send from).'),
				from_name: z.string().optional().describe('Sender display name.'),
				subject: z.string().describe('Email subject.'),
				html: z.string().describe('HTML body of the email.'),
				text: z.string().optional().describe('Plain-text body.'),
				replaces: replacesInput,
				idempotency_key: z
					.string()
					.optional()
					.describe(
						'Stable key so retries return the existing draft instead of creating duplicates.'
					),
				inline_images: z
					.array(inlineImageInput)
					.optional()
					.describe(
						'On-disk images to inline into the html body. Each replaces a <img src="cid:CID"> ' +
							'reference with its base64 data URI (delivered as a CID inline attachment), so you ' +
							'pass a file path instead of embedding base64 in this call.'
					)
			}
		},
		async (args) => {
			try {
				const html = await applyInlineImages(args.html, args.inline_images);
				const result = await getClient().createEmailDraft({
					to: args.to,
					cc: args.cc,
					bcc: args.bcc,
					fromEmail: args.from_email,
					fromName: args.from_name,
					subject: args.subject,
					html,
					text: args.text,
					sessionSummary: `To: ${args.to}`,
					idempotencyKey: args.idempotency_key,
					replaces: args.replaces
				});
				return textResult({
					session_id: result.sessionId,
					portal_url: result.portalUrl,
					draft_id: result.draft.id,
					status: result.draft.status,
					note: 'The email is NOT sent yet: the human must approve it. Read their decision with get_response.'
				});
			} catch (err) {
				return errorResult(err);
			}
		}
	);

	server.registerTool(
		'submit_spend_request',
		{
			title: 'Submit a spend request for human approval',
			description:
				"Propose a payment or purchase to the human's Agent Relay inbox for approval before any money moves " +
				'(requires the Spend Review Relay plugin). Nothing is charged until the human approves; on approval a ' +
				"Stripe PaymentIntent is created in the account's Stripe (test) mode. Use this whenever an autonomous " +
				'action would spend money.',
			inputSchema: {
				payee: z
					.string()
					.describe('Who is being paid or what is being purchased, e.g. "OpenAI API credits".'),
				amount_minor: z
					.number()
					.int()
					.positive()
					.describe('Amount in the smallest currency unit (cents for USD). $49.00 = 4900.'),
				currency: z.string().describe('Three-letter ISO currency code, e.g. "usd".'),
				description: z.string().describe('Why this spend is needed — shown to the human reviewer.'),
				replaces: replacesInput,
				idempotency_key: z
					.string()
					.optional()
					.describe('Stable key so retries return the existing request instead of duplicating.')
			}
		},
		async (args) => {
			try {
				const formatted = `${args.currency.toUpperCase()} ${(args.amount_minor / 100).toFixed(2)}`;
				const result = await getClient().createSpendRequest({
					payee: args.payee,
					amountMinor: args.amount_minor,
					currency: args.currency,
					description: args.description,
					sessionSummary: `${args.payee} — ${formatted}`,
					idempotencyKey: args.idempotency_key,
					replaces: args.replaces
				});
				return textResult({
					session_id: result.sessionId,
					portal_url: result.portalUrl,
					request_id: result.request.id,
					status: result.request.status,
					note: 'NOT charged yet: the human must approve it before any money moves. Read their decision with get_response.'
				});
			} catch (err) {
				return errorResult(err);
			}
		}
	);

	await server.connect(new StdioServerTransport());
}
