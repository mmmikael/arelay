import type { AuthenticationResponseJSON } from '@simplewebauthn/server';
import type { RequestHandler } from './$types';
import { routeJsonError } from '$lib/server/api-error';
import { deleteWebAuthnCredential } from '$lib/server/db';
import { verifyExistingPasskey } from '$lib/server/passkey-reauth';

export const DELETE: RequestHandler = async ({ cookies, locals, params, request, url }) => {
	if (params.id === locals.currentPasskeyId) {
		return routeJsonError(locals, 409, 'Sign in with another passkey to remove this one.');
	}

	const response = (await request.json().catch(() => null)) as AuthenticationResponseJSON | null;
	const reauth = await verifyExistingPasskey({ cookies, url, userId: locals.user!.id, response });
	if (!reauth.ok) return routeJsonError(locals, reauth.status, reauth.error);
	if (response?.id === params.id) {
		return routeJsonError(locals, 403, 'Verify with a passkey you are keeping.');
	}

	const result = await deleteWebAuthnCredential(params.id, locals.user!.id);
	if (result === 'not_found') return routeJsonError(locals, 404, 'Passkey not found.');
	if (result === 'last_passkey') {
		return routeJsonError(locals, 409, 'You cannot remove your only passkey.');
	}
	return new Response(null, { status: 204 });
};
