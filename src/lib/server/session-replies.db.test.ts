import { randomUUID } from 'node:crypto';
import { beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';

vi.mock('$app/environment', () => ({ building: false, dev: false }));
vi.mock('$env/dynamic/private', () => ({
	env: { DATABASE_URL: process.env.TEST_DB_URL, SESSION_SECRET: 'test-secret' }
}));

import { POST as rejectEmail } from '../../routes/api/sessions/[id]/email/reject/+server';
import { POST as postReply } from '../../routes/api/sessions/[id]/reply/+server';
import { env } from '$env/dynamic/private';
import { decryptReply, encryptReply } from '$lib/session-reply';
import { decryptString, encryptString } from '$lib/e2ee';
import { createEmailDraft } from '$plugins/email-review-relay/db';
import {
	createEncryptedSession,
	getAccountStorageUsedBytes,
	getDb,
	getInboxSessionStats,
	getSession,
	type JsonObject
} from './db';
import {
	createQuestion,
	getAgentResponse,
	getReplacementId,
	getReplyCopy,
	parseExpiry
} from './session-replies';
import { createTestUser, envelope, TEST_DB_URL } from './test-db';

const newKeys = async () => {
	const pair = await crypto.subtle.generateKey({ name: 'ECDH', namedCurve: 'P-256' }, true, [
		'deriveKey'
	]);
	return {
		privateKey: pair.privateKey,
		publicJwk: await crypto.subtle.exportKey('jwk', pair.publicKey)
	};
};
type Keys = Awaited<ReturnType<typeof newKeys>>;
const json = (value: unknown) => value as JsonObject;

describe.skipIf(!TEST_DB_URL)('replies to agents', () => {
	let owner: string;
	let user: Keys;
	let agent: Keys;

	beforeAll(async () => {
		env.EMAIL_REVIEW_RELAY_ENABLED = 'true';
		env.SPEND_REVIEW_RELAY_ENABLED = 'true';
		user = await newKeys();
	});
	beforeEach(async () => {
		owner = await createTestUser();
		agent = await newKeys();
	});

	const replyKey = async () =>
		json(await encryptString(JSON.stringify(agent.publicJwk), user.publicJwk));
	const options = async (replacesSessionId: string | null = null) => ({
		encryptedReplyKey: await replyKey(),
		replacesSessionId,
		attention: 'info' as const,
		threadKey: null,
		agentTokenId: null
	});
	const ask = async (expiresAt: Date | null = null) =>
		(
			await createQuestion({
				id: randomUUID(),
				ownerUserId: owner,
				encryptedTitle: envelope(),
				encryptedSummary: null,
				encryptedQuestion: envelope(),
				expiresAt,
				options: await options()
			})
		).id;
	const draft = async (withKey = true, replaces: string | null = null) => {
		const sessionId = randomUUID();
		await createEmailDraft({
			sessionId,
			draftId: randomUUID(),
			ownerUserId: owner,
			payload: {
				encrypted_to: envelope(),
				encrypted_from_email: envelope(),
				encrypted_subject: envelope(),
				encrypted_html: envelope(),
				options: { ...(await options(replaces)), ...(withKey ? {} : { encryptedReplyKey: null }) }
			}
		});
		return sessionId;
	};
	const call = async (
		handler: typeof postReply | typeof rejectEmail,
		id: string,
		body?: unknown,
		userId = owner
	) => {
		const res = await (handler as typeof postReply)({
			params: { id },
			locals: { user: { id: userId }, requestId: 'r' },
			request: new Request('http://relay.test', {
				method: 'POST',
				body: body === undefined ? undefined : JSON.stringify(body)
			})
		} as never);
		return res.status;
	};
	const encrypted = async (id: string, text: string) =>
		encryptReply({
			reply: { text },
			encryptedReplyKey: (await getSession(id, owner))!.encrypted_reply_key!,
			privateKey: user.privateKey,
			publicKeyJwk: user.publicJwk
		});

	it('carries an answer that only the asking agent and the user can read', async () => {
		const id = await ask();
		expect(await getAgentResponse(id, owner)).toMatchObject({
			type: 'question',
			status: 'pending',
			final: false,
			encrypted_reply: null
		});
		expect((await getInboxSessionStats(owner)).waitingCount).toBe(1);

		expect(await call(postReply, id, await encrypted(id, 'Go ahead'))).toBe(201);
		const response = (await getAgentResponse(id, owner))!;
		expect(response).toMatchObject({ status: 'answered', final: true });
		const reply = response.encrypted_reply as never;
		expect(JSON.parse(await decryptString(reply, agent.privateKey)).text).toBe('Go ahead');
		await expect(decryptString(reply, (await newKeys()).privateKey)).rejects.toThrow();
		const copy = await getReplyCopy(id, owner);
		expect(await decryptReply(copy!.encrypted_copy, user.privateKey)).toEqual({
			text: 'Go ahead',
			choice: undefined
		});
		expect((await getInboxSessionStats(owner)).waitingCount).toBe(0);
	});

	it('accepts one reply, also when two arrive at once', async () => {
		const id = await ask();
		const body = await encrypted(id, 'x');
		const results = await Promise.all([call(postReply, id, body), call(postReply, id, body)]);
		expect(results.sort()).toEqual([201, 409]);
	});

	it('refuses an expired question, a stranger, a bad body and an agent without a key', async () => {
		const id = await ask(new Date(Date.now() + 60_000));
		const body = await encrypted(id, 'x');
		expect(await call(postReply, id, body, await createTestUser())).toBe(404);
		expect(await call(postReply, id, {})).toBe(400);
		expect(await call(postReply, id, { encrypted_reply: 'plain', encrypted_copy: 'x' })).toBe(400);
		await getDb()`UPDATE inbox_sessions SET expires_at = NOW() - INTERVAL '1 second' WHERE id = ${id}`;
		expect(await call(postReply, id, body)).toBe(409);
		expect(await getAgentResponse(id, owner)).toMatchObject({ status: 'expired', final: true });

		const old = await createEncryptedSession({
			id: randomUUID(),
			ownerUserId: owner,
			encryptedTitle: envelope()
		});
		expect(await call(postReply, old.id, body)).toBe(409);
		expect(await getAgentResponse(old.id, await createTestUser())).toBeNull();
	});

	it('sends a rejection and its note together', async () => {
		const id = await draft();
		expect(await call(postReply, id, await encrypted(id, 'x'))).toBe(409);
		expect(await call(rejectEmail, id, await encrypted(id, 'Wrong price'))).toBe(200);
		const response = (await getAgentResponse(id, owner))!;
		expect(response).toMatchObject({ type: 'email_draft', status: 'rejected', final: true });
		expect(
			JSON.parse(await decryptString(response.encrypted_reply as never, agent.privateKey)).text
		).toBe('Wrong price');
	});

	it('still rejects without a note, and for agents that cannot receive one', async () => {
		const plain = await draft();
		expect(await call(rejectEmail, plain)).toBe(200);
		expect(await getAgentResponse(plain, owner)).toMatchObject({
			status: 'rejected',
			encrypted_reply: null
		});
		const old = await draft(false);
		const body = { encrypted_reply: envelope(), encrypted_copy: envelope() };
		expect(await call(rejectEmail, old, body)).toBe(200);
		expect((await getAgentResponse(old, owner))!.encrypted_reply).toBeNull();
	});

	it('links a corrected version only to a session of the same account', async () => {
		const first = await draft();
		const second = await draft(true, first);
		expect(await getReplacementId(first, owner)).toBe(second);
		owner = await createTestUser();
		const foreign = await draft(true, first);
		expect((await getSession(foreign, owner))!.replaces_session_id).toBeNull();
	});

	it('counts replies towards storage', async () => {
		const id = await ask();
		const before = await getAccountStorageUsedBytes(owner);
		await call(postReply, id, await encrypted(id, 'x'.repeat(3000)));
		expect(await getAccountStorageUsedBytes(owner)).toBeGreaterThan(before + 3000);
	});

	it('limits the expiry', () => {
		const now = Date.parse('2026-12-23T00:00:00Z');
		expect(parseExpiry(undefined, now)).toEqual({ ok: true, value: null });
		expect(parseExpiry('2026-12-23T01:00:00Z', now).ok).toBe(true);
		expect(parseExpiry('2026-12-23T00:00:01Z', now).ok).toBe(false);
		expect(parseExpiry('2027-12-23T00:00:00Z', now).ok).toBe(false);
		expect(parseExpiry('soon', now).ok).toBe(false);
	});
});
