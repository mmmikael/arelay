import {
	createHash,
	createSign,
	generateKeyPairSync,
	randomUUID,
	type KeyObject
} from 'node:crypto';
import { beforeEach, describe, expect, it, vi } from 'vitest';

vi.mock('$app/environment', () => ({ building: false, dev: false }));
vi.mock('$env/dynamic/private', () => ({
	env: { DATABASE_URL: process.env.TEST_DB_URL, SESSION_SECRET: 'test-secret' }
}));

import {
	describeEmail,
	describeSpend,
	hashAction,
	matchesSignature,
	toBase64Url
} from '$lib/approval-proof';
import { createEncryptedSession } from '../db';
import { getDb } from '../db-connection';
import { createTestUser, envelope, TEST_DB_URL } from '../test-db';
import { checkSignature, isHashList, signApproval, startApproval } from './signatures';

const RP = { rpID: 'relay.test', origin: 'https://relay.test' };
type Passkey = { id: string; privateKey: KeyObject };

const sha = (value: string | Buffer) => createHash('sha256').update(value).digest();
const newSalt = () => toBase64Url(crypto.getRandomValues(new Uint8Array(32)));

async function createPasskey(userId: string): Promise<Passkey> {
	const { publicKey, privateKey } = generateKeyPairSync('ec', { namedCurve: 'P-256' });
	const { x, y } = publicKey.export({ format: 'jwk' });
	const cose = Buffer.concat([
		Buffer.from('a5010203262001215820', 'hex'),
		Buffer.from(x!, 'base64url'),
		Buffer.from('225820', 'hex'),
		Buffer.from(y!, 'base64url')
	]);
	const id = randomUUID().replaceAll('-', '');
	await getDb()`
		INSERT INTO webauthn_credentials (id, user_id, public_key) VALUES (${id}, ${userId}, ${cose})
	`;
	return { id, privateKey };
}

/** What an authenticator returns after the user confirmed. */
function assertion(passkey: Passkey, challenge: Uint8Array, origin = RP.origin) {
	const clientData = Buffer.from(
		JSON.stringify({ type: 'webauthn.get', challenge: toBase64Url(challenge), origin })
	);
	const authenticatorData = Buffer.concat([sha(RP.rpID), Buffer.from([5, 0, 0, 0, 0])]);
	const signature = createSign('SHA256')
		.update(Buffer.concat([authenticatorData, sha(clientData)]))
		.sign(passkey.privateKey);
	return {
		id: passkey.id,
		rawId: passkey.id,
		type: 'public-key' as const,
		clientExtensionResults: {},
		response: {
			clientDataJSON: clientData.toString('base64url'),
			authenticatorData: authenticatorData.toString('base64url'),
			signature: signature.toString('base64url')
		}
	};
}

const payment = { payee: 'Vercel', amount_minor: 2000, currency: 'usd', description: 'Hosting' };
const email = {
	to: 'a@example.com',
	cc: ['c@example.com'],
	bcc: ['b@example.com'],
	from: { email: 'me@example.com', name: 'Me' },
	subject: 'Hello',
	html: '<p>Hi</p>',
	text: 'Hi',
	attachments: [{ filename: 'a.png', type: 'image/png', content_id: 'a', content: 'AAAA' }]
};

describe.skipIf(!TEST_DB_URL)('signed approvals', () => {
	let userId: string;
	let sessionId: string;
	let passkey: Passkey;

	beforeEach(async () => {
		userId = await createTestUser();
		passkey = await createPasskey(userId);
		sessionId = randomUUID();
		await createEncryptedSession({
			id: sessionId,
			ownerUserId: userId,
			encryptedTitle: envelope()
		});
	});

	async function sign(actions: string[]) {
		const salts = actions.map(newSalt);
		const hashes = await Promise.all(actions.map((action, i) => hashAction(salts[i], action)));
		const { id, challenge } = await startApproval(userId, hashes);
		expect(await signApproval({ id, userId, response: assertion(passkey, challenge), ...RP })).toBe(
			true
		);
		return salts.map((salt) => ({ id, salt, encrypted_details: envelope() }));
	}
	const check = (approval: unknown, action: string, user = userId, required = true) =>
		checkSignature({ userId: user, sessionId, body: { approval }, action, required });
	const spendAction = (change: object = {}, version = 'r1') =>
		describeSpend({ sessionId, version }, { ...payment, ...change });
	const emailAction = (change: object = {}, version = 'd1:1') =>
		describeEmail({ sessionId, version }, { ...email, ...change });

	it('accepts what was signed, once', async () => {
		const [proof] = await sign([spendAction()]);
		expect(await check(proof, spendAction())).toBeNull();
		expect(await check(proof, spendAction())).toContain('already used');
	});

	it('accepts one of two requests that arrive at once', async () => {
		const [proof] = await sign([spendAction()]);
		const results = await Promise.all([1, 2, 3].map(() => check(proof, spendAction())));
		expect(results.filter((result) => result === null)).toHaveLength(1);
	});

	it('refuses a payment when any field or the request differs', async () => {
		const [proof] = await sign([spendAction()]);
		const changes = [
			{ payee: 'Other' },
			{ amount_minor: 2001 },
			{ currency: 'eur' },
			{ description: 'Hosting and more' }
		];
		for (const change of changes) {
			expect(await check(proof, spendAction(change)), JSON.stringify(change)).toBeTruthy();
		}
		expect(await check(proof, spendAction({}, 'r2'))).toBeTruthy();
		expect(await check(proof, spendAction())).toBeNull();
	});

	it('refuses an email when any field or the revision differs', async () => {
		const [proof] = await sign([await emailAction()]);
		const [file] = email.attachments;
		const changes = [
			{ to: 'x@example.com' },
			{ cc: undefined },
			{ cc: ['c@example.com', 'x@example.com'] },
			{ bcc: ['x@example.com'] },
			{ bcc: 'b@example.com' },
			{ from: { email: 'x@example.com', name: 'Me' } },
			{ from: { email: 'me@example.com', name: 'You' } },
			{ subject: 'Hello!' },
			{ html: '<p>Hi!</p>' },
			{ text: undefined },
			{ text: 'Hi!' },
			{ attachments: undefined },
			{ attachments: [{ ...file, content: 'AAAB' }] },
			{ attachments: [{ ...file, filename: 'b.png' }] },
			{ attachments: [file, file] }
		];
		for (const change of changes) {
			expect(await check(proof, await emailAction(change)), JSON.stringify(change)).toBeTruthy();
		}
		expect(await check(proof, await emailAction({}, 'd1:2'))).toBeTruthy();
		expect(await check(proof, await emailAction())).toBeNull();
	});

	it('covers a batch with one signature, and nothing added to it', async () => {
		const [first, second] = [spendAction(), spendAction({ amount_minor: 5 })];
		const proofs = await sign([first, second]);
		expect(await check(proofs[1], second)).toBeNull();
		expect(await check(proofs[0], spendAction({ amount_minor: 6 }))).toBeTruthy();
		// The proof of one item does not open another.
		expect(await check(proofs[1], first)).toBeTruthy();
		expect(await check(proofs[0], first)).toBeNull();
	});

	it("refuses another user's passkey, session, origin and challenge", async () => {
		const stranger = await createTestUser();
		const strangerKey = await createPasskey(stranger);
		const action = spendAction();
		const salt = newSalt();
		const start = async () => startApproval(userId, [await hashAction(salt, action)]);
		const { id, challenge } = await start();
		const other = await start();
		const attempt = (response: ReturnType<typeof assertion> | null, user = userId) =>
			signApproval({ id, userId: user, response, ...RP });

		expect(await attempt(assertion(strangerKey, challenge))).toBe(false);
		expect(await attempt(assertion(strangerKey, challenge), stranger)).toBe(false);
		expect(await attempt(assertion(passkey, challenge, 'https://evil.test'))).toBe(false);
		expect(await attempt(assertion(passkey, other.challenge))).toBe(false);
		expect(await attempt(null)).toBe(false);
		const proof = { id, salt, encrypted_details: envelope() };
		expect(await check(proof, action)).toBeTruthy();

		expect(await attempt(assertion(passkey, challenge))).toBe(true);
		// The same answer does not sign twice, and only its owner can use it.
		expect(await attempt(assertion(passkey, challenge))).toBe(false);
		expect(await check(proof, action, stranger)).toBeTruthy();
		expect(await check(proof, action)).toBeNull();
	});

	it('expires unsigned requests and unused signatures', async () => {
		const action = spendAction();
		const { id, challenge } = await startApproval(userId, [await hashAction(newSalt(), action)]);
		await getDb()`UPDATE approvals SET created_at = NOW() - INTERVAL '6 minutes' WHERE id = ${id}`;
		expect(await signApproval({ id, userId, response: assertion(passkey, challenge), ...RP })).toBe(
			false
		);
		const [proof] = await sign([action]);
		await getDb()`
			UPDATE approvals SET signed_at = NOW() - INTERVAL '16 minutes' WHERE id = ${proof.id}
		`;
		expect(await check(proof, action)).toBeTruthy();
	});

	it('needs a proof only where one is required, but never ignores a bad one', async () => {
		const action = await emailAction();
		expect(await check(undefined, action, userId, false)).toBeNull();
		expect(await check(undefined, action)).toContain('passkey');
		for (const bad of [null, {}, 'x', { id: randomUUID(), salt: newSalt() }]) {
			expect(await check(bad, action, userId, false)).toBeTruthy();
		}
	});

	it('leaves a record that can be checked later', async () => {
		const action = spendAction();
		const [{ id, salt }] = await sign([action]);
		const [row] = await getDb()<
			Array<{ nonce: string; hashes: string[]; client_data_json: string }>
		>`SELECT nonce, hashes, client_data_json FROM approvals WHERE id = ${id}`;
		expect(await matchesSignature(userId, { salt, action }, row)).toBe(true);
		const changed = spendAction({ amount_minor: 9 });
		expect(await matchesSignature(userId, { salt, action: changed }, row)).toBe(false);
		expect(await matchesSignature(userId, { salt, action }, { ...row, nonce: 'x' })).toBe(false);
	});

	it('limits the size and shape of a batch', () => {
		const hash = newSalt();
		expect(isHashList([hash])).toBe(true);
		for (const bad of [[], [hash, hash], ['short'], 'x', Array.from({ length: 101 }, newSalt)]) {
			expect(isHashList(bad)).toBe(false);
		}
	});
});
