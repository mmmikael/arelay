import type { TransactionSql } from 'postgres';
import { getDb } from '$lib/server/db-connection';
import { needsYouCondition } from '../waiting';
import { areNotificationsEnabled } from './config';
import type { UnsubscribeKind } from './unsubscribe';

export type NotificationKind = 'approval' | 'problem';

/** Leaves time to decide in an open tab before any mail goes out. */
const DELAY_SECONDS = 120;
/** At most one message per account in this window; later items wait and are counted together. */
const JOIN_MINUTES = 15;
/** A claim older than this belongs to a worker that stopped. */
const CLAIM_MINUTES = 5;
export const MAX_ATTEMPTS = 3;
const RETRY_MINUTES = 5;
/** Agents decide what is a problem, so each one can only interrupt this often. */
const MAX_PROBLEMS_PER_DAY = 5;

export type NotificationPreferences = {
	approvalEmails: boolean;
	dailyEmail: boolean;
	productUpdates: boolean;
	dailyHour: number;
	timeZone: string;
};

export const DEFAULT_PREFERENCES: NotificationPreferences = {
	approvalEmails: true,
	dailyEmail: false,
	productUpdates: false,
	dailyHour: 8,
	timeZone: 'UTC'
};

type PreferencesRow = {
	approval_emails: boolean;
	daily_email: boolean;
	product_updates: boolean;
	daily_hour: number;
	time_zone: string;
};

const fromRow = (row: PreferencesRow): NotificationPreferences => ({
	approvalEmails: row.approval_emails,
	dailyEmail: row.daily_email,
	productUpdates: row.product_updates,
	dailyHour: row.daily_hour,
	timeZone: row.time_zone
});

export async function getNotificationPreferences(userId: string): Promise<NotificationPreferences> {
	const db = getDb();
	const [row] = await db<PreferencesRow[]>`
		SELECT approval_emails, daily_email, product_updates, daily_hour, time_zone
		FROM notification_preferences
		WHERE user_id = ${userId}
	`;
	return row ? fromRow(row) : DEFAULT_PREFERENCES;
}

export async function saveNotificationPreferences(
	userId: string,
	preferences: NotificationPreferences,
	/** Set when today's hour has already passed, so the first daily email comes tomorrow. */
	lastDailyAt: Date | null
): Promise<void> {
	const db = getDb();
	const { approvalEmails, dailyEmail, productUpdates, dailyHour, timeZone } = preferences;
	await db`
		INSERT INTO notification_preferences (
			user_id, approval_emails, daily_email, product_updates, daily_hour, time_zone, last_daily_at
		)
		VALUES (
			${userId}, ${approvalEmails}, ${dailyEmail}, ${productUpdates}, ${dailyHour}, ${timeZone}, ${lastDailyAt}
		)
		ON CONFLICT (user_id) DO UPDATE SET
			approval_emails = EXCLUDED.approval_emails,
			daily_email = EXCLUDED.daily_email,
			product_updates = EXCLUDED.product_updates,
			daily_hour = EXCLUDED.daily_hour,
			time_zone = EXCLUDED.time_zone,
			last_daily_at = COALESCE(EXCLUDED.last_daily_at, notification_preferences.last_daily_at),
			updated_at = NOW()
	`;
}

export async function turnOffEmails(userId: string, kind: UnsubscribeKind): Promise<void> {
	const db = getDb();
	const column = { approvals: 'approval_emails', daily: 'daily_email', updates: 'product_updates' };
	// An account that was deleted since has nothing to turn off.
	await db`
		INSERT INTO notification_preferences (user_id, ${db(column[kind])})
		SELECT id, FALSE FROM users WHERE id = ${userId}
		ON CONFLICT (user_id) DO UPDATE SET ${db(column[kind])} = FALSE, updated_at = NOW()
	`;
}

export async function setProductUpdates(userId: string, on: boolean): Promise<void> {
	const db = getDb();
	await db`
		INSERT INTO notification_preferences (user_id, product_updates)
		VALUES (${userId}, ${on})
		ON CONFLICT (user_id) DO UPDATE SET product_updates = EXCLUDED.product_updates, updated_at = NOW()
	`;
}

/**
 * Call inside the transaction that creates the item, after its agent is saved, so neither
 * exists without the other. Muted agents never notify.
 */
export async function enqueueNotification(
	tx: TransactionSql,
	input: { userId: string; sessionId: string; kind: NotificationKind }
): Promise<void> {
	if (!areNotificationsEnabled()) return;
	await tx`
		INSERT INTO notification_outbox (id, user_id, session_id, kind, due_at)
		SELECT
			${crypto.randomUUID()}, ${input.userId}, s.id, ${input.kind},
			NOW() + make_interval(secs => ${DELAY_SECONDS})
		FROM inbox_sessions s
		LEFT JOIN agent_api_tokens t ON t.id = s.agent_token_id
		WHERE s.id = ${input.sessionId}
			AND NOT COALESCE(t.muted, FALSE)
			AND (
				${input.kind} <> 'problem'
				OR (
					SELECT COUNT(*) FROM notification_outbox o
					INNER JOIN inbox_sessions other ON other.id = o.session_id
					WHERE o.user_id = ${input.userId}
						AND o.kind = 'problem'
						AND o.created_at > NOW() - INTERVAL '1 day'
						AND other.agent_token_id IS NOT DISTINCT FROM s.agent_token_id
				) < ${MAX_PROBLEMS_PER_DAY}
			)
		ON CONFLICT (session_id, kind) DO NOTHING
	`;
}

export type ClaimedNotification = {
	id: string;
	user_id: string;
	session_id: string;
	attempts: number;
};

/**
 * Take every open notification of the accounts that have one due. Locking the account
 * keeps two workers from splitting its items into two emails; checking the claim again
 * on the locked row covers a worker that started before the other finished.
 */
export async function claimDueNotifications(): Promise<ClaimedNotification[]> {
	const db = getDb();
	return db<ClaimedNotification[]>`
		WITH due AS (
			SELECT o.user_id
			FROM notification_outbox o
			WHERE o.closed_at IS NULL
			GROUP BY o.user_id
			HAVING MIN(o.due_at) <= NOW()
				AND bool_and(
					o.claimed_at IS NULL OR o.claimed_at < NOW() - make_interval(mins => ${CLAIM_MINUTES})
				)
				AND NOT EXISTS (
					SELECT 1 FROM notification_outbox recent
					WHERE recent.user_id = o.user_id
						AND recent.sent_at > NOW() - make_interval(mins => ${JOIN_MINUTES})
				)
		), accounts AS (
			SELECT id FROM users
			WHERE id IN (SELECT user_id FROM due)
			FOR NO KEY UPDATE SKIP LOCKED
		), locked AS (
			SELECT id FROM notification_outbox
			WHERE closed_at IS NULL
				AND user_id IN (SELECT id FROM accounts)
				AND (claimed_at IS NULL OR claimed_at < NOW() - make_interval(mins => ${CLAIM_MINUTES}))
			FOR UPDATE SKIP LOCKED
		)
		UPDATE notification_outbox o
		SET claimed_at = NOW(), attempts = o.attempts + 1
		FROM locked
		WHERE o.id = locked.id
		RETURNING o.id, o.user_id, o.session_id, o.attempts
	`;
}

export async function closeNotifications(ids: string[], sent: boolean): Promise<void> {
	const db = getDb();
	await db`
		UPDATE notification_outbox
		SET closed_at = NOW(), sent_at = ${sent ? db`NOW()` : null}, last_error = NULL
		WHERE id = ANY(${ids}::uuid[])
	`;
}

export async function retryNotifications(ids: string[], error: string): Promise<void> {
	const db = getDb();
	await db`
		UPDATE notification_outbox
		SET claimed_at = NULL,
			last_error = ${error.slice(0, 500)},
			due_at = NOW() + make_interval(mins => ${RETRY_MINUTES} * attempts),
			closed_at = CASE WHEN attempts >= ${MAX_ATTEMPTS} THEN NOW() END
		WHERE id = ANY(${ids}::uuid[])
	`;
}

/** Of these sessions, how many still need the user. */
export async function countStillNeeded(sessionIds: string[]): Promise<number> {
	const db = getDb();
	const [{ count }] = await db<Array<{ count: number }>>`
		SELECT COUNT(*)::int AS count
		FROM inbox_sessions s
		LEFT JOIN email_drafts d ON d.session_id = s.id
		LEFT JOIN spend_requests r ON r.session_id = s.id
		WHERE s.id = ANY(${sessionIds}::uuid[])
			AND ${needsYouCondition(db)}
	`;
	return count;
}

export async function getNotificationUserEmail(userId: string): Promise<string | null> {
	const db = getDb();
	const [row] = await db<Array<{ email: string }>>`SELECT email FROM users WHERE id = ${userId}`;
	return row?.email ?? null;
}

export type DailyCandidate = {
	user_id: string;
	email: string;
	daily_hour: number;
	time_zone: string;
	last_daily_at: Date | null;
};

export async function listDailyCandidates(): Promise<DailyCandidate[]> {
	const db = getDb();
	return db<DailyCandidate[]>`
		SELECT p.user_id, u.email, p.daily_hour, p.time_zone, p.last_daily_at
		FROM notification_preferences p
		INNER JOIN users u ON u.id = p.user_id
		WHERE p.daily_email
			AND (p.last_daily_at IS NULL OR p.last_daily_at < NOW() - INTERVAL '1 hour')
	`;
}

/** Marks today as done before sending: a repeated daily email is worse than a missed one. */
export async function claimDaily(candidate: DailyCandidate): Promise<boolean> {
	const db = getDb();
	// Dates lose the database's microseconds, so compare to the millisecond.
	const rows = await db`
		UPDATE notification_preferences
		SET last_daily_at = NOW()
		WHERE user_id = ${candidate.user_id}
			AND daily_email
			AND date_trunc('milliseconds', last_daily_at) IS NOT DISTINCT FROM ${candidate.last_daily_at}::timestamptz
		RETURNING user_id
	`;
	return rows.length > 0;
}

export async function dailyCounts(
	userId: string,
	since: Date
): Promise<{ unread: number; waiting: number }> {
	const db = getDb();
	const [row] = await db<Array<{ unread: number; waiting: number }>>`
		SELECT
			COUNT(*) FILTER (WHERE s.read_at IS NULL AND s.created_at > ${since})::int AS unread,
			COUNT(*) FILTER (WHERE ${needsYouCondition(db)})::int AS waiting
		FROM inbox_sessions s
		LEFT JOIN email_drafts d ON d.session_id = s.id
		LEFT JOIN spend_requests r ON r.session_id = s.id
		WHERE s.owner_user_id = ${userId} AND s.archived_at IS NULL
	`;
	return row;
}

export async function deleteOldNotifications(): Promise<void> {
	const db = getDb();
	await db`DELETE FROM notification_outbox WHERE closed_at < NOW() - INTERVAL '30 days'`;
}
