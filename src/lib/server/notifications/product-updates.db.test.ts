import { execFileSync } from 'node:child_process';
import { beforeEach, describe, expect, it, vi } from 'vitest';

const env = vi.hoisted(() => ({
	DATABASE_URL: process.env.TEST_DB_URL,
	SESSION_SECRET: 'test-secret'
}));
vi.mock('$env/dynamic/private', () => ({ env }));

import { getDb } from '../db-connection';
import { createTestUser, TEST_DB_URL } from '../test-db';
import { getNotificationPreferences, setProductUpdates, turnOffEmails } from './db';
import { readUnsubscribeToken } from './unsubscribe';

const recipients = (...args: string[]): { email: string; unsubscribeUrl: string }[] =>
	execFileSync('node', ['scripts/product-update-recipients.mjs', ...args], {
		encoding: 'utf8',
		env: { PATH: process.env.PATH, DATABASE_URL: TEST_DB_URL, SESSION_SECRET: env.SESSION_SECRET }
	})
		.split('\n')
		.filter(Boolean)
		.map((line) => JSON.parse(line));

describe.skipIf(!TEST_DB_URL)('product updates', () => {
	beforeEach(async () => {
		await getDb()`DELETE FROM users`;
	});

	it('lists only people who said yes, with a link the app accepts', async () => {
		const yes = await createTestUser('yes@example.test');
		await setProductUpdates(yes, true);
		await setProductUpdates(await createTestUser('no@example.test'), false);
		await createTestUser('never-asked@example.test');
		await setProductUpdates(await createTestUser('owner@example.test'), true);

		const list = recipients('--exclude', 'Owner@example.test');
		expect(list.map((person) => person.email)).toEqual(['yes@example.test']);
		const url = new URL(list[0].unsubscribeUrl);
		expect(url.origin + url.pathname).toBe('https://arelay.app/unsubscribe');
		expect(readUnsubscribeToken(url.searchParams.get('token'))).toEqual({
			userId: yes,
			kind: 'updates'
		});
	});

	it('stops only the news, and stays stopped', async () => {
		const id = await createTestUser();
		await setProductUpdates(id, true);
		await turnOffEmails(id, 'updates');
		expect(await getNotificationPreferences(id)).toMatchObject({
			approvalEmails: true,
			productUpdates: false
		});
		expect(recipients()).toEqual([]);
	});
});
