import { json } from '@sveltejs/kit';
import {
	generateAuthenticationOptions,
	type AuthenticatorTransportFuture
} from '@simplewebauthn/server';
import type { RequestHandler } from './$types';
import { listPasskeysForUser } from '$lib/server/db';
import { routeJsonError } from '$lib/server/api-error';
import {
	challengeExpiresAt,
	getWebAuthnSettings,
	setRegisterChallenge
} from '$lib/server/webauthn';

export const POST: RequestHandler = async ({ cookies, locals, url }) => {
	if (!locals.user) return routeJsonError(locals, 401, 'Sign in before adding a passkey.');

	const passkeys = await listPasskeysForUser(locals.user.id);
	const options = await generateAuthenticationOptions({
		rpID: getWebAuthnSettings(url).rpID,
		userVerification: 'required',
		timeout: 60_000,
		allowCredentials: passkeys.map(({ id, transports }) => ({
			id,
			transports: transports as AuthenticatorTransportFuture[]
		}))
	});

	setRegisterChallenge(cookies, {
		challenge: options.challenge,
		userId: locals.user.id,
		purpose: 'verify-existing-passkey',
		expiresAt: challengeExpiresAt()
	});
	return json(options);
};
