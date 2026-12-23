import { json } from '@sveltejs/kit';
import type { RequestHandler } from './$types';
import { routeJsonError } from '$lib/server/api-error';
import { areNotificationsEnabled } from '$lib/server/notifications/config';
import { isTimeZone, localTime } from '$lib/server/notifications/daily';
import { saveNotificationPreferences } from '$lib/server/notifications/db';

export const PUT: RequestHandler = async ({ locals, request }) => {
	if (!areNotificationsEnabled()) {
		return routeJsonError(locals, 404, 'Notifications are not enabled');
	}
	const body = (await request.json().catch(() => null)) as Record<string, unknown> | null;
	const { approvalEmails, dailyEmail, dailyHour, timeZone } = body ?? {};
	if (typeof approvalEmails !== 'boolean' || typeof dailyEmail !== 'boolean') {
		return routeJsonError(locals, 400, 'approvalEmails and dailyEmail must be true or false');
	}
	if (
		typeof dailyHour !== 'number' ||
		!Number.isInteger(dailyHour) ||
		dailyHour < 0 ||
		dailyHour > 23
	) {
		return routeJsonError(locals, 400, 'dailyHour must be a whole hour from 0 to 23');
	}
	if (!isTimeZone(timeZone)) {
		return routeJsonError(locals, 400, 'timeZone is not known');
	}

	const now = new Date();
	const passed = localTime(now, timeZone).hour >= dailyHour;
	const preferences = { approvalEmails, dailyEmail, dailyHour, timeZone };
	await saveNotificationPreferences(locals.user!.id, preferences, passed ? now : null);
	return json({ preferences });
};
