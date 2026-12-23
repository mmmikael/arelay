import { json } from '@sveltejs/kit';
import type { RequestHandler } from './$types';
import { SPEND_REVIEW_RELAY_PLUGIN_ID, requirePlugin } from '$lib/plugins';
import { listSpendForApproval } from '$plugins/spend-review-relay/server';

/** Open payments, and those approved in the last 24 hours for the daily total of a rule. */
export const GET: RequestHandler = async ({ locals }) => {
	requirePlugin(SPEND_REVIEW_RELAY_PLUGIN_ID);
	return json(await listSpendForApproval(locals.user!.id), {
		headers: { 'cache-control': 'private, no-store' }
	});
};
