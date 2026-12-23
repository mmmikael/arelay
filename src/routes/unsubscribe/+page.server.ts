import { fail } from '@sveltejs/kit';
import type { Actions, PageServerLoad } from './$types';
import { turnOffEmails } from '$lib/server/notifications/db';
import { readUnsubscribeToken } from '$lib/server/notifications/unsubscribe';

export const load: PageServerLoad = ({ url, setHeaders }) => {
	// The token in the address never reaches other sites, and the form keeps its Origin header.
	setHeaders({ 'cache-control': 'no-store', 'referrer-policy': 'same-origin' });
	return { kind: readUnsubscribeToken(url.searchParams.get('token'))?.kind ?? null };
};

// A button rather than on load: mail scanners open links.
export const actions: Actions = {
	default: async ({ url }) => {
		const token = readUnsubscribeToken(url.searchParams.get('token'));
		if (!token) return fail(400, { done: false });
		await turnOffEmails(token.userId, token.kind);
		return { done: true };
	}
};
