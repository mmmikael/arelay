import { json } from '@sveltejs/kit';
import {
	generateRegistrationOptions,
	type AuthenticationResponseJSON
} from '@simplewebauthn/server';
import type { AuthenticatorTransportFuture } from '@simplewebauthn/server';
import type { RequestHandler } from './$types';
import { routeJsonError } from '$lib/server/api-error';
import { verifyExistingPasskey } from '$lib/server/passkey-reauth';
import {
	challengeExpiresAt,
	getWebAuthnSettings,
	setRegisterChallenge
} from '$lib/server/webauthn';

export const POST: RequestHandler = async ({ cookies, locals, request, url }) => {
	if (!locals.user) {
		return routeJsonError(locals, 401, 'Sign in before adding a passkey.');
	}

	const user = locals.user;

	const reauth = await verifyExistingPasskey({
		cookies,
		url,
		userId: user.id,
		response: (await request.json().catch(() => null)) as AuthenticationResponseJSON | null
	});
	if (!reauth.ok) return routeJsonError(locals, reauth.status, reauth.error);

	const { rpName, rpID } = getWebAuthnSettings(url);
	const options = await generateRegistrationOptions({
		rpName,
		rpID,
		userName: user.email,
		userID: new TextEncoder().encode(user.id),
		userDisplayName: user.display_name || user.email,
		attestationType: 'none',
		excludeCredentials: reauth.credentials.map((credential) => ({
			id: credential.id,
			transports: credential.transports as AuthenticatorTransportFuture[]
		})),
		authenticatorSelection: {
			residentKey: 'required',
			userVerification: 'required'
		},
		timeout: 60_000
	});

	setRegisterChallenge(cookies, {
		challenge: options.challenge,
		userId: user.id,
		purpose: 'add-passkey',
		expiresAt: challengeExpiresAt()
	});

	return json(options);
};
