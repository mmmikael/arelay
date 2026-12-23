import type { ApprovalProof } from '$lib/approval-proof';
import type { EmailDraftBundle } from '$lib/email-draft-bundle';
import type { encryptString } from '$lib/e2ee';
import { extractInlineDataImages, type EmailInlineAttachment } from '$lib/email-inline-images';
import { prepareHtmlBodyForEmail } from '$lib/preview-doc';

type RecipientPublicKey = Parameters<typeof encryptString>[1];
type EncryptStringFn = typeof encryptString;

export function buildEditableBundle(input: {
	to: string;
	cc: string;
	bcc: string;
	from_email: string;
	from_name: string | null;
	subject: string;
	html: string;
}): EmailDraftBundle {
	return {
		to: input.to.trim(),
		cc: parseRecipientInput(input.cc),
		bcc: parseRecipientInput(input.bcc),
		from_email: input.from_email.trim(),
		from_name: input.from_name?.trim() ? input.from_name.trim() : null,
		subject: input.subject.trim(),
		html: input.html
	};
}

export function parseRecipientInput(value: string): string[] {
	return value
		.split(/[;,]/)
		.map((recipient) => recipient.trim())
		.filter(Boolean);
}

export function reviewPayloadNeeded(
	agentBundle: EmailDraftBundle,
	editableBundle: EmailDraftBundle,
	bundleMatchesAgent: (a: EmailDraftBundle, b: EmailDraftBundle) => boolean
): EmailDraftBundle | null {
	return bundleMatchesAgent(editableBundle, agentBundle) ? null : editableBundle;
}

export async function persistEmailDraftReview(input: {
	sessionId: string;
	payload: EmailDraftBundle | null;
	publicKeyJwk: RecipientPublicKey;
	encryptString: EncryptStringFn;
}): Promise<void> {
	const body =
		input.payload === null
			? { encrypted: true, encrypted_review: null }
			: {
					encrypted: true,
					encrypted_review: await input.encryptString(
						JSON.stringify(input.payload),
						input.publicKeyJwk
					)
				};

	const res = await fetch(`/api/sessions/${input.sessionId}/email/review`, {
		method: 'PATCH',
		headers: { 'Content-Type': 'application/json' },
		body: JSON.stringify(body)
	});
	const result = await res.json();
	if (!res.ok) {
		throw new Error(result.error || 'Could not save draft');
	}
}

export function buildSentEmailBundle(
	editableBundle: EmailDraftBundle,
	html: string
): EmailDraftBundle & { attachments?: EmailInlineAttachment[] } {
	const prepared = extractInlineDataImages(html);
	return {
		...editableBundle,
		html: prepareHtmlBodyForEmail(prepared.html),
		attachments: prepared.attachments.length ? prepared.attachments : undefined
	};
}

/**
 * The agent's plain-text version, unless the body was edited: it would still carry
 * the original wording, which some mail apps show instead of the HTML.
 */
export function plainTextForSend(
	draft: { html: string; text: string | null },
	sentHtml: string
): string | null {
	return draft.html === sentHtml ? draft.text : null;
}

type SentBundle = EmailDraftBundle & { attachments?: EmailInlineAttachment[] };

/** The readable part of an approve request, which is also what a passkey signs. */
export function buildApproveFields(input: {
	sentBundle: SentBundle;
	plainText?: string | null;
	reviewVersion?: string;
}): Record<string, unknown> {
	const { sentBundle } = input;
	return {
		reviewVersion: input.reviewVersion,
		to: sentBundle.to,
		cc: sentBundle.cc.length ? sentBundle.cc : undefined,
		bcc: sentBundle.bcc.length ? sentBundle.bcc : undefined,
		from: {
			email: sentBundle.from_email,
			name: sentBundle.from_name ?? undefined
		},
		subject: sentBundle.subject,
		html: sentBundle.html,
		text: input.plainText?.trim() ? input.plainText : undefined,
		attachments: sentBundle.attachments
	};
}

export async function buildApproveRequestInit(input: {
	sentBundle: SentBundle;
	plainText?: string | null;
	reviewVersion?: string;
	encryptionVersion: string;
	publicKeyJwk: RecipientPublicKey | null;
	encryptString: EncryptStringFn;
	approval?: ApprovalProof;
}): Promise<RequestInit> {
	const init: RequestInit = { method: 'POST' };
	if (input.encryptionVersion !== 'e2ee-v1') {
		return init;
	}

	const payload = buildApproveFields(input);
	if (input.approval) payload.approval = input.approval;
	if (input.publicKeyJwk) {
		payload.encrypted_sent = await input.encryptString(
			JSON.stringify(input.sentBundle),
			input.publicKeyJwk
		);
	}
	init.headers = { 'Content-Type': 'application/json' };
	init.body = JSON.stringify(payload);
	return init;
}
