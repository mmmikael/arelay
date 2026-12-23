import { describe, expect, it } from 'vitest';
import {
	decryptEntry,
	toCsv,
	toJson,
	type HistoryEntry,
	type HistoryJson
} from './approval-history';
import { approvalChallenge, describeSpend, hashAction, toBase64Url } from './approval-proof';
import { encryptString } from './e2ee';
import type { JsonObject } from './server/db';

const pair = await crypto.subtle.generateKey({ name: 'ECDH', namedCurve: 'P-256' }, true, [
	'deriveBits',
	'deriveKey'
]);
const publicJwk = await crypto.subtle.exportKey('jwk', pair.publicKey);
const seal = async (value: unknown) =>
	(await encryptString(
		typeof value === 'string' ? value : JSON.stringify(value),
		publicJwk
	)) as unknown as JsonObject;

const row = async (change: Partial<HistoryJson> = {}): Promise<HistoryJson> => ({
	session_id: 's1',
	kind: 'spend',
	decision: 'paid',
	decided_at: '2026-12-23T10:00:00.000Z',
	agent_name: 'Claude Code',
	encrypted_title: await seal('Hosting'),
	encrypted_request: {
		payee: await seal('Vercel'),
		amount: await seal('2000'),
		currency: await seal('USD'),
		description: await seal('Hosting')
	},
	encrypted_result: null,
	encrypted_reply: null,
	signature: null,
	...change
});

async function signature(sessionId = 's1', amount_minor = 1500) {
	const action = describeSpend(
		{ sessionId, version: 'r1' },
		{ payee: 'Vercel', amount_minor, currency: 'usd', description: 'Hosting' }
	);
	const hashes = [await hashAction('salt', action)];
	const challenge = toBase64Url(await approvalChallenge('user', 'nonce', hashes));
	return {
		encrypted_details: await seal({ salt: 'salt', action }),
		nonce: 'nonce',
		hashes,
		signed_at: '2026-12-23T10:00:00Z',
		credential_id: 'passkey',
		public_key: 'pk',
		authenticator_data: 'ad',
		client_data_json: toBase64Url(new TextEncoder().encode(JSON.stringify({ challenge }))),
		signature: 'sig'
	};
}
const read = async (change: Partial<HistoryJson> = {}, user = 'user') =>
	decryptEntry(await row(change), pair.privateKey, user);

describe('decryptEntry', () => {
	it('shows the request, what was approved instead, or what was signed', async () => {
		expect(await read()).toMatchObject({ payee: 'Vercel', amountMinor: 2000, currency: 'usd' });
		const receipt = { payee: 'Vercel', amount_minor: 1000, currency: 'usd', description: 'Less' };
		expect(await read({ encrypted_result: await seal(receipt) })).toMatchObject({
			amountMinor: 1000,
			description: 'Less',
			signature: null
		});
		expect(await read({ signature: await signature() })).toMatchObject({
			amountMinor: 1500,
			signature: { matches: true, passkeyId: 'passkey', evidence: { salt: 'salt', nonce: 'nonce' } }
		});
	});

	it('flags a signature of another session, user or action', async () => {
		const good = await signature();
		const matches = async (value: typeof good, user?: string) =>
			(await read({ signature: value }, user)).signature?.matches;
		expect(await matches(good)).toBe(true);
		expect(await matches(await signature('s2'))).toBe(false);
		expect(await matches(good, 'someone')).toBe(false);
		const other = await signature('s1', 9);
		expect(await matches({ ...good, encrypted_details: other.encrypted_details })).toBe(false);
	});

	it('reads emails and answers, and marks what it cannot open', async () => {
		const sent = {
			to: 'a@x.test',
			cc: [],
			bcc: ['b@x.test'],
			from_email: 'me@x.test',
			subject: 'Hi'
		};
		expect(
			await read({ kind: 'email', decision: 'sent', encrypted_result: await seal(sent) })
		).toMatchObject({ to: ['a@x.test'], bcc: ['b@x.test'], from: 'me@x.test', subject: 'Hi' });
		expect(
			await read({
				kind: 'reply',
				decision: 'answered',
				encrypted_request: null,
				encrypted_reply: await seal({ v: 1, choice: 'Yes', text: 'Go' })
			})
		).toMatchObject({ title: 'Hosting', answer: 'Yes\nGo' });
		expect(await read({ encrypted_title: { v: 1 } })).toMatchObject({ incomplete: true });
	});
});

describe('export', () => {
	const entry: HistoryEntry = {
		sessionId: 's1',
		kind: 'reply',
		decision: 'answered',
		date: '2026-12-23T10:00:00.000Z',
		agent: 'A, "B"',
		title: '=HYPERLINK("https://evil.test")',
		answer: 'one\ntwo',
		signature: null
	};

	it('quotes cells and disarms formulas', () => {
		const csv = toCsv([entry]);
		expect(csv.split('\r\n')[0]).toContain('date,type,decision,agent,title,to');
		expect(csv).toContain('"A, ""B"""');
		expect(csv).toContain(`"'=HYPERLINK(""https://evil.test"")"`);
		expect(csv).toContain('"one\ntwo"');
		for (const title of ['+1', '-1', '@x', ' =1', '\t=1']) {
			expect(toCsv([{ ...entry, title }])).toContain(`'${title}`);
		}
	});

	it('keeps everything in JSON', () => {
		expect(JSON.parse(toJson([entry])).entries).toEqual([entry]);
	});
});
