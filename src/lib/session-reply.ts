import { decryptString, encryptString, type EncryptedEnvelope } from '$lib/e2ee';
import type { JsonObject } from '$lib/server/db';

/** What an agent receives. `choice` is one of the answers it suggested. */
export type Reply = { choice?: string; text?: string };

export const MAX_REPLY_CHARS = 10_000;

const asEnvelope = (value: JsonObject) => value as unknown as EncryptedEnvelope;

/**
 * Encrypts a reply twice: to the one-time key the agent sent, and to the user, who could
 * not read their own reply otherwise.
 */
export async function encryptReply(input: {
	reply: Reply;
	encryptedReplyKey: JsonObject;
	privateKey: CryptoKey;
	publicKeyJwk: JsonWebKey;
}): Promise<{ encrypted_reply: EncryptedEnvelope; encrypted_copy: EncryptedEnvelope }> {
	const agentKey = JSON.parse(
		await decryptString(asEnvelope(input.encryptedReplyKey), input.privateKey)
	) as JsonWebKey;
	const plaintext = JSON.stringify({ v: 1, ...input.reply });
	const [encrypted_reply, encrypted_copy] = await Promise.all([
		encryptString(plaintext, agentKey),
		encryptString(plaintext, input.publicKeyJwk)
	]);
	return { encrypted_reply, encrypted_copy };
}

export async function decryptReply(copy: JsonObject, privateKey: CryptoKey): Promise<Reply> {
	const { choice, text } = JSON.parse(await decryptString(asEnvelope(copy), privateKey));
	return {
		choice: typeof choice === 'string' ? choice : undefined,
		text: typeof text === 'string' ? text : undefined
	};
}

/** The answers an agent suggests, at most four. */
export async function decryptSuggestedAnswers(
	question: JsonObject,
	privateKey: CryptoKey
): Promise<string[]> {
	const { options } = JSON.parse(await decryptString(asEnvelope(question), privateKey));
	return Array.isArray(options)
		? options.filter((option): option is string => typeof option === 'string').slice(0, 4)
		: [];
}

export type QuestionStatus = 'pending' | 'answered' | 'expired' | 'withdrawn';

export function questionStatus(
	session: {
		replied?: boolean;
		expires_at?: string | Date | null;
		withdrawn_at?: string | Date | null;
	},
	now = Date.now()
): QuestionStatus {
	if (session.replied) return 'answered';
	if (session.withdrawn_at) return 'withdrawn';
	return session.expires_at && new Date(session.expires_at).getTime() <= now
		? 'expired'
		: 'pending';
}
