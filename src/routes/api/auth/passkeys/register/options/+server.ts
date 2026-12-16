import { json } from '@sveltejs/kit';
import {
	generateRegistrationOptions,
	verifyAuthenticationResponse,
	type AuthenticationResponseJSON
} from '@simplewebauthn/server';
import type { AuthenticatorTransportFuture } from '@simplewebauthn/server';
import type { RequestHandler } from './$types';
import { listCredentialsForUser, updateWebAuthnCredentialCounter } from '$lib/server/db';
import { routeJsonError } from '$lib/server/api-error';
import {
	challengeExpiresAt,
	consumeRegisterChallenge,
	getWebAuthnSettings,
	setRegisterChallenge
} from '$lib/server/webauthn';

export const POST: RequestHandler = async ({ cookies, locals, request, url }) => {
	if (!locals.user) {
		return routeJsonError(locals, 401, 'Sign in before adding a passkey.');
	}

	const user = locals.user;

	const challenge = consumeRegisterChallenge(cookies);
	if (challenge?.purpose !== 'verify-existing-passkey' || challenge.userId !== user.id) {
		return routeJsonError(locals, 403, 'Verify an existing passkey to continue.');
	}
	const response = (await request.json().catch(() => null)) as AuthenticationResponseJSON | null;
	const credentials = await listCredentialsForUser(user.id);
	const existing = credentials.find(({ id }) => id === response?.id);
	if (!response || !existing) {
		return routeJsonError(locals, 403, 'Use a passkey registered to this account.');
	}
	const { rpName, rpID, origin } = getWebAuthnSettings(url);
	const verification = await verifyAuthenticationResponse({
		response,
		expectedChallenge: challenge.challenge,
		expectedOrigin: origin,
		expectedRPID: rpID,
		requireUserVerification: true,
		credential: {
			id: existing.id,
			publicKey: new Uint8Array(existing.public_key),
			counter: Number(existing.counter)
		}
	}).catch(() => null);
	if (!verification?.verified) {
		return routeJsonError(locals, 401, 'Passkey verification failed. Try again.');
	}
	await updateWebAuthnCredentialCounter(existing.id, verification.authenticationInfo.newCounter);

	const options = await generateRegistrationOptions({
		rpName,
		rpID,
		userName: user.email,
		userID: new TextEncoder().encode(user.id),
		userDisplayName: user.display_name || user.email,
		attestationType: 'none',
		excludeCredentials: credentials.map((credential) => ({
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
