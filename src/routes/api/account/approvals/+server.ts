import { json } from '@sveltejs/kit';
import type { RequestHandler } from './$types';
import { routeJsonError } from '$lib/server/api-error';
import { saveSignEmails } from '$lib/server/approvals/settings';
import { verifyExistingPasskey } from '$lib/server/passkey-reauth';

export const PUT: RequestHandler = async ({ cookies, locals, request, url }) => {
	const userId = locals.user!.id;
	const body = (await request.json().catch(() => null)) as Record<string, unknown> | null;
	if (typeof body?.sign_emails !== 'boolean') {
		return routeJsonError(locals, 400, 'sign_emails must be true or false');
	}
	if (!body.sign_emails) {
		// The setting guards against a stolen session, so a session alone cannot turn it off.
		const check = await verifyExistingPasskey({
			cookies,
			url,
			userId,
			response: body.assertion as Parameters<typeof verifyExistingPasskey>[0]['response']
		});
		if (!check.ok) return routeJsonError(locals, check.status, check.error);
	}
	await saveSignEmails(userId, body.sign_emails);
	return json({ ok: true });
};
