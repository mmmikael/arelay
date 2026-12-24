import { getDb, type JsonObject } from './db';

export type WithdrawResult = 'withdrawn' | 'not_found' | 'not_a_request' | 'decided';

/**
 * An agent takes back a request that is still waiting. Only the agent that made it can, and a
 * decision made first stands. Repeating it is harmless.
 */
export async function withdrawRequest(input: {
	sessionId: string;
	ownerUserId: string;
	agentTokenId: string;
	encryptedReason: JsonObject | null;
}): Promise<WithdrawResult> {
	const { sessionId, ownerUserId, agentTokenId, encryptedReason } = input;
	return getDb().begin(async (tx): Promise<WithdrawResult> => {
		const [session] = await tx<Array<{ delivery_type: string; withdrawn_at: Date | null }>>`
			SELECT delivery_type, withdrawn_at FROM inbox_sessions
			WHERE id = ${sessionId}
				AND owner_user_id = ${ownerUserId}
				AND agent_token_id = ${agentTokenId}
		`;
		if (!session) return 'not_found';
		if (session.withdrawn_at) return 'withdrawn';

		if (session.delivery_type === 'email_draft' || session.delivery_type === 'spend_request') {
			// Before the session row, in the order a rejection with a note takes them.
			const table = session.delivery_type === 'email_draft' ? 'email_drafts' : 'spend_requests';
			const rows = await tx`
				UPDATE ${tx(table)} SET status = 'withdrawn', updated_at = NOW()
				WHERE session_id = ${sessionId} AND status = 'pending'
				RETURNING id
			`;
			if (rows.length === 0) return 'decided';
		} else if (session.delivery_type === 'question') {
			// Lock first, then look: an answer saved while waiting for the lock must be seen.
			await tx`SELECT id FROM inbox_sessions WHERE id = ${sessionId} FOR UPDATE`;
			const [{ open }] = await tx<Array<{ open: boolean }>>`
				SELECT (s.expires_at IS NULL OR s.expires_at > NOW())
					AND NOT EXISTS (SELECT 1 FROM session_replies y WHERE y.session_id = s.id) AS open
				FROM inbox_sessions s WHERE s.id = ${sessionId}
			`;
			if (!open) return 'decided';
		} else {
			return 'not_a_request';
		}

		await tx`
			UPDATE inbox_sessions
			SET withdrawn_at = COALESCE(withdrawn_at, NOW()),
				encrypted_withdraw_reason = COALESCE(
					encrypted_withdraw_reason, ${encryptedReason ? tx.json(encryptedReason) : null}
				)
			WHERE id = ${sessionId}
		`;
		return 'withdrawn';
	});
}
