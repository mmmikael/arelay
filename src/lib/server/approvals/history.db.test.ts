import { randomUUID } from 'node:crypto';
import { describe, expect, it, vi } from 'vitest';

vi.mock('$app/environment', () => ({ building: false, dev: false }));
vi.mock('$env/dynamic/private', () => ({
	env: { DATABASE_URL: process.env.TEST_DB_URL, SESSION_SECRET: 'test-secret' }
}));

import { createEncryptedSession } from '../db';
import { getDb } from '../db-connection';
import { createTestUser, envelope, TEST_DB_URL } from '../test-db';
import { listHistory } from './history';

describe.skipIf(!TEST_DB_URL)('listHistory', () => {
	const db = getDb;

	async function addAnswer(userId: string, at: string) {
		const id = randomUUID();
		await createEncryptedSession({ id, ownerUserId: userId, encryptedTitle: envelope() });
		await db()`
			INSERT INTO session_replies (session_id, encrypted_reply, encrypted_copy, created_at)
			VALUES (${id}, ${db().json(envelope())}, ${db().json(envelope('Y29weQ=='))}, ${at}::text::timestamptz)
		`;
		return id;
	}

	async function addSpend(userId: string, status: string, at: string | null) {
		const id = randomUUID();
		await createEncryptedSession({ id, ownerUserId: userId, encryptedTitle: envelope() });
		const e = () => db().json(envelope());
		await db()`
			INSERT INTO spend_requests
				(id, session_id, owner_user_id, status, reviewed_at, encrypted_payee, encrypted_amount,
				 encrypted_currency, encrypted_description, encrypted_receipt)
			VALUES (${randomUUID()}, ${id}, ${userId}, ${status}, ${at}::timestamptz,
				${e()}, ${e()}, ${e()}, ${e()}, ${e()})
		`;
		return id;
	}

	async function addSignature(userId: string, sessionId: string, at: string) {
		const id = randomUUID();
		await db()`
			INSERT INTO approvals (id, user_id, nonce, hashes, signed_at, credential_id, public_key)
			VALUES (${id}, ${userId}, 'n', ${['h']}, ${at}::timestamptz, 'c', ${Buffer.from('k')})
		`;
		await db()`
			INSERT INTO approval_uses (approval_id, hash, session_id, encrypted_details, used_at)
			VALUES (${id}, 'h', ${sessionId}, ${db().json(envelope())}, ${at}::timestamptz)
		`;
	}

	it('lists decisions newest first, only for their owner, without pending items', async () => {
		const userId = await createTestUser();
		const answer = await addAnswer(userId, '2026-01-01T00:00:00Z');
		const paid = await addSpend(userId, 'paid', '2026-01-03T00:00:00Z');
		const rejected = await addSpend(userId, 'rejected', '2026-01-02T00:00:00Z');
		await addSpend(userId, 'pending', null);
		await addAnswer(await createTestUser(), '2026-01-04T00:00:00Z');
		const page = await listHistory(userId, null);
		expect(page?.rows.map((row) => [row.session_id, row.decision])).toEqual([
			[paid, 'paid'],
			[rejected, 'rejected'],
			[answer, 'answered']
		]);
		expect(page?.next).toBeNull();
	});

	it('pages without gaps, also within one millisecond', async () => {
		const userId = await createTestUser();
		const ids = await Promise.all(
			// Microseconds apart, and two at the same time.
			[1, 2, 3, 4, 4].map((n) => addAnswer(userId, `2026-01-01T00:00:00.12345${n}Z`))
		);
		const seen: string[] = [];
		let cursor: string | null = null;
		do {
			const page: Awaited<ReturnType<typeof listHistory>> = await listHistory(userId, cursor, 2);
			seen.push(...page!.rows.map((row) => row.session_id));
			cursor = page!.next;
		} while (cursor);
		expect(seen).toHaveLength(5);
		expect(new Set(seen)).toEqual(new Set(ids));
		for (const bad of ['x', '2026-99-99 00:00:00+00_' + ids[0], "'; DROP"]) {
			expect(await listHistory(userId, bad)).toBeNull();
		}
	});

	it('attaches a signature only to the decision it was made for', async () => {
		const userId = await createTestUser();
		const signed = await addSpend(userId, 'paid', '2026-01-03T00:00:00Z');
		await addSignature(userId, signed, '2026-01-03T00:00:00Z');
		const later = await addSpend(userId, 'paid', '2026-01-02T00:00:00Z');
		await addSignature(userId, later, '2026-01-01T00:00:00Z');
		const rejected = await addSpend(userId, 'rejected', '2026-01-01T00:00:00Z');
		await addSignature(userId, rejected, '2026-01-01T00:00:00Z');
		const rows = (await listHistory(userId, null))!.rows;
		expect(rows.map((row) => row.signature?.credential_id ?? null)).toEqual(['c', null, null]);
		expect(rows[0].signature?.public_key).toBe(Buffer.from('k').toString('base64'));
		expect(rows.map((row) => row.encrypted_result !== null)).toEqual([false, true, true]);
	});
});
