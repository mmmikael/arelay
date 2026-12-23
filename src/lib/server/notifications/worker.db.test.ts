import { randomUUID } from 'node:crypto';
import { beforeEach, describe, expect, it, vi } from 'vitest';

vi.mock('$app/environment', () => ({ building: false, dev: false }));
vi.mock('$env/dynamic/private', () => ({
	env: {
		DATABASE_URL: process.env.TEST_DB_URL,
		SESSION_SECRET: 'test-secret',
		NOTIFICATIONS_ENABLED: 'true'
	}
}));
const send = vi.hoisted(() => vi.fn());
vi.mock('$lib/server/mailer', () => ({ sendSystemEmail: send }));

import { env } from '$env/dynamic/private';
import { createEmailDraft } from '$plugins/email-review-relay/db';
import { getDb } from '../db-connection';
import { createTestUser, envelope, TEST_DB_URL } from '../test-db';
import { getNotificationPreferences, saveNotificationPreferences, turnOffEmails } from './db';
import { runNotificationTick } from './worker';

const ORIGIN = 'https://relay.test';

describe.skipIf(!TEST_DB_URL)('notification worker', () => {
	let userId: string;
	let email: string;

	async function submitDraft(): Promise<string> {
		const sessionId = randomUUID();
		await createEmailDraft({
			sessionId,
			draftId: randomUUID(),
			ownerUserId: userId,
			payload: {
				encrypted_to: envelope('UkVDSVBJRU5U'),
				encrypted_from_email: envelope(),
				encrypted_subject: envelope('U1VCSkVDVA'),
				encrypted_html: envelope()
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
		env.NOTIFICATIONS_ALLOWLIST = '';
		env.NOTIFICATIONS_ENABLED = 'true';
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
			{ approvalEmails: false, dailyEmail: true, dailyHour: 0, timeZone: 'UTC' },
			null
		);
		await runNotificationTick(ORIGIN);
		expect(mine()).toHaveLength(0);

		await getDb()`UPDATE notification_preferences SET last_daily_at = NOW() - INTERVAL '1 day'`;
		await submitDraft();
		await Promise.all([runNotificationTick(ORIGIN), runNotificationTick(ORIGIN)]);
		expect(mine().map((mail) => mail.content.subject)).toEqual([
			'Agent Relay today: 1 new, 1 waiting'
		]);
	});

	it('turning one kind off leaves the other alone', async () => {
		await saveNotificationPreferences(
			userId,
			{ approvalEmails: true, dailyEmail: true, dailyHour: 9, timeZone: 'Asia/Hong_Kong' },
			null
		);
		await turnOffEmails(userId, 'daily');
		expect(await getNotificationPreferences(userId)).toEqual({
			approvalEmails: true,
			dailyEmail: false,
			dailyHour: 9,
			timeZone: 'Asia/Hong_Kong'
		});
		await turnOffEmails(randomUUID(), 'daily');
	});
});
