import { json } from '@sveltejs/kit';
import type { RequestHandler } from './$types';
import { routeJsonError } from '$lib/server/api-error';
import { listHistory } from '$lib/server/approvals/history';

export const GET: RequestHandler = async ({ locals, url }) => {
	const page = await listHistory(locals.user!.id, url.searchParams.get('cursor'));
	if (!page) return routeJsonError(locals, 400, 'Invalid cursor');
	return json(page, { headers: { 'cache-control': 'private, no-store' } });
};
