import { json } from '@sveltejs/kit';
import type { RequestHandler } from './$types';
import { routeJsonError } from '$lib/server/api-error';
import { signApproval } from '$lib/server/approvals/signatures';
import { getWebAuthnSettings } from '$lib/server/webauthn';

export const POST: RequestHandler = async ({ locals, params, request, url }) => {
	const { rpID, origin } = getWebAuthnSettings(url);
	const signed = await signApproval({
		id: params.id,
		userId: locals.user!.id,
		response: await request.json().catch(() => null),
		rpID,
		origin
	});
	if (!signed) return routeJsonError(locals, 403, 'Your passkey could not be verified. Try again.');
	return json({ ok: true });
};
