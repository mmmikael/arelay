import { json } from '@sveltejs/kit';
import type { RequestHandler } from './$types';
import { routeJsonError } from '$lib/server/api-error';
import { markSessionsRead } from '$lib/server/db';

const MAX_IDS = 1000;
const UUID = /^[0-9a-f]{8}(-[0-9a-f]{4}){3}-[0-9a-f]{12}$/i;

/** Takes the ids the user saw, so a delivery that arrives meanwhile stays unread. */
export const POST: RequestHandler = async ({ locals, request }) => {
	const body = (await request.json().catch(() => null)) as { ids?: unknown } | null;
	const ids = body?.ids;
	const valid =
		Array.isArray(ids) &&
		ids.length <= MAX_IDS &&
		ids.every((id) => typeof id === 'string' && UUID.test(id));
	if (!valid) return routeJsonError(locals, 400, `ids must list at most ${MAX_IDS} session ids`);
	await markSessionsRead(locals.user!.id, ids);
	return json({ ok: true });
};
