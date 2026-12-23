import type { Cookies } from '@sveltejs/kit';
import {
	verifyAuthenticationResponse,
	type AuthenticationResponseJSON
} from '@simplewebauthn/server';
import { listCredentialsForUser, updateWebAuthnCredentialCounter } from '$lib/server/db';
import { consumeRegisterChallenge, getWebAuthnSettings } from '$lib/server/webauthn';

type ReauthResult =
	| { ok: true; credentials: Awaited<ReturnType<typeof listCredentialsForUser>> }
	| { ok: false; status: 401 | 403; error: string };

/**
 * Require a fresh passkey check, so a stolen session cookie alone is not enough.
 * The challenge comes from /api/auth/passkeys/register/reauth.
 */
export async function verifyExistingPasskey(input: {
	cookies: Cookies;
	url: URL;
	userId: string;
	response: AuthenticationResponseJSON | null | undefined;
}): Promise<ReauthResult> {
	const { cookies, url, userId, response } = input;
	const challenge = consumeRegisterChallenge(cookies);
	if (challenge?.purpose !== 'verify-existing-passkey' || challenge.userId !== userId) {
		return { ok: false, status: 403, error: 'Verify an existing passkey to continue.' };
	}
	const credentials = await listCredentialsForUser(userId);
	const existing = credentials.find(({ id }) => id === response?.id);
	if (!response || !existing) {
		return { ok: false, status: 403, error: 'Use a passkey registered to this account.' };
	}
	const { rpID, origin } = getWebAuthnSettings(url);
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
		return { ok: false, status: 401, error: 'Passkey verification failed. Try again.' };
	}
	await updateWebAuthnCredentialCounter(existing.id, verification.authenticationInfo.newCounter);
	return { ok: true, credentials };
}
