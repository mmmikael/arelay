import type { Sql } from 'postgres';

/**
 * True for a session that waits for the user: an undecided email or payment, or an open
 * question. Expects the aliases s (inbox_sessions), d (email_drafts) and r (spend_requests).
 */
export const waitingCondition = (db: Sql) => db`(
	s.archived_at IS NULL
	AND (
		COALESCE(d.status = 'pending', FALSE)
		OR COALESCE(r.status = 'pending', FALSE)
		OR (
			s.delivery_type = 'question'
			AND (s.expires_at IS NULL OR s.expires_at > NOW())
			AND NOT EXISTS (SELECT 1 FROM session_replies x WHERE x.session_id = s.id)
		)
	)
)`;
