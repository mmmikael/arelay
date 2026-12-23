import { json } from '@sveltejs/kit';
import type { RequestHandler } from './$types';
import { routeJsonError } from '$lib/server/api-error';
import { getAgentResponse } from '$lib/server/session-replies';

export const GET: RequestHandler = async ({ locals, params }) => {
	const response = await getAgentResponse(params.id, locals.agentUser!.id);
	if (!response) return routeJsonError(locals, 404, 'Session not found');
	return json(response, { headers: { 'cache-control': 'no-store' } });
};
