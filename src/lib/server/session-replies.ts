import type { Sql, TransactionSql } from 'postgres';
import { isEncryptedEnvelope } from '$lib/e2ee-envelope';
import { ensureSchema, getDb, type InboxSession, type JsonObject } from './db';
import { enqueueNotification } from './notifications/db';
import { saveSessionOptions, type SessionOptions } from './session-options';

/** About 48,000 characters of text. */
const MAX_REPLY_LENGTH = 64 * 1024;
const MIN_EXPIRY_MS = 60 * 1000;
const MAX_EXPIRY_MS = 30 * 24 * 60 * 60 * 1000;

export type ReplyInput = { encryptedReply: JsonObject; encryptedCopy: JsonObject };

/** Null when the body has no reply: rejecting without a note sends none. */
export function parseReply(
	body: unknown
): { ok: true; value: ReplyInput | null } | { ok: false; error: string } {
	const { encrypted_reply: reply, encrypted_copy: copy } = (body ?? {}) as Record<string, unknown>;
	if (reply === undefined && copy === undefined) return { ok: true, value: null };
	if (
		!isEncryptedEnvelope(reply, MAX_REPLY_LENGTH) ||
		!isEncryptedEnvelope(copy, MAX_REPLY_LENGTH)
	) {
		return { ok: false, error: 'encrypted_reply and encrypted_copy must both be valid envelopes' };
	}
	return { ok: true, value: { encryptedReply: reply, encryptedCopy: copy } };
}

/** Optional body of a reject request; older pages send none. */
export async function readReply(request: Request): Promise<ReturnType<typeof parseReply>> {
	const text = await request.text();
	try {
		return parseReply(text ? JSON.parse(text) : null);
	} catch {
		return { ok: false, error: 'Invalid JSON body' };
	}
}

export function parseExpiry(
	value: unknown,
	now = Date.now()
): { ok: true; value: Date | null } | { ok: false; error: string } {
	if (value === undefined || value === null) return { ok: true, value: null };
	const time = typeof value === 'string' ? Date.parse(value) : NaN;
	if (!(time >= now + MIN_EXPIRY_MS && time <= now + MAX_EXPIRY_MS)) {
		return { ok: false, error: 'expires_at must be a date from 1 minute to 30 days from now' };
	}
	return { ok: true, value: new Date(time) };
}

/** False when the session already has a reply, its agent cannot receive one, or took it back. */
export async function saveReply(
	db: Sql | TransactionSql,
	sessionId: string,
	ownerUserId: string,
	reply: ReplyInput
): Promise<boolean> {
	const rows = await db`
		INSERT INTO session_replies (session_id, encrypted_reply, encrypted_copy)
		SELECT id, ${db.json(reply.encryptedReply)}, ${db.json(reply.encryptedCopy)}
		FROM inbox_sessions
		WHERE id = ${sessionId}
			AND owner_user_id = ${ownerUserId}
			AND encrypted_reply_key IS NOT NULL
			AND (expires_at IS NULL OR expires_at > NOW())
			AND withdrawn_at IS NULL
		-- Waits for an agent that is taking this request back.
		FOR UPDATE
		ON CONFLICT (session_id) DO NOTHING
		RETURNING session_id
	`;
	return rows.length > 0;
}

export async function getReplyCopy(
	sessionId: string,
	ownerUserId: string
): Promise<{ encrypted_copy: JsonObject; created_at: Date } | null> {
	const db = getDb();
	const [row] = await db<Array<{ encrypted_copy: JsonObject; created_at: Date }>>`
		SELECT y.encrypted_copy, y.created_at
		FROM session_replies y
		INNER JOIN inbox_sessions s ON s.id = y.session_id
		WHERE s.id = ${sessionId} AND s.owner_user_id = ${ownerUserId}
	`;
	return row ?? null;
}

/** The newest session that corrects this one. */
export async function getReplacementId(
	sessionId: string,
	ownerUserId: string
): Promise<string | null> {
	const db = getDb();
	const [row] = await db<Array<{ id: string }>>`
		SELECT id FROM inbox_sessions
		WHERE replaces_session_id = ${sessionId} AND owner_user_id = ${ownerUserId}
		ORDER BY created_at DESC
		LIMIT 1
	`;
	return row?.id ?? null;
}

export async function createQuestion(input: {
	id: string;
	ownerUserId: string;
	encryptedTitle: JsonObject;
	encryptedSummary: JsonObject | null;
	encryptedQuestion: JsonObject;
	expiresAt: Date | null;
	options: SessionOptions;
}): Promise<InboxSession> {
	await ensureSchema();
	return getDb().begin(async (tx) => {
		const [session] = await tx<InboxSession[]>`
			INSERT INTO inbox_sessions (
				id, owner_user_id, delivery_type, encryption_version,
				encrypted_title, encrypted_summary, encrypted_question, expires_at
			)
			VALUES (
				${input.id}, ${input.ownerUserId}, 'question', 'e2ee-v1',
				${tx.json(input.encryptedTitle)},
				${input.encryptedSummary ? tx.json(input.encryptedSummary) : null},
				${tx.json(input.encryptedQuestion)}, ${input.expiresAt}
			)
			RETURNING
				id, owner_user_id, delivery_type, encryption_version, encrypted_title,
				encrypted_summary, expires_at, read_at, archived_at, created_at, updated_at,
				(read_at IS NOT NULL) AS is_read, (archived_at IS NOT NULL) AS is_archived
		`;
		await saveSessionOptions(tx, input.id, input.ownerUserId, input.options);
		await enqueueNotification(tx, {
			userId: input.ownerUserId,
			sessionId: input.id,
			kind: 'approval'
		});
		return session;
	});
}

export type AgentResponse = {
	type: string;
	status: string;
	/** No later change is expected, so the agent can stop asking. */
	final: boolean;
	error: string | null;
	encrypted_reply: JsonObject | null;
	replied_at: Date | null;
};

const FINAL_STATUSES = new Set(['answered', 'expired', 'rejected', 'sent', 'paid', 'withdrawn']);

/** What an agent may know about a request it made. */
export async function getAgentResponse(
	sessionId: string,
	ownerUserId: string
): Promise<AgentResponse | null> {
	const db = getDb();
	const [row] = await db<Array<Omit<AgentResponse, 'final'>>>`
		SELECT
			s.delivery_type AS type,
			COALESCE(
				d.status,
				r.status,
				CASE
					WHEN y.session_id IS NOT NULL THEN 'answered'
					WHEN s.withdrawn_at IS NOT NULL THEN 'withdrawn'
					WHEN s.expires_at <= NOW() THEN 'expired'
					ELSE 'pending'
				END
			) AS status,
			COALESCE(d.send_error, r.charge_error) AS error,
			y.encrypted_reply,
			y.created_at AS replied_at
		FROM inbox_sessions s
		LEFT JOIN email_drafts d ON d.session_id = s.id
		LEFT JOIN spend_requests r ON r.session_id = s.id
		LEFT JOIN session_replies y ON y.session_id = s.id
		WHERE s.id = ${sessionId} AND s.owner_user_id = ${ownerUserId}
	`;
	return row ? { ...row, final: FINAL_STATUSES.has(row.status) } : null;
}
