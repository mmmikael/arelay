import { randomUUID } from 'node:crypto';
import { beforeEach, describe, expect, it, vi } from 'vitest';

vi.mock('$app/environment', () => ({ building: false, dev: false }));
vi.mock('$env/dynamic/private', () => ({
	env: {
		DATABASE_URL: process.env.TEST_DB_URL,
		SESSION_SECRET: 'test-secret',
		NOTIFICATIONS_ENABLED: 'true',
		ORIGIN: 'https://relay.test',
		VAPID_PUBLIC_KEY: 'public',
		VAPID_PRIVATE_KEY: 'private'
	}
}));
const send = vi.hoisted(() => vi.fn());
vi.mock('$lib/server/mailer', () => ({ sendSystemEmail: send }));
const push = vi.hoisted(() => vi.fn());
vi.mock('web-push', async (original) => ({
	...(await original<typeof import('web-push')>()),
	sendNotification: push
}));

import { WebPushError } from 'web-push';
import { env } from '$env/dynamic/private';
import { createEmailDraft } from '$plugins/email-review-relay/db';
import { createEncryptedSession, listSessions } from '../db';
import { getDb } from '../db-connection';
import { createTestUser, envelope, TEST_DB_URL } from '../test-db';
import { getNotificationPreferences, saveNotificationPreferences, turnOffEmails } from './db';
import { savePushSubscription } from './push';
import { runNotificationTick } from './worker';

const ORIGIN = 'https://relay.test';

describe.skipIf(!TEST_DB_URL)('notification worker', () => {
	let userId: string;
	let email: string;

	async function createAgent(muted = false): Promise<string> {
		const id = randomUUID();
		await getDb()`
			INSERT INTO agent_api_tokens (id, user_id, name, token_hash, muted)
			VALUES (${id}, ${userId}, 'Agent', ${id}, ${muted})
		`;
		return id;
	}
	async function deliver(attention: 'info' | 'problem', agent: string): Promise<string> {
		const { id } = await createEncryptedSession({
			id: randomUUID(),
			ownerUserId: userId,
			encryptedTitle: envelope(),
			options: {
				encryptedReplyKey: null,
				replacesSessionId: null,
				attention,
				threadKey: null,
				agentTokenId: agent
			}
		});
		return id;
	}

	async function submitDraft(agent: string | null = null): Promise<string> {
		const sessionId = randomUUID();
		await createEmailDraft({
			sessionId,
			draftId: randomUUID(),
			ownerUserId: userId,
			payload: {
				encrypted_to: envelope('UkVDSVBJRU5U'),
				encrypted_from_email: envelope(),
				encrypted_subject: envelope('U1VCSkVDVA'),
				encrypted_html: envelope(),
				options: {
					encryptedReplyKey: null,
					replacesSessionId: null,
					attention: 'info',
					threadKey: null,
					agentTokenId: agent
				}
			}
		});
		return sessionId;
	}
	const makeDue = () =>
		getDb()`UPDATE notification_outbox SET due_at = NOW() - INTERVAL '1 second' WHERE user_id = ${userId}`;
	const rows = () => getDb()`SELECT * FROM notification_outbox WHERE user_id = ${userId}`;
	const mine = () => send.mock.calls.map(([mail]) => mail).filter((mail) => mail.to === email);

	beforeEach(async () => {
		await getDb()`DELETE FROM users`;
		email = `${randomUUID()}@example.test`;
		userId = await createTestUser(email);
		send.mockReset().mockResolvedValue({ channel: 'console' });
		push.mockReset().mockResolvedValue({});
		env.NOTIFICATIONS_ALLOWLIST = '';
		env.NOTIFICATIONS_ENABLED = 'true';
	});

	it('reports a problem once, until it is opened', async () => {
		const agent = await createAgent();
		await deliver('info', agent);
		expect(await rows()).toHaveLength(0);
		const problem = await deliver('problem', agent);
		expect((await listSessions(userId)).map((row) => row.needs_you)).toEqual([true, false]);
		await getDb()`UPDATE inbox_sessions SET read_at = NOW() WHERE id = ${problem}`;
		await makeDue();
		await runNotificationTick(ORIGIN);
		expect(mine()).toHaveLength(0);
	});

	it('lets one agent interrupt five times a day, and others still get through', async () => {
		const [noisy, other] = [await createAgent(), await createAgent()];
		for (let i = 0; i < 8; i++) await deliver('problem', noisy);
		expect(await rows()).toHaveLength(5);
		await deliver('problem', other);
		await submitDraft(noisy);
		expect(await rows()).toHaveLength(7);
	});

	it('never notifies about a muted agent, but still lists what it needs', async () => {
		const agent = await createAgent(true);
		await deliver('problem', agent);
		await submitDraft(agent);
		expect(await rows()).toHaveLength(0);
		expect((await listSessions(userId)).every((row) => row.needs_you)).toBe(true);
	});

	it('waits two minutes, then sends one email', async () => {
		await submitDraft();
		await runNotificationTick(ORIGIN);
		expect(mine()).toHaveLength(0);
		await makeDue();
		await runNotificationTick(ORIGIN);
		await runNotificationTick(ORIGIN);
		expect(mine()).toHaveLength(1);
	});

	it('counts everything waiting in one email, then holds later items for 15 minutes', async () => {
		await submitDraft();
		await submitDraft();
		await makeDue();
		await runNotificationTick(ORIGIN);
		expect(mine()[0].content.subject).toBe('2 items need you');

		await submitDraft();
		await makeDue();
		await runNotificationTick(ORIGIN);
		expect(mine()).toHaveLength(1);

		await getDb()`UPDATE notification_outbox SET sent_at = sent_at - INTERVAL '16 minutes' WHERE sent_at IS NOT NULL`;
		await runNotificationTick(ORIGIN);
		expect(mine()).toHaveLength(2);
	});

	it.each(['approved', 'rejected', 'sent'])('stays silent once a draft is %s', async (status) => {
		const sessionId = await submitDraft();
		await getDb()`UPDATE email_drafts SET status = ${status} WHERE session_id = ${sessionId}`;
		await makeDue();
		await runNotificationTick(ORIGIN);
		expect(mine()).toHaveLength(0);
		expect((await rows())[0]).toMatchObject({ sent_at: null, closed_at: expect.any(Date) });
	});

	it('does not send twice when several workers run at once', async () => {
		for (let i = 0; i < 5; i += 1) await submitDraft();
		await makeDue();
		send.mockImplementation(() => new Promise((resolve) => setTimeout(resolve, 50)));
		await Promise.all(Array.from({ length: 6 }, () => runNotificationTick(ORIGIN)));
		expect(mine()).toHaveLength(1);
	});

	it('takes over from a worker that stopped', async () => {
		await submitDraft();
		await makeDue();
		await getDb()`UPDATE notification_outbox SET claimed_at = NOW(), attempts = 1`;
		await runNotificationTick(ORIGIN);
		expect(mine()).toHaveLength(0);
		await getDb()`UPDATE notification_outbox SET claimed_at = NOW() - INTERVAL '6 minutes'`;
		await runNotificationTick(ORIGIN);
		expect(mine()).toHaveLength(1);
	});

	it('gives up after three failures', async () => {
		await submitDraft();
		send.mockRejectedValue(new Error('provider down'));
		for (let i = 0; i < 5; i += 1) {
			await makeDue();
			await runNotificationTick(ORIGIN);
		}
		expect(mine()).toHaveLength(3);
		expect((await rows())[0]).toMatchObject({
			attempts: 3,
			last_error: 'provider down',
			sent_at: null,
			closed_at: expect.any(Date)
		});
	});

	it('respects the setting, the allowlist and the main switch', async () => {
		await turnOffEmails(userId, 'approvals');
		await submitDraft();
		await makeDue();
		await runNotificationTick(ORIGIN);

		await getDb()`DELETE FROM notification_preferences`;
		env.NOTIFICATIONS_ALLOWLIST = 'someone@else.test';
		await submitDraft();
		await makeDue();
		await runNotificationTick(ORIGIN);
		expect(mine()).toHaveLength(0);

		env.NOTIFICATIONS_ENABLED = 'false';
		await submitDraft();
		expect(await rows()).toHaveLength(2);
	});

	it('puts nothing about the content in the email', async () => {
		const sessionId = await submitDraft();
		await makeDue();
		await runNotificationTick(ORIGIN);
		const { consoleMessage: _log, ...mail } = mine()[0];
		const text = JSON.stringify(mail);
		for (const secret of ['UkVDSVBJRU5U', 'U1VCSkVDVA', sessionId]) {
			expect(text).not.toContain(secret);
		}
		expect(mail.headers['List-Unsubscribe']).toMatch(
			/^<https:\/\/relay\.test\/unsubscribe\?token=/
		);
	});

	it('sends the daily count once a day, and nothing when there is nothing new', async () => {
		await saveNotificationPreferences(
			userId,
			{
				approvalEmails: false,
				dailyEmail: true,
				productUpdates: false,
				dailyHour: 0,
				timeZone: 'UTC'
			},
			null
		);
		await runNotificationTick(ORIGIN);
		expect(mine()).toHaveLength(0);

		await getDb()`UPDATE notification_preferences SET last_daily_at = NOW() - INTERVAL '1 day'`;
		await submitDraft();
		await Promise.all([runNotificationTick(ORIGIN), runNotificationTick(ORIGIN)]);
		expect(mine().map((mail) => mail.content.subject)).toEqual([
			'Agent Relay today: 1 new, 1 needs you'
		]);
	});

	it('turning one kind off leaves the other alone', async () => {
		await saveNotificationPreferences(
			userId,
			{
				approvalEmails: true,
				dailyEmail: true,
				productUpdates: false,
				dailyHour: 9,
				timeZone: 'Asia/Hong_Kong'
			},
			null
		);
		await turnOffEmails(userId, 'daily');
		expect(await getNotificationPreferences(userId)).toEqual({
			approvalEmails: true,
			dailyEmail: false,
			productUpdates: false,
			dailyHour: 9,
			timeZone: 'Asia/Hong_Kong'
		});
		await turnOffEmails(randomUUID(), 'daily');
	});

	const subscribe = (name: string) =>
		savePushSubscription(userId, {
			endpoint: `https://web.push.apple.com/${name}`,
			p256dh: 'key',
			auth: 'auth'
		});
	const devices = async () =>
		(await getDb()`SELECT endpoint FROM push_subscriptions WHERE user_id = ${userId}`).length;

	it('pushes to every device, also with emails off, and says only how many', async () => {
		await turnOffEmails(userId, 'approvals');
		await subscribe('a');
		await subscribe('b');
		await submitDraft();
		await makeDue();
		await runNotificationTick(ORIGIN);
		expect(mine()).toHaveLength(0);
		expect(push.mock.calls.map(([, payload]) => payload)).toEqual(
			Array(2).fill('{"message":"1 item from your agents needs you."}')
		);
		expect((await rows())[0].sent_at).toBeInstanceOf(Date);
	});

	it('forgets a device that is gone and still sends the email', async () => {
		await subscribe('gone');
		push.mockRejectedValue(new WebPushError('gone', 410, {}, '', ''));
		await submitDraft();
		await makeDue();
		await runNotificationTick(ORIGIN);
		expect(await devices()).toBe(0);
		expect(mine()).toHaveLength(1);
	});

	it('does not push again when only the email is retried', async () => {
		await subscribe('a');
		send.mockRejectedValueOnce(new Error('provider down'));
		await submitDraft();
		await makeDue();
		await runNotificationTick(ORIGIN);
		await makeDue();
		await runNotificationTick(ORIGIN);
		expect(push).toHaveBeenCalledTimes(1);
		expect(mine()).toHaveLength(2);
	});

	it('keeps the ten newest devices, and moves a shared browser to its new account', async () => {
		for (let i = 0; i < 12; i += 1) await subscribe(`d${i}`);
		expect(await devices()).toBe(10);
		const other = await createTestUser();
		await savePushSubscription(other, {
			endpoint: 'https://web.push.apple.com/d11',
			p256dh: 'key',
			auth: 'auth'
		});
		expect(await devices()).toBe(9);
	});
});
