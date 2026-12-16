import { json } from '@sveltejs/kit';
import { verifyRegistrationResponse } from '@simplewebauthn/server';
import type { RegistrationResponseJSON } from '@simplewebauthn/server';
import type { RequestHandler } from './$types';
import { createWebAuthnCredential, getUser } from '$lib/server/db';
import { consumeRegisterChallenge, getWebAuthnSettings } from '$lib/server/webauthn';
import { routeJsonError } from '$lib/server/api-error';

export const POST: RequestHandler = async ({ cookies, locals, request, url }) => {
	if (!locals.user) {
		return routeJsonError(locals, 401, 'Sign in before adding a passkey.');
	}

	const challenge = consumeRegisterChallenge(cookies);
	if (!challenge) {
		return routeJsonError(locals, 400, 'Passkey challenge expired. Try again.');
	}
	if (challenge.userId !== locals.user.id) {
		return routeJsonError(locals, 403, 'Passkey challenge does not match this account.');
	}
	if (challenge.purpose !== 'add-passkey') {
		return routeJsonError(locals, 403, 'Invalid passkey registration challenge.');
	}

	const user = await getUser(challenge.userId);
	if (!user) {
		return routeJsonError(locals, 404, 'User not found.');
	}

	const response = (await request.json().catch(() => null)) as RegistrationResponseJSON | null;
	if (!response) return routeJsonError(locals, 400, 'Missing passkey registration.');
	const { origin, rpID } = getWebAuthnSettings(url);
	const verification = await verifyRegistrationResponse({
		response,
		expectedChallenge: challenge.challenge,
		expectedOrigin: origin,
		expectedRPID: rpID,
		requireUserVerification: true
	}).catch(() => null);

	if (!verification?.verified) {
		return routeJsonError(locals, 401, 'Passkey registration failed.');
	}

	const { credential, credentialDeviceType, credentialBackedUp } = verification.registrationInfo;
	try {
		await createWebAuthnCredential({
			id: credential.id,
			userId: user.id,
			publicKey: credential.publicKey,
			counter: credential.counter,
			transports: response.response.transports ?? [],
			deviceType: credentialDeviceType,
			backedUp: credentialBackedUp
		});
	} catch (err) {
		if (err instanceof Error && 'code' in err && err.code === '23505') {
			return routeJsonError(
				locals,
				409,
				'Passkey already registered. Choose another provider or security key.'
			);
		}
		throw err;
	}

	return json({
		ok: true,
		user: {
			id: user.id,
			email: user.email,
			displayName: user.display_name
		}
	});
};
