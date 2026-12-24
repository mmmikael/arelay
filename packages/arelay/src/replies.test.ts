import { decryptString, encryptString, type EncryptedEnvelope } from '@arelay/core';
import { mkdtempSync, readdirSync, rmSync, statSync, utimesSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { ArelayClient } from './client.js';
import { describeResponse, withdrawAll } from './mcp.js';
import { createReplyKeyPair, FileReplyKeyStore, type ReplyKeyStore } from './replies.js';

type Body = Record<string, unknown>;

/** A relay with one human who can open what agents send. */
async function fakeRelay() {
	const pair = await crypto.subtle.generateKey({ name: 'ECDH', namedCurve: 'P-256' }, true, [
		'deriveKey'
	]);
	const publicKeyJwk = await crypto.subtle.exportKey('jwk', pair.publicKey);
	const requests: Array<{ path: string; body: Body }> = [];
	const responses: Record<string, Body> = {};
	let createStatus = 201;
	const fetchImpl = (async (input: string | URL | Request, init?: RequestInit) => {
		const path = new URL(String(input)).pathname;
		const answer = (body: unknown, status = 200) => new Response(JSON.stringify(body), { status });
		if (path === '/api/agent/e2ee/config') return answer({ configured: true, publicKeyJwk });
		const match = path.match(/^\/api\/agent\/sessions\/([^/]+)\/response$/);
		if (match) {
			const response = responses[match[1]!];
			return response ? answer(response) : answer({ error: 'Session not found' }, 404);
		}
		requests.push({ path, body: JSON.parse(String(init?.body)) as Body });
		const id = `s${createStatus === 200 ? 1 : requests.length}`;
		return answer({ session: { id }, draft: { id: 'd', status: 'pending' } }, createStatus);
	}) as typeof fetch;
	return {
		fetch: fetchImpl,
		requests,
		responses,
		setCreateStatus: (status: number) => (createStatus = status),
		read: (envelope: unknown) => decryptString(envelope as EncryptedEnvelope, pair.privateKey),
		/** Reply to a request the way the portal does. */
		async reply(index: number, reply: Body, status = 'answered') {
			const agentKey = JSON.parse(
				await decryptString(
					requests[index]!.body.encrypted_reply_key as EncryptedEnvelope,
					pair.privateKey
				)
			);
			return {
				type: 'question',
				status,
				final: true,
				error: null,
				encrypted_reply: await encryptString(JSON.stringify({ v: 1, ...reply }), agentKey)
			};
		}
	};
}

describe('replies', () => {
	let dir: string;
	beforeEach(() => {
		dir = mkdtempSync(join(tmpdir(), 'arelay-replies-'));
	});
	afterEach(() => rmSync(dir, { recursive: true, force: true }));

	const store = () => new FileReplyKeyStore({ ARELAY_STATE_DIR: dir });
	const clientFor = (relay: { fetch: typeof fetch }, replyKeys: ReplyKeyStore = store()) =>
		new ArelayClient({
			token: 'ar_t',
			baseUrl: 'https://relay.example',
			fetch: relay.fetch,
			replyKeys
		});

	it('asks a question and reads the answer from another process', async () => {
		const relay = await fakeRelay();
		const { sessionId } = await clientFor(relay).askQuestion({
			question: 'Deploy?',
			context: 'Tests pass.',
			options: ['Yes', 'No']
		});
		const { body, path } = relay.requests[0]!;
		expect(path).toBe('/api/agent/questions');
		expect(await relay.read(body.encrypted_title)).toBe('Deploy?');
		expect(JSON.parse(await relay.read(body.encrypted_question)).options).toEqual(['Yes', 'No']);
		expect(JSON.stringify(body)).not.toContain('Deploy?');
		// The private half stays here.
		expect(JSON.parse(await relay.read(body.encrypted_reply_key)).d).toBeUndefined();

		relay.responses[sessionId] = await relay.reply(0, { choice: 'Yes', text: 'After lunch' });
		expect(await clientFor(relay).getResponse(sessionId)).toMatchObject({
			status: 'answered',
			final: true,
			reply: { choice: 'Yes', text: 'After lunch' }
		});
	});

	it('does not accept a reply that belongs to another request', async () => {
		const relay = await fakeRelay();
		const client = clientFor(relay);
		const first = await client.askQuestion({ question: 'One?' });
		const second = await client.askQuestion({ question: 'Two?' });
		relay.responses[second.sessionId] = await relay.reply(0, { text: 'yes' });
		relay.responses[first.sessionId] = await relay.reply(0, { text: 'yes' });
		const swapped = await client.getResponse(second.sessionId);
		expect(swapped).toMatchObject({ reply: null, replyUnreadable: true });
		expect(describeResponse(swapped)).toContain('cannot be read here');
		expect((await client.getResponse(first.sessionId)).reply).toEqual({ text: 'yes' });
	});

	it('says so when the key is gone', async () => {
		const relay = await fakeRelay();
		const { sessionId } = await clientFor(relay).askQuestion({ question: 'One?' });
		relay.responses[sessionId] = await relay.reply(0, { text: 'yes' });
		rmSync(dir, { recursive: true });
		expect(await clientFor(relay).getResponse(sessionId)).toMatchObject({ replyUnreadable: true });
	});

	it('keeps the first key when an idempotent request returns the earlier draft', async () => {
		const relay = await fakeRelay();
		const client = clientFor(relay);
		const draft = {
			to: 'a@example.com',
			fromEmail: 'b@example.com',
			subject: 's',
			html: 'h',
			idempotencyKey: 'k'
		};
		const { sessionId } = await client.createEmailDraft(draft);
		relay.setCreateStatus(200);
		await client.createEmailDraft({ ...draft, replaces: 'old' });
		expect(relay.requests[1]!.body.replaces_session_id).toBe('old');
		relay.responses[sessionId] = await relay.reply(0, { text: 'Shorter' }, 'rejected');
		const response = await client.getResponse(sessionId);
		expect(response.reply).toEqual({ text: 'Shorter' });
		expect(describeResponse(response)).toContain('replaces');
	});

	it('waits for an answer, and returns the pending state when time is up', async () => {
		const relay = await fakeRelay();
		const client = clientFor(relay);
		const { sessionId } = await client.askQuestion({ question: 'One?' });
		const pending = {
			type: 'question',
			status: 'pending',
			final: false,
			error: null,
			encrypted_reply: null
		};
		relay.responses[sessionId] = pending;
		const wait = { timeoutMs: 40, intervalMs: 10 };
		expect((await client.waitForResponse(sessionId, wait)).status).toBe('pending');
		const answer = await relay.reply(0, { text: 'ok' });
		setTimeout(() => (relay.responses[sessionId] = answer), 30);
		const response = await client.waitForResponse(sessionId, { timeoutMs: 2000, intervalMs: 10 });
		expect(response.reply).toEqual({ text: 'ok' });
	});

	it('adds a reply key to a delivery only on request', async () => {
		const relay = await fakeRelay();
		await clientFor(relay).createSession({ title: 't' });
		await clientFor(relay).createSession({ title: 't', allowReply: true });
		expect(relay.requests.map(({ body }) => 'encrypted_reply_key' in body)).toEqual([false, true]);
	});

	it('sends a keyed hash of a thread name, never the name', async () => {
		const relay = await fakeRelay();
		await clientFor(relay).createSession({ title: 't', thread: 'nightly-audit' });
		await clientFor(relay).createSession({ title: 't', thread: 'nightly-audit', problem: true });
		await clientFor(relay).createSession({ title: 't', thread: 'other' });
		const [first, second, other] = relay.requests.map(({ body }) => body.thread_key);
		expect(first).toMatch(/^[\w-]{43}$/);
		expect(second).toBe(first);
		expect(other).not.toBe(first);
		expect(relay.requests[1]!.body.attention).toBe('problem');
		expect(JSON.stringify(relay.requests)).not.toContain('nightly');
	});

	it('withdraws several requests, and one failure does not stop the rest', async () => {
		const withdrawn: string[] = [];
		const client = {
			withdraw: async (id: string) => {
				if (id === 'decided') throw new Error('Too late');
				withdrawn.push(id);
			}
		} as unknown as ArelayClient;
		expect(await withdrawAll(client, ['a', 'decided', 'b', 'a'])).toEqual([
			{ session_id: 'a', withdrawn: true },
			{ session_id: 'decided', withdrawn: false, error: 'Too late' },
			{ session_id: 'b', withdrawn: true }
		]);
		expect(withdrawn).toEqual(['a', 'b']);
	});

	it('never reads silence as approval', () => {
		const base = { sessionId: 's', type: 'question' as const, reply: null, error: null };
		expect(describeResponse({ ...base, status: 'expired', final: true })).toContain(
			'Do not treat this as approval'
		);
		expect(describeResponse({ ...base, status: 'pending', final: false })).toContain('No response');
	});

	it('writes owner-only files, deletes old ones and refuses path tricks', async () => {
		const { privateJwk } = await createReplyKeyPair();
		const keys = store();
		expect(await keys.save('old', privateJwk)).toBe(true);
		const monthAgo = Date.now() / 1000 - 31 * 24 * 60 * 60;
		utimesSync(join(keys.dir, 'old.json'), monthAgo, monthAgo);
		await keys.save('new', privateJwk);
		expect(readdirSync(keys.dir)).toEqual(['new.json']);
		expect(statSync(join(keys.dir, 'new.json')).mode & 0o777).toBe(0o600);
		expect(statSync(keys.dir).mode & 0o777).toBe(0o700);
		await expect(keys.save('../x', privateJwk)).rejects.toThrow();
	});

	it('still works in this process when the disk is read-only', async () => {
		const file = join(dir, 'file');
		writeFileSync(file, '');
		const keys = new FileReplyKeyStore({ ARELAY_STATE_DIR: file });
		const { privateJwk } = await createReplyKeyPair();
		expect(await keys.save('s1', privateJwk)).toBe(false);
		expect(await keys.load('s1')).toEqual(privateJwk);
	});
});
