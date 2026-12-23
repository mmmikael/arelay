import type { TransactionSql } from 'postgres';
import { isEncryptedEnvelope } from '$lib/e2ee-envelope';
import type { JsonObject } from './db';

/**
 * `problem`: something broke, or will break without the user. Emails, payments and questions
 * wait for a decision whatever an agent says here.
 */
export type Attention = 'info' | 'problem';

/** Optional fields every kind of agent request accepts. */
export type SessionOptions = {
	encryptedReplyKey: JsonObject | null;
	replacesSessionId: string | null;
	attention: Attention;
	/** Says which deliveries come from the same recurring job, without its name. */
	threadKey: string | null;
	/** Set from the token of the request, never from its body. */
	agentTokenId: string | null;
};

/** An encrypted public key is about 300 characters. */
const MAX_REPLY_KEY_LENGTH = 2 * 1024;
/** HMAC-SHA256 in base64url. */
const THREAD_KEY = /^[A-Za-z0-9_-]{43}$/;
const UUID = /^[0-9a-f]{8}(-[0-9a-f]{4}){3}-[0-9a-f]{12}$/i;

export function parseSessionOptions(
	body: Record<string, unknown>
): { ok: true; value: SessionOptions } | { ok: false; error: string } {
	const key = body.encrypted_reply_key ?? null;
	if (key !== null && !isEncryptedEnvelope(key, MAX_REPLY_KEY_LENGTH)) {
		return { ok: false, error: 'encrypted_reply_key must be a valid envelope when provided' };
	}
	const replaces = body.replaces_session_id ?? null;
	if (replaces !== null && (typeof replaces !== 'string' || !UUID.test(replaces))) {
		return { ok: false, error: 'replaces_session_id must be a session id when provided' };
	}
	const attention = body.attention ?? 'info';
	if (attention === 'decision') {
		return { ok: false, error: 'To get a decision, ask a question: POST /api/agent/questions' };
	}
	if (attention !== 'info' && attention !== 'problem') {
		return { ok: false, error: 'attention must be info or problem' };
	}
	const threadKey = body.thread_key ?? null;
	if (threadKey !== null && (typeof threadKey !== 'string' || !THREAD_KEY.test(threadKey))) {
		return { ok: false, error: 'thread_key must be a base64url HMAC-SHA256 when provided' };
	}
	return {
		ok: true,
		value: {
			encryptedReplyKey: key,
			replacesSessionId: replaces,
			attention,
			threadKey,
			agentTokenId: null
		}
	};
}

export async function saveSessionOptions(
	tx: TransactionSql,
	sessionId: string,
	ownerUserId: string,
	options: SessionOptions
): Promise<void> {
	const { encryptedReplyKey, replacesSessionId, attention, threadKey, agentTokenId } = options;
	// The replaced session may be deleted by now, or belong to someone else: then no link.
	await tx`
		UPDATE inbox_sessions
		SET attention = ${attention},
			agent_token_id = ${agentTokenId},
			thread_key = ${threadKey},
			encrypted_reply_key = ${encryptedReplyKey ? tx.json(encryptedReplyKey) : null},
			replaces_session_id = (
				SELECT id FROM inbox_sessions
				WHERE id = ${replacesSessionId} AND owner_user_id = ${ownerUserId}
			)
		WHERE id = ${sessionId}
	`;
}
