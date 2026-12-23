import { json } from '@sveltejs/kit';
import { generateAuthenticationOptions } from '@simplewebauthn/server';
import type { RequestHandler } from './$types';
import { getE2eeConfig, getWebAuthnCredential, listPasskeysForUser } from '$lib/server/db';
import { parsePasskeyEncryptedPrivateKey } from '$lib/server/e2ee-passkey-config';
import { challengeExpiresAt, getWebAuthnSettings, setLoginChallenge } from '$lib/server/webauthn';
import { DETERMINISTIC_PRF_SALT_B64URL } from '$lib/e2ee-passkey-salt';

type LoginOptionsBody = {
	loginCredentialId?: string;
};

export const POST: RequestHandler = async ({ cookies, request, url }) => {
	const body = (await request.json().catch(() => ({}))) as LoginOptionsBody;
	const loginCredentialId =
		typeof body.loginCredentialId === 'string' ? body.loginCredentialId.trim() : '';

	let userId: string | null = null;
	let allowCredentials:
		| Array<{
				id: string;
				type: 'public-key';
				transports?: AuthenticatorTransport[];
		  }>
		| undefined;
	let legacyPrfSalt: string | null = null;

	// Never look accounts up by email here: the response would reveal who has one.
	// A credential ID is unguessable, and without one the browser offers its own passkeys.
	if (loginCredentialId) {
		const credential = await getWebAuthnCredential(loginCredentialId);
		userId = credential?.user_id ?? null;
	}

	if (userId) {
		const passkeys = await listPasskeysForUser(userId);
		if (passkeys.length > 0) {
			allowCredentials = passkeys.map((passkey) => ({
				id: passkey.id,
				type: 'public-key' as const,
				transports: passkey.transports as AuthenticatorTransport[] | undefined
			}));
		}
	}

	if (userId) {
		const encryptedPrivateKey = parsePasskeyEncryptedPrivateKey(
			(await getE2eeConfig(userId))?.passkey_encrypted_private_key
		);
		if (encryptedPrivateKey && encryptedPrivateKey.salt !== DETERMINISTIC_PRF_SALT_B64URL) {
			legacyPrfSalt = encryptedPrivateKey.salt;
		}
	}

	const { rpID } = getWebAuthnSettings(url);
	const options = await generateAuthenticationOptions({
		rpID,
		userVerification: 'required',
		timeout: 60_000,
		allowCredentials
	});

	setLoginChallenge(cookies, {
		challenge: options.challenge,
		expiresAt: challengeExpiresAt()
	});

	return json({
		...options,
		extensions: {
			...options.extensions,
			prf: {
				eval: {
					first: DETERMINISTIC_PRF_SALT_B64URL,
					...(legacyPrfSalt ? { second: legacyPrfSalt } : {})
				}
			}
		}
	});
};
