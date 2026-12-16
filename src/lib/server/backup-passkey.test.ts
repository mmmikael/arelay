import { testPasskeyEncryptedPrivateKey } from './e2ee-config-fixtures';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { POST as reauth } from '../../routes/api/auth/passkeys/register/reauth/+server';
import { POST as options } from '../../routes/api/auth/passkeys/register/options/+server';
import { POST as verify } from '../../routes/api/auth/passkeys/register/verify/+server';
import { POST as login } from '../../routes/api/auth/passkeys/login/verify/+server';
import { setLoginChallenge } from './webauthn';
import { getSessionCookieName, verifySession } from './session';
import { createWebAuthnCredential, updateWebAuthnCredentialCounter } from './db';
import { verifyAuthenticationResponse, verifyRegistrationResponse } from '@simplewebauthn/server';

const user = { id: 'owner', email: 'owner@example.org' };
const primary = {
	id: 'primary',
	user_id: user.id,
	public_key: new Uint8Array([1]),
	counter: 1,
	transports: ['internal']
};

vi.mock('$env/dynamic/private', () => ({ env: { SESSION_SECRET: 'test-secret' } }));
vi.mock('./db', () => ({
	getUser: async () => user,
	listPasskeysForUser: async () => [primary],
	listCredentialsForUser: async () => [primary],
	createWebAuthnCredential: vi.fn(),
	updateWebAuthnCredentialCounter: vi.fn(),
	getWebAuthnCredential: async () => ({ ...primary, id: 'backup' }),
	getE2eeConfig: async () => ({
		passkey_encrypted_private_key: { ...testPasskeyEncryptedPrivateKey, credentialId: primary.id }
	})
}));
vi.mock('@simplewebauthn/server', async (importOriginal) => ({
	...(await importOriginal<typeof import('@simplewebauthn/server')>()),
	verifyAuthenticationResponse: vi.fn(async () => ({
		verified: true,
		authenticationInfo: { newCounter: 2 }
	})),
	verifyRegistrationResponse: vi.fn(async () => ({
		verified: true,
		registrationInfo: {
			credential: { id: 'backup', publicKey: new Uint8Array([2]), counter: 0 },
			credentialDeviceType: 'singleDevice',
			credentialBackedUp: false
		}
	}))
}));

const jar = new Map<string, string>();
function event<T extends import('@sveltejs/kit').RequestEvent>(
	body: unknown = {},
	owner: typeof user | null = user
) {
	return {
		url: new URL('https://example.org'),
		locals: { user: owner },
		cookies: jar,
		request: new Request('https://example.org', { method: 'POST', body: JSON.stringify(body) })
	} as unknown as T;
}

async function beginEnrollment() {
	const challenge = await (await reauth(event())).json();
	expect(challenge.allowCredentials).toMatchObject([{ id: primary.id }]);
	const result = await options(event({ id: primary.id }));
	expect(result.status).toBe(200);
	expect(verifyAuthenticationResponse).toHaveBeenCalledWith(
		expect.objectContaining({
			expectedChallenge: challenge.challenge,
			requireUserVerification: true,
			expectedOrigin: 'https://example.org',
			expectedRPID: 'example.org'
		})
	);
	return result.json();
}

describe('backup passkeys', () => {
	beforeEach(() => {
		jar.clear();
		vi.clearAllMocks();
	});

	it('requires a session at every step', async () => {
		for (const route of [reauth, options, verify]) {
			expect((await route(event({}, null))).status).toBe(401);
		}
	});

	it('rejects missing proof, foreign credentials and failed assertions', async () => {
		expect((await options(event({ id: primary.id }))).status).toBe(403);
		await reauth(event());
		expect((await options(event({ id: 'foreign' }))).status).toBe(403);
		expect(verifyAuthenticationResponse).not.toHaveBeenCalled();
		await reauth(event());
		vi.mocked(verifyAuthenticationResponse).mockRejectedValueOnce(new Error('invalid assertion'));
		expect((await options(event({ id: primary.id }))).status).toBe(401);
		expect(updateWebAuthnCredentialCounter).not.toHaveBeenCalled();
		expect((await verify(event())).status).toBe(400);
	});

	it('rejects a reauthentication challenge at registration and a change of account', async () => {
		await reauth(event());
		expect((await verify(event())).status).toBe(403);
		await beginEnrollment();
		expect((await verify(event({}, { ...user, id: 'other' }))).status).toBe(403);
		expect(createWebAuthnCredential).not.toHaveBeenCalled();
	});

	it('excludes existing passkeys, saves a verified backup and consumes the challenge', async () => {
		const creation = await beginEnrollment();
		expect(creation.excludeCredentials).toMatchObject([{ id: primary.id }]);
		expect(updateWebAuthnCredentialCounter).toHaveBeenCalledWith(primary.id, 2);
		const registration = { id: 'backup', response: { transports: ['usb'] } };
		expect((await verify(event(registration))).status).toBe(200);
		expect(verifyRegistrationResponse).toHaveBeenCalledWith(
			expect.objectContaining({
				expectedChallenge: creation.challenge,
				requireUserVerification: true
			})
		);
		expect(createWebAuthnCredential).toHaveBeenCalledWith(
			expect.objectContaining({
				userId: user.id,
				id: 'backup',
				transports: ['usb'],
				backedUp: false
			})
		);
		expect((await verify(event(registration))).status).toBe(400);
		expect(createWebAuthnCredential).toHaveBeenCalledTimes(1);
	});

	it('reports a duplicate without overwriting the existing credential', async () => {
		await beginEnrollment();
		vi.mocked(createWebAuthnCredential).mockRejectedValueOnce(
			Object.assign(new Error('duplicate'), { code: '23505' })
		);
		expect((await verify(event({ id: 'backup', response: {} }))).status).toBe(409);
	});

	it('signs in with the backup without returning the primary passkey envelope', async () => {
		const request = event<Parameters<typeof login>[0]>({ id: 'backup' }, null);
		setLoginChallenge(request.cookies, { challenge: 'login', expiresAt: Date.now() + 60000 });
		expect(await (await login(request)).json()).toMatchObject({
			ok: true,
			passkeyEncryptedPrivateKey: null
		});
		expect(verifySession(jar.get(getSessionCookieName()))).toMatchObject({
			userId: user.id,
			credentialId: 'backup'
		});
	});
});
