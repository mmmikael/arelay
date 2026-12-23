import { json } from '@sveltejs/kit';
import type { RequestHandler } from './$types';
import { routeJsonError } from '$lib/server/api-error';
import { pushConfig } from '$lib/server/notifications/config';
import {
	deletePushSubscription,
	parsePushSubscription,
	savePushSubscription
} from '$lib/server/notifications/push';

export const POST: RequestHandler = async ({ locals, request }) => {
	if (!pushConfig()) return routeJsonError(locals, 404, 'Push notifications are not enabled');
	const subscription = parsePushSubscription(await request.json().catch(() => null));
	if (!subscription) {
		return routeJsonError(locals, 400, 'This browser uses a push service that is not supported');
	}
	await savePushSubscription(locals.user!.id, subscription);
	return json({ ok: true }, { status: 201 });
};

export const DELETE: RequestHandler = async ({ locals, request }) => {
	const body = (await request.json().catch(() => null)) as { endpoint?: unknown } | null;
	if (typeof body?.endpoint !== 'string') {
		return routeJsonError(locals, 400, 'endpoint is required');
	}
	await deletePushSubscription(locals.user!.id, body.endpoint);
	return json({ ok: true });
};
