#!/usr/bin/env node
/**
 * Totals on how quickly deliveries are opened and approvals decided. Read-only.
 * Prints counts and durations, never emails, ids or content.
 *
 *   DATABASE_URL=... node scripts/product-metrics.mjs --days 30 --exclude you@example.com
 */
import { parseArgs } from 'node:util';
import postgres from 'postgres';

const { values } = parseArgs({
	options: {
		days: { type: 'string', default: '30' },
		exclude: { type: 'string', multiple: true, default: [] }
	}
});
const days = Number(values.days);
if (!Number.isInteger(days) || days < 1) {
	console.error('--days must be a whole number of days.');
	process.exit(1);
}
if (!process.env.DATABASE_URL) {
	console.error('DATABASE_URL is required.');
	process.exit(1);
}

const exclude = values.exclude.map((email) => email.trim().toLowerCase());
const sql = postgres(process.env.DATABASE_URL, {
	max: 1,
	prepare: false,
	onnotice: () => undefined
});

const metrics = await sql
	.begin('read only', async (tx) => {
		const since = tx`NOW() - make_interval(days => ${days})`;
		const counted = tx`owner_user_id NOT IN (SELECT id FROM users WHERE lower(email) = ANY(${exclude}))`;

		// A window counts only once it has passed, so new deliveries do not look ignored.
		const [opened] = await tx`
			SELECT
				COUNT(*)::int AS deliveries,
				COUNT(*) FILTER (WHERE created_at < NOW() - interval '24 hours')::int AS old_enough_24h,
				COUNT(*) FILTER (
					WHERE created_at < NOW() - interval '24 hours'
						AND read_at < created_at + interval '24 hours'
				)::int AS opened_24h,
				COUNT(*) FILTER (WHERE created_at < NOW() - interval '7 days')::int AS old_enough_7d,
				COUNT(*) FILTER (
					WHERE created_at < NOW() - interval '7 days'
						AND read_at < created_at + interval '7 days'
				)::int AS opened_7d
			FROM inbox_sessions
			WHERE created_at > ${since} AND ${counted}
		`;

		const approvals = {};
		for (const table of ['email_drafts', 'spend_requests']) {
			const [{ exists }] = await tx`SELECT to_regclass(${`public.${table}`}) IS NOT NULL AS exists`;
			if (!exists) continue;
			const [row] = await tx`
				SELECT
					COUNT(*)::int AS requested,
					COUNT(reviewed_at)::int AS decided,
					percentile_cont(0.5) WITHIN GROUP (
						ORDER BY extract(epoch FROM reviewed_at - created_at) / 3600
					) FILTER (WHERE reviewed_at IS NOT NULL) AS median_hours_to_decision,
					COUNT(*) FILTER (
						WHERE status = 'pending' AND created_at < NOW() - interval '48 hours'
					)::int AS pending_over_48h
				FROM ${tx(table)}
				WHERE created_at > ${since} AND ${counted}
			`;
			approvals[table] = row;
		}

		const [accounts] = await tx`
			SELECT
				COUNT(DISTINCT owner_user_id) FILTER (
					WHERE created_at > NOW() - interval '7 days'
				)::int AS received_this_week,
				COUNT(DISTINCT owner_user_id) FILTER (
					WHERE created_at > NOW() - interval '7 days' AND EXISTS (
						SELECT 1 FROM inbox_sessions r
						WHERE r.owner_user_id = s.owner_user_id
							AND r.read_at > NOW() - interval '7 days'
					)
				)::int AS of_those_opened_something
			FROM inbox_sessions s
			WHERE ${counted}
		`;
		return { opened, approvals, accounts };
	})
	.finally(() => sql.end());

console.log(JSON.stringify({ taken_at: new Date().toISOString(), days, ...metrics }, null, 2));
