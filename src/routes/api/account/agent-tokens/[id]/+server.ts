import { json } from '@sveltejs/kit';
import type { RequestHandler } from './$types';
import { revokeAgentApiToken, setAgentTokenMuted } from '$lib/server/db';
import { routeJsonError } from '$lib/server/api-error';

export const PATCH: RequestHandler = async ({ locals, params, request }) => {
	const body = (await request.json().catch(() => null)) as { muted?: unknown } | null;
	if (typeof body?.muted !== 'boolean') {
		return routeJsonError(locals, 400, 'muted must be true or false');
	}
	if (!(await setAgentTokenMuted(locals.user!.id, params.id, body.muted))) {
		return routeJsonError(locals, 404, 'Token not found');
	}
	return json({ ok: true });
};

export const DELETE: RequestHandler = async ({ locals, params }) => {
	const revoked = await revokeAgentApiToken(locals.user!.id, params.id);
	if (!revoked) {
		return routeJsonError(locals, 404, 'Token not found');
	}
	return json({ ok: true });
};
