import type { JsonObject } from '../db';
import { getDb } from '../db-connection';

export const HISTORY_PAGE = 25;
const CURSOR = /^(\d{4}-\d{2}-\d{2} [\d:.]+[+-][\d:]+)_([0-9a-f-]{36})$/;

/** A decision the user made. Everything readable is encrypted to them. */
export type HistoryRow = {
	session_id: string;
	kind: 'email' | 'spend' | 'reply';
	/** The status of the email or payment, or `answered`. */
	decision: string;
	decided_at: Date;
	agent_name: string | null;
	encrypted_title: JsonObject | null;
	/** What the agent asked for. */
	encrypted_request: Record<string, JsonObject | null> | null;
	/** What the user approved, which they may have edited. */
	encrypted_result: JsonObject | null;
	/** The user's answer or note. */
	encrypted_reply: JsonObject | null;
	signature: {
		encrypted_details: JsonObject;
		nonce: string;
		hashes: string[];
		signed_at: string;
		credential_id: string;
		public_key: string;
		authenticator_data: string;
		client_data_json: string;
		signature: string;
	} | null;
};

/** Newest first. `next` is null on the last page, and null comes back for a bad cursor. */
export async function listHistory(
	userId: string,
	cursor: string | null,
	limit = HISTORY_PAGE
): Promise<{ rows: HistoryRow[]; next: string | null } | null> {
	const match = cursor?.match(CURSOR);
	if (cursor && (!match || Number.isNaN(Date.parse(match[1])))) return null;
	const db = getDb();
	// Cast through text: the client would round a timestamp parameter to milliseconds and
	// skip rows at the page boundary.
	const rows = await db<Array<HistoryRow & { cursor: string }>>`
		WITH decisions AS (
			SELECT
				session_id, 'email' AS kind, status AS decision, reviewed_at AS decided_at,
				jsonb_build_object(
					'to', encrypted_to, 'cc', encrypted_cc, 'bcc', encrypted_bcc,
					'from', encrypted_from_email, 'subject', encrypted_subject
				) AS encrypted_request,
				encrypted_sent AS encrypted_result
			FROM email_drafts
			WHERE owner_user_id = ${userId} AND reviewed_at IS NOT NULL AND status <> 'pending'
			UNION ALL
			SELECT
				session_id, 'spend', status, reviewed_at,
				jsonb_build_object(
					'payee', encrypted_payee, 'amount', encrypted_amount,
					'currency', encrypted_currency, 'description', encrypted_description
				),
				encrypted_receipt
			FROM spend_requests
			WHERE owner_user_id = ${userId} AND reviewed_at IS NOT NULL AND status <> 'pending'
			UNION ALL
			SELECT y.session_id, 'reply', 'answered', y.created_at, NULL, NULL
			FROM session_replies y
			INNER JOIN inbox_sessions s ON s.id = y.session_id
			WHERE s.owner_user_id = ${userId}
				AND s.delivery_type NOT IN ('email_draft', 'spend_request')
		),
		page AS (
			SELECT * FROM decisions
			WHERE ${
				match
					? db`(decided_at, session_id) < (${match[1]}::text::timestamptz, ${match[2]}::uuid)`
					: db`TRUE`
			}
			ORDER BY decided_at DESC, session_id DESC
			LIMIT ${limit + 1}
		)
		SELECT
			p.session_id, p.kind, p.decision, p.decided_at, p.encrypted_request,
			-- The sent copy holds the whole message; a signature already lists what matters.
			CASE WHEN g.signature IS NULL THEN p.encrypted_result END AS encrypted_result,
			t.name AS agent_name,
			s.encrypted_title,
			y.encrypted_copy AS encrypted_reply,
			g.signature,
			p.decided_at::text || '_' || p.session_id AS cursor
		FROM page p
		INNER JOIN inbox_sessions s ON s.id = p.session_id
		LEFT JOIN agent_api_tokens t ON t.id = s.agent_token_id
		LEFT JOIN session_replies y ON y.session_id = p.session_id
		LEFT JOIN LATERAL (
			SELECT jsonb_build_object(
				'encrypted_details', u.encrypted_details,
				'nonce', a.nonce,
				'hashes', a.hashes,
				'signed_at', a.signed_at,
				'credential_id', a.credential_id,
				'public_key', translate(encode(a.public_key, 'base64'), E'\\n', ''),
				'authenticator_data', a.authenticator_data,
				'client_data_json', a.client_data_json,
				'signature', a.signature
			) AS signature
			FROM approval_uses u
			INNER JOIN approvals a ON a.id = u.approval_id
			WHERE u.session_id = p.session_id
				AND p.decision <> 'rejected'
				-- A retry may have been approved without a signature, so match this decision.
				AND u.used_at BETWEEN p.decided_at - INTERVAL '1 minute' AND p.decided_at + INTERVAL '1 minute'
			ORDER BY u.used_at DESC
			LIMIT 1
		) g ON TRUE
		ORDER BY p.decided_at DESC, p.session_id DESC
	`;
	const shown = rows.slice(0, limit);
	return {
		rows: shown.map(({ cursor: _cursor, ...row }) => row),
		next: rows.length > limit ? shown[shown.length - 1].cursor : null
	};
}
