import { randomUUID } from 'node:crypto';
import { beforeEach, describe, expect, it, vi } from 'vitest';

vi.mock('$app/environment', () => ({ building: false, dev: false }));
vi.mock('$env/dynamic/private', () => ({
	env: { DATABASE_URL: process.env.TEST_DB_URL, SESSION_SECRET: 'test-secret' }
}));

import { POST } from '../../routes/api/agent/sessions/[id]/withdraw/+server';
import {
	createEmailDraft,
	getEmailDraftBySessionId,
	transitionEmailDraftStatus
} from '$plugins/email-review-relay/db';
import { createEncryptedSession, getDb, getInboxSessionStats, getSession } from './db';
import { createQuestion, getAgentResponse, saveReply } from './session-replies';
import { createTestUser, envelope, TEST_DB_URL } from './test-db';

describe.skipIf(!TEST_DB_URL)('withdrawing a request', () => {
	let owner: string;
	let agent: string;

	const newAgent = async () => {
		const id = randomUUID();
		await getDb()`
			INSERT INTO agent_api_tokens (id, user_id, name, token_hash)
			VALUES (${id}, ${owner}, 'Agent', ${id})
		`;
		return id;
	};
	beforeEach(async () => {
		owner = await createTestUser();
		agent = await newAgent();
	});

	const options = () => ({
		encryptedReplyKey: envelope(),
		replacesSessionId: null,
		attention: 'info' as const,
		threadKey: null,
		agentTokenId: agent
	});
	const ask = async () =>
		(
			await createQuestion({
				id: randomUUID(),
				ownerUserId: owner,
				encryptedTitle: envelope(),
				encryptedSummary: null,
				encryptedQuestion: envelope(),
				expiresAt: null,
				options: options()
			})
		).id;
	const draft = async () => {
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
				options: options()
			}
		});
		return sessionId;
	};
	const withdraw = async (id: string, body?: unknown, by = { user: owner, token: agent }) => {
		const res = await POST({
			params: { id },
			locals: { agentUser: { id: by.user }, agentTokenId: by.token, requestId: 'r' },
			request: new Request('http://relay.test', {
				method: 'POST',
				body: body === undefined ? undefined : JSON.stringify(body)
			})
		} as never);
		return { status: res.status, error: (await res.json()).error };
	};
	const reply = { encryptedReply: envelope(), encryptedCopy: envelope() };
	const decide = async (sessionId: string, nextStatus: 'approved' | 'rejected') => {
		const { id } = (await getEmailDraftBySessionId(sessionId, owner))!;
		return transitionEmailDraftStatus({
			draftId: id,
			ownerUserId: owner,
			expectedStatus: 'pending',
			nextStatus,
			reviewedAt: new Date()
		});
	};

	it('closes a waiting email and question, and keeps the reason', async () => {
		const ids = [await draft(), await ask()];
		expect((await getInboxSessionStats(owner)).waitingCount).toBe(2);
		for (const id of ids) {
			expect((await withdraw(id, { encrypted_reason: envelope('d2h5') })).status).toBe(200);
			expect(await getAgentResponse(id, owner)).toMatchObject({ status: 'withdrawn', final: true });
			expect(await getSession(id, owner)).toMatchObject({
				withdrawn_at: expect.any(Date),
				encrypted_withdraw_reason: { ciphertext: 'd2h5' }
			});
			expect((await withdraw(id)).status).toBe(200);
		}
		expect((await getInboxSessionStats(owner)).waitingCount).toBe(0);
		expect(await decide(ids[0], 'approved')).toBeNull();
		expect(await saveReply(getDb(), ids[1], owner, reply)).toBe(false);
	});

	it('is too late once the user decided', async () => {
		const [email, question] = [await draft(), await ask()];
		await decide(email, 'rejected');
		await saveReply(getDb(), question, owner, reply);
		expect(await withdraw(email)).toMatchObject({
			status: 409,
			error: expect.stringContaining('rejected')
		});
		expect(await withdraw(question)).toMatchObject({
			status: 409,
			error: expect.stringContaining('answered')
		});
		expect((await getSession(question, owner))!.withdrawn_at).toBeNull();
	});

	it('is only for the agent that asked, and only for requests', async () => {
		const id = await draft();
		expect((await withdraw(id, undefined, { user: owner, token: await newAgent() })).status).toBe(
			404
		);
		const stranger = await createTestUser();
		expect((await withdraw(id, undefined, { user: stranger, token: agent })).status).toBe(404);
		const delivery = await createEncryptedSession({
			id: randomUUID(),
			ownerUserId: owner,
			encryptedTitle: envelope(),
			options: options()
		});
		expect((await withdraw(delivery.id)).status).toBe(409);
		expect((await withdraw(id, { encrypted_reason: 'plain text' })).status).toBe(400);
		expect((await getAgentResponse(id, owner))!.status).toBe('pending');
	});

	it('lets exactly one side win when both act at once', async () => {
		for (let round = 0; round < 15; round++) {
			const [email, question] = [await draft(), await ask()];
			const [taken, approved] = await Promise.all([withdraw(email), decide(email, 'approved')]);
			expect((taken.status === 200) !== (approved !== null)).toBe(true);
			const [recalled, answered] = await Promise.all([
				withdraw(question),
				saveReply(getDb(), question, owner, reply)
			]);
			expect((recalled.status === 200) !== answered).toBe(true);
		}
	});
});
