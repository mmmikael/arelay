import { building } from '$app/environment';
import { rootLogger } from '$lib/server/logger';
import { sendSystemEmail } from '$lib/server/mailer';
import {
	areNotificationsEnabled,
	isNotificationRecipientAllowed,
	notificationOrigin
} from './config';
import { attentionEmailContent, attentionMessage, dailyEmailContent } from './content';
import { isDailyDue } from './daily';
import {
	claimDaily,
	claimDueNotifications,
	closeNotifications,
	countStillNeeded,
	dailyCounts,
	deleteOldNotifications,
	getNotificationPreferences,
	getNotificationUserEmail,
	listDailyCandidates,
	retryNotifications,
	type ClaimedNotification
} from './db';
import { sendPushToUser } from './push';
import { createUnsubscribeToken, type UnsubscribeKind } from './unsubscribe';

const POLL_MS = 30_000;
const DAY_MS = 24 * 60 * 60 * 1000;

function unsubscribe(origin: string, userId: string, kind: UnsubscribeKind) {
	const url = `${origin}/unsubscribe?token=${encodeURIComponent(createUnsubscribeToken(userId, kind))}`;
	return { url, headers: { 'List-Unsubscribe': `<${url}>` } };
}

async function notifyUser(
	userId: string,
	items: ClaimedNotification[],
	origin: string
): Promise<void> {
	const ids = items.map((item) => item.id);
	const [email, preferences, count] = await Promise.all([
		getNotificationUserEmail(userId),
		getNotificationPreferences(userId),
		countStillNeeded(items.map((item) => item.session_id))
	]);
	if (!email || !count || !isNotificationRecipientAllowed(email)) {
		await closeNotifications(ids, false);
		return;
	}
	// Only on the first try: a retry is for the email, and a second push would repeat itself.
	const firstTry = items.every((item) => item.attempts === 1);
	const pushed = firstTry ? await sendPushToUser(userId, attentionMessage(count)) : 0;
	if (!preferences.approvalEmails) {
		await closeNotifications(ids, pushed > 0);
		return;
	}
	const stop = unsubscribe(origin, userId, 'approvals');
	await sendSystemEmail({
		to: email,
		origin,
		content: attentionEmailContent({ count, url: `${origin}/portal`, unsubscribeUrl: stop.url }),
		headers: stop.headers,
		consoleMessage: `[notifications] ${count} waiting for ${email}`
	});
	await closeNotifications(ids, true);
}

async function sendDueAttention(origin: string): Promise<void> {
	const byUser = new Map<string, ClaimedNotification[]>();
	for (const item of await claimDueNotifications()) {
		byUser.set(item.user_id, [...(byUser.get(item.user_id) ?? []), item]);
	}
	for (const [userId, items] of byUser) {
		try {
			await notifyUser(userId, items, origin);
		} catch (err) {
			rootLogger.error({ err, userId }, 'notification failed');
			await retryNotifications(
				items.map((item) => item.id),
				err instanceof Error ? err.message : 'Unknown error'
			);
		}
	}
}

async function sendDueDaily(origin: string, now: Date): Promise<void> {
	for (const candidate of await listDailyCandidates()) {
		try {
			const due = isDailyDue({
				now,
				hour: candidate.daily_hour,
				timeZone: candidate.time_zone,
				lastDailyAt: candidate.last_daily_at
			});
			if (!due || !isNotificationRecipientAllowed(candidate.email)) continue;
			if (!(await claimDaily(candidate))) continue;
			const since = candidate.last_daily_at ?? new Date(now.getTime() - DAY_MS);
			const counts = await dailyCounts(candidate.user_id, since);
			if (!counts.unread && !counts.waiting) continue;
			const stop = unsubscribe(origin, candidate.user_id, 'daily');
			await sendSystemEmail({
				to: candidate.email,
				origin,
				content: dailyEmailContent({
					...counts,
					url: `${origin}/portal/brief`,
					unsubscribeUrl: stop.url
				}),
				headers: stop.headers,
				consoleMessage: `[notifications] daily count for ${candidate.email}`
			});
		} catch (err) {
			rootLogger.error({ err, userId: candidate.user_id }, 'daily email failed');
		}
	}
}

export async function runNotificationTick(origin: string, now = new Date()): Promise<void> {
	await sendDueAttention(origin);
	await sendDueDaily(origin, now);
	await deleteOldNotifications();
}

let started = false;

/** One loop per server process. Several processes can run it at once. */
export function startNotificationWorker(): void {
	if (started || building || !areNotificationsEnabled()) return;
	const origin = notificationOrigin();
	if (!origin) {
		rootLogger.error('NOTIFICATIONS_ENABLED needs ORIGIN for the links in emails; not started');
		return;
	}
	started = true;
	const run = async () => {
		try {
			await runNotificationTick(origin);
		} catch (err) {
			rootLogger.error({ err }, 'notification worker tick failed');
		}
		setTimeout(run, POLL_MS).unref();
	};
	setTimeout(run, POLL_MS).unref();
}
