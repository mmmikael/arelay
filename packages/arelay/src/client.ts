import { createHmac } from 'node:crypto';
import {
	encryptBytes,
	encryptString,
	envelopeToPayload,
	type EncryptedEnvelope,
	type JsonWebKey
} from './e2ee.js';
import { guessContentType } from './content-type.js';
import {
	createReplyKeyPair,
	decryptReply,
	FileReplyKeyStore,
	MemoryReplyKeyStore,
	type Reply,
	type ReplyKeyStore
} from './replies.js';

export const DEFAULT_BASE_URL = 'https://arelay.app';

export type ArelayClientOptions = {
	/** Agent API token (`ar_...`), created in the portal under Account. */
	token: string;
	/** Relay base URL. Defaults to https://arelay.app; point at your own host when self-hosting. */
	baseUrl?: string;
	/** Override fetch (used in tests). */
	fetch?: typeof fetch;
	/** Keeps the private keys that open replies. In memory by default; fromEnv() uses files. */
	replyKeys?: ReplyKeyStore;
};

export type SessionView = {
	id: string;
	is_read: boolean;
	encryption_version: string;
	created_at: string;
	updated_at: string;
	delivery_type?: string;
};

export type DeliverFile = {
	filename: string;
	/** File content; strings are UTF-8 encoded. */
	content: Uint8Array | string;
	/** Defaults to a guess from the filename extension. */
	contentType?: string;
};

export type DeliverResult = {
	sessionId: string;
	portalUrl: string;
	artifacts: Array<{ id: string; filename: string }>;
};

/** What the CLI and the MCP server print after a delivery. */
export function deliveryReceipt({ sessionId, portalUrl, artifacts }: DeliverResult) {
	return {
		session_id: sessionId,
		portal_url: portalUrl,
		delivered: artifacts.map((artifact) => artifact.filename),
		artifacts: artifacts.map(({ id, filename }) => ({ id, filename }))
	};
}

export type QuestionInput = {
	question: string;
	/** What the human needs to know to answer. */
	context?: string;
	/** Up to four suggested answers. The human can also write their own. */
	options?: string[];
	/** The question closes after this many minutes (1 minute to 30 days). */
	expiresInMinutes?: number;
	files?: DeliverFile[];
	/** Session id of an earlier request this one corrects. */
	replaces?: string;
};

export type HumanResponse = {
	sessionId: string;
	type: 'question' | 'email_draft' | 'spend_request' | 'generic';
	/** question: pending, answered, expired. Email and payment: their review status. */
	status: string;
	/** Nothing more will change, so there is no need to ask again. */
	final: boolean;
	reply: Reply | null;
	/** Set when a reply exists that this machine cannot open. */
	replyUnreadable?: boolean;
	error: string | null;
};

export type EmailDraftInput = {
	to: string;
	cc?: string;
	bcc?: string;
	fromEmail: string;
	fromName?: string;
	subject: string;
	html: string;
	text?: string;
	/** Plaintext summary shown in the inbox sidebar (encrypted before upload). */
	sessionSummary?: string;
	/** Resubmitting with the same key returns the existing draft instead of creating a duplicate. */
	idempotencyKey?: string;
	/** Session id of a rejected draft this one corrects. */
	replaces?: string;
};

export type SpendRequestInput = {
	/** Who is being paid / what is being purchased. */
	payee: string;
	/** Amount in the smallest currency unit (e.g. cents). $49.00 = 4900. */
	amountMinor: number;
	/** Three-letter ISO currency code, e.g. "usd". */
	currency: string;
	/** Why the spend is needed — shown to the human reviewer. */
	description: string;
	/** Plaintext summary shown in the inbox sidebar (encrypted before upload). */
	sessionSummary?: string;
	/** Resubmitting with the same key returns the existing request instead of duplicating. */
	idempotencyKey?: string;
	/** Session id of a rejected request this one corrects. */
	replaces?: string;
};

export class ArelayApiError extends Error {
	readonly status: number;
	readonly body: unknown;
	readonly hint: string | null;

	constructor(message: string, status: number, body: unknown, hint: string | null = null) {
		super(hint ? `${message} ${hint}` : message);
		this.name = 'ArelayApiError';
		this.status = status;
		this.body = body;
		this.hint = hint;
	}
}

function hintFor(status: number, body: unknown): string | null {
	const errorCode =
		typeof body === 'object' && body !== null && 'error' in body ? String(body.error) : '';
	if (status === 401) {
		return 'Check your agent API token: create one in the portal (Account → Agent API tokens) and set ARELAY_TOKEN.';
	}
	if (status === 428 || errorCode === 'e2ee_required') {
		return 'End-to-end encryption is not set up for this account yet. Open the portal once and complete encryption setup, then retry.';
	}
	if (status === 413) {
		return 'The file exceeds the per-artifact size limit (25 MB).';
	}
	if (status === 429) {
		return 'Rate limited — wait and retry.';
	}
	if (status === 404 && errorCode.toLowerCase() === 'session not found') {
		return 'The human may have deleted it.';
	}
	if (status === 404 && errorCode.includes('plugin')) {
		return 'This relay does not have the Email Review Relay plugin enabled.';
	}
	return null;
}

export class ArelayClient {
	readonly baseUrl: string;
	#token: string;
	#fetch: typeof fetch;
	#publicKeyJwk: JsonWebKey | null = null;
	#replyKeys: ReplyKeyStore;

	constructor(options: ArelayClientOptions) {
		if (!options.token) {
			throw new Error('An agent API token is required (set ARELAY_TOKEN or pass token).');
		}
		let baseUrl = options.baseUrl ?? DEFAULT_BASE_URL;
		while (baseUrl.endsWith('/')) baseUrl = baseUrl.slice(0, -1);
		this.baseUrl = baseUrl;
		this.#token = options.token;
		this.#fetch = options.fetch ?? fetch;
		this.#replyKeys = options.replyKeys ?? new MemoryReplyKeyStore();
	}

	/** Build a client from ARELAY_TOKEN / ARELAY_URL. */
	static fromEnv(env: NodeJS.ProcessEnv = process.env): ArelayClient {
		const token = env.ARELAY_TOKEN;
		if (!token) {
			// Point at the rename rather than reporting a missing token to someone who has
			// one set under the name this used to accept.
			if (env.AGENT_API_TOKEN) {
				throw new Error('AGENT_API_TOKEN is no longer read. Rename it to ARELAY_TOKEN.');
			}
			throw new Error('Set ARELAY_TOKEN to an agent API token from the portal.');
		}
		// Failing beats silently defaulting to the hosted URL when a self-hosted
		// deployment is configured under the old name.
		if (!env.ARELAY_URL && env.AGENT_RELAY_URL) {
			throw new Error('AGENT_RELAY_URL is no longer read. Rename it to ARELAY_URL.');
		}
		return new ArelayClient({
			token,
			baseUrl: env.ARELAY_URL ?? DEFAULT_BASE_URL,
			replyKeys: new FileReplyKeyStore(env)
		});
	}

	portalUrl(sessionId: string): string {
		return `${this.baseUrl}/portal/${sessionId}`;
	}

	async #request<T>(path: string, init: RequestInit = {}): Promise<T> {
		return (await this.#send<T>(path, init)).body;
	}

	async #send<T>(path: string, init: RequestInit): Promise<{ status: number; body: T }> {
		const res = await this.#fetch(`${this.baseUrl}${path}`, {
			...init,
			headers: {
				Authorization: `Bearer ${this.#token}`,
				...(init.body ? { 'Content-Type': 'application/json' } : {}),
				...(init.headers ?? {})
			}
		});
		const text = await res.text();
		let body: unknown = null;
		try {
			body = text ? JSON.parse(text) : null;
		} catch {
			body = text;
		}
		if (!res.ok) {
			const detail =
				typeof body === 'object' && body !== null && 'error' in body
					? String((body as { error: unknown }).error)
					: res.statusText;
			throw new ArelayApiError(
				`${init.method ?? 'GET'} ${path} failed (${res.status}): ${detail}.`,
				res.status,
				body,
				hintFor(res.status, body)
			);
		}
		return { status: res.status, body: body as T };
	}

	async getE2eeConfig(): Promise<{ configured: boolean; publicKeyJwk: JsonWebKey | null }> {
		return this.#request('/api/agent/e2ee/config');
	}

	async #publicKey(): Promise<JsonWebKey> {
		if (this.#publicKeyJwk) return this.#publicKeyJwk;
		const config = await this.getE2eeConfig();
		if (!config.configured || !config.publicKeyJwk) {
			throw new ArelayApiError(
				'E2EE is not configured for this account.',
				428,
				config,
				hintFor(428, { error: 'e2ee_required' })
			);
		}
		this.#publicKeyJwk = config.publicKeyJwk;
		return this.#publicKeyJwk;
	}

	async listSessions(): Promise<SessionView[]> {
		const { sessions } = await this.#request<{ sessions: SessionView[] }>('/api/agent/sessions');
		return sessions;
	}

	async getSession(sessionId: string): Promise<SessionView> {
		const { session } = await this.#request<{ session: SessionView }>(
			`/api/agent/sessions/${sessionId}`
		);
		return session;
	}

	/** Tied to the token, so the same name used by two agents gives two unrelated keys. */
	#threadKey(name: string): string {
		return createHmac('sha256', this.#token).update(`arelay-thread:${name}`).digest('base64url');
	}

	/**
	 * Create a request the human can reply to. The one-time public key travels encrypted to
	 * the human, so the relay cannot write a reply in their name.
	 */
	async #createWithReply<T extends { session: SessionView }>(
		path: string,
		body: Record<string, unknown>
	): Promise<T> {
		const publicKey = await this.#publicKey();
		const pair = await createReplyKeyPair();
		const { status, body: result } = await this.#send<T>(path, {
			method: 'POST',
			body: JSON.stringify({
				...body,
				encrypted: true,
				encrypted_reply_key: await encryptString(JSON.stringify(pair.publicJwk), publicKey)
			})
		});
		// 200 is an earlier request with the same idempotency key, which has its own key.
		if (status === 201) await this.#replyKeys.save(result.session.id, pair.privateJwk);
		return result;
	}

	/** Ask the human a question. Read the answer with getResponse() or waitForResponse(). */
	async askQuestion(input: QuestionInput): Promise<{ sessionId: string; portalUrl: string }> {
		const publicKey = await this.#publicKey();
		if ((input.options?.length ?? 0) > 4) throw new Error('Suggest at most four answers.');
		const [title, summary, question] = await Promise.all([
			encryptString(input.question, publicKey),
			input.context ? encryptString(input.context, publicKey) : Promise.resolve(null),
			encryptString(JSON.stringify({ v: 1, options: input.options ?? [] }), publicKey)
		]);
		const { session } = await this.#createWithReply<{ session: SessionView }>(
			'/api/agent/questions',
			{
				encrypted_title: title,
				encrypted_summary: summary,
				encrypted_question: question,
				expires_at: input.expiresInMinutes
					? new Date(Date.now() + input.expiresInMinutes * 60_000).toISOString()
					: undefined,
				replaces_session_id: input.replaces
			}
		);
		for (const file of input.files ?? []) await this.uploadArtifact(session.id, file);
		return { sessionId: session.id, portalUrl: this.portalUrl(session.id) };
	}

	/** What the human decided or answered so far. */
	async getResponse(sessionId: string): Promise<HumanResponse> {
		const result = await this.#request<{
			type: HumanResponse['type'];
			status: string;
			final: boolean;
			error: string | null;
			encrypted_reply: EncryptedEnvelope | null;
		}>(`/api/agent/sessions/${encodeURIComponent(sessionId)}/response`);
		let reply: Reply | null = null;
		let replyUnreadable = false;
		if (result.encrypted_reply) {
			const key = await this.#replyKeys.load(sessionId);
			reply = key ? await decryptReply(result.encrypted_reply, key).catch(() => null) : null;
			replyUnreadable = reply === null;
		}
		return {
			sessionId,
			type: result.type,
			status: result.status,
			final: result.final,
			reply,
			...(replyUnreadable ? { replyUnreadable } : {}),
			error: result.error
		};
	}

	/**
	 * Take back a request that is still waiting for the human. Fails when they already decided, or
	 * when another agent made it.
	 */
	async withdraw(sessionId: string, options: { reason?: string } = {}): Promise<void> {
		const reason = options.reason?.trim();
		if (reason && reason.length > 500) throw new Error('Keep the reason under 500 characters.');
		await this.#request(`/api/agent/sessions/${encodeURIComponent(sessionId)}/withdraw`, {
			method: 'POST',
			body: JSON.stringify({
				encrypted_reason: reason ? await encryptString(reason, await this.#publicKey()) : null
			})
		});
	}

	/** Checks until there is a final response, or returns the current state after the wait. */
	async waitForResponse(
		sessionId: string,
		options: { timeoutMs?: number; intervalMs?: number } = {}
	): Promise<HumanResponse> {
		const { timeoutMs = 50_000, intervalMs = 3_000 } = options;
		const end = Date.now() + timeoutMs;
		for (;;) {
			const response = await this.getResponse(sessionId);
			const left = end - Date.now();
			// A failed send needs the human again, but the agent may be able to help.
			if (response.final || response.status === 'failed' || left <= 0) return response;
			await new Promise((resolve) => setTimeout(resolve, Math.min(intervalMs, left)));
		}
	}

	async createSession(input: {
		title: string;
		summary?: string;
		/** Show a reply box. Only for agents that will read the reply. */
		allowReply?: boolean;
		/** Something broke, or will break without the human. Notifies them. */
		problem?: boolean;
		/** Name of a recurring job. Its deliveries fold into one row. Only a keyed hash is sent. */
		thread?: string;
	}): Promise<SessionView> {
		const publicKey = await this.#publicKey();
		const [encryptedTitle, encryptedSummary] = await Promise.all([
			encryptString(input.title, publicKey),
			input.summary ? encryptString(input.summary, publicKey) : Promise.resolve(null)
		]);
		const body = {
			encrypted: true,
			encrypted_title: encryptedTitle,
			encrypted_summary: encryptedSummary,
			attention: input.problem ? 'problem' : undefined,
			thread_key: input.thread ? this.#threadKey(input.thread) : undefined
		};
		const { session } = input.allowReply
			? await this.#createWithReply<{ session: SessionView }>('/api/agent/sessions', body)
			: await this.#request<{ session: SessionView }>('/api/agent/sessions', {
					method: 'POST',
					body: JSON.stringify(body)
				});
		return session;
	}

	async updateSession(
		sessionId: string,
		input: { title: string; summary?: string }
	): Promise<SessionView> {
		const publicKey = await this.#publicKey();
		const [encryptedTitle, encryptedSummary] = await Promise.all([
			encryptString(input.title, publicKey),
			input.summary ? encryptString(input.summary, publicKey) : Promise.resolve(null)
		]);
		const { session } = await this.#request<{ session: SessionView }>(
			`/api/agent/sessions/${sessionId}`,
			{
				method: 'PATCH',
				body: JSON.stringify({
					encrypted: true,
					encrypted_title: encryptedTitle,
					encrypted_summary: encryptedSummary
				})
			}
		);
		return session;
	}

	async uploadArtifact(
		sessionId: string,
		file: DeliverFile
	): Promise<{ id: string; filename: string }> {
		const publicKey = await this.#publicKey();
		const contentBytes =
			typeof file.content === 'string' ? new TextEncoder().encode(file.content) : file.content;
		const contentType = file.contentType ?? guessContentType(file.filename);

		const [fileEnvelope, encryptedFilename, encryptedContentType] = await Promise.all([
			encryptBytes(contentBytes, publicKey),
			encryptString(file.filename, publicKey),
			encryptString(contentType, publicKey)
		]);
		const { payload, ciphertextBase64Url, sizeBytes } = envelopeToPayload(fileEnvelope);

		const { artifact } = await this.#request<{ artifact: { id: string } }>(
			`/api/agent/sessions/${sessionId}/artifacts`,
			{
				method: 'POST',
				body: JSON.stringify({
					encrypted: true,
					encrypted_filename: encryptedFilename,
					encrypted_content_type: encryptedContentType,
					encrypted_payload: payload,
					ciphertext_base64: ciphertextBase64Url,
					size_bytes: sizeBytes
				})
			}
		);
		return { id: artifact.id, filename: file.filename };
	}

	/**
	 * High-level delivery: create a session (or reuse `sessionId`) and upload
	 * all files into it.
	 */
	async deliver(input: {
		title: string;
		summary?: string;
		sessionId?: string;
		files: DeliverFile[];
		allowReply?: boolean;
		problem?: boolean;
		thread?: string;
	}): Promise<DeliverResult> {
		if (input.sessionId && (input.allowReply || input.problem || input.thread)) {
			throw new Error('A reply box, a problem mark and a thread work only for a new session.');
		}
		if (input.files.length === 0) {
			throw new Error('At least one file is required.');
		}
		const sessionId =
			input.sessionId ??
			(
				await this.createSession({
					title: input.title,
					summary: input.summary,
					allowReply: input.allowReply,
					problem: input.problem,
					thread: input.thread
				})
			).id;

		const artifacts: DeliverResult['artifacts'] = [];
		for (const file of input.files) {
			artifacts.push(await this.uploadArtifact(sessionId, file));
		}
		return { sessionId, portalUrl: this.portalUrl(sessionId), artifacts };
	}

	/** Submit an outbound email draft for human review (Email Review Relay plugin). */
	async createEmailDraft(input: EmailDraftInput): Promise<{
		sessionId: string;
		portalUrl: string;
		draft: { id: string; status: string };
	}> {
		const publicKey = await this.#publicKey();
		const [to, cc, bcc, fromEmail, fromName, subject, html, text, sessionSummary] =
			await Promise.all([
				encryptString(input.to, publicKey),
				input.cc ? encryptString(input.cc, publicKey) : Promise.resolve(null),
				input.bcc ? encryptString(input.bcc, publicKey) : Promise.resolve(null),
				encryptString(input.fromEmail, publicKey),
				input.fromName ? encryptString(input.fromName, publicKey) : Promise.resolve(null),
				encryptString(input.subject, publicKey),
				encryptString(input.html, publicKey),
				input.text ? encryptString(input.text, publicKey) : Promise.resolve(null),
				input.sessionSummary
					? encryptString(input.sessionSummary, publicKey)
					: Promise.resolve(null)
			]);

		const body: Record<string, unknown> = {
			encrypted: true,
			encrypted_to: to,
			encrypted_from_email: fromEmail,
			encrypted_subject: subject,
			encrypted_html: html
		};
		if (cc) body.encrypted_cc = cc;
		if (bcc) body.encrypted_bcc = bcc;
		if (fromName) body.encrypted_from_name = fromName;
		if (text) body.encrypted_text = text;
		if (sessionSummary) body.encrypted_session_summary = sessionSummary;
		if (input.idempotencyKey) body.idempotency_key = input.idempotencyKey;
		if (input.replaces) body.replaces_session_id = input.replaces;

		const result = await this.#createWithReply<{
			session: SessionView;
			draft: { id: string; status: string };
		}>('/api/agent/email-drafts', body);

		return {
			sessionId: result.session.id,
			portalUrl: this.portalUrl(result.session.id),
			draft: result.draft
		};
	}

	/** Submit a spend request for human approval (Spend Review Relay plugin). */
	async createSpendRequest(input: SpendRequestInput): Promise<{
		sessionId: string;
		portalUrl: string;
		request: { id: string; status: string };
	}> {
		const publicKey = await this.#publicKey();
		const [payee, amount, currency, description, sessionSummary] = await Promise.all([
			encryptString(input.payee, publicKey),
			encryptString(String(input.amountMinor), publicKey),
			encryptString(input.currency, publicKey),
			encryptString(input.description, publicKey),
			input.sessionSummary ? encryptString(input.sessionSummary, publicKey) : Promise.resolve(null)
		]);

		const body: Record<string, unknown> = {
			encrypted: true,
			encrypted_payee: payee,
			encrypted_amount: amount,
			encrypted_currency: currency,
			encrypted_description: description
		};
		if (sessionSummary) body.encrypted_session_summary = sessionSummary;
		if (input.idempotencyKey) body.idempotency_key = input.idempotencyKey;
		if (input.replaces) body.replaces_session_id = input.replaces;

		const result = await this.#createWithReply<{
			session: SessionView;
			request: { id: string; status: string };
		}>('/api/agent/spend-requests', body);

		return {
			sessionId: result.session.id,
			portalUrl: this.portalUrl(result.session.id),
			request: result.request
		};
	}
}

export type { EncryptedEnvelope };
