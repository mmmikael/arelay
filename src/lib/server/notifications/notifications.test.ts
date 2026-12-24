import { describe, expect, it, vi } from 'vitest';

vi.mock('$env/dynamic/private', () => ({ env: { SESSION_SECRET: 'test-secret' } }));

import { createSignedValue } from '../session';
import { isDailyDue, isTimeZone, localTime } from './daily';
import { createUnsubscribeToken, readUnsubscribeToken } from './unsubscribe';

describe('unsubscribe token', () => {
	it('round-trips', () => {
		expect(readUnsubscribeToken(createUnsubscribeToken('u1', 'daily'))).toEqual({
			userId: 'u1',
			kind: 'daily'
		});
	});

	it('rejects tampering, other signed values and nonsense', () => {
		const [, signature] = createUnsubscribeToken('u1', 'daily').split('.');
		const forged = Buffer.from(
			JSON.stringify({ purpose: 'unsubscribe', userId: 'u2', kind: 'daily' })
		).toString('base64url');
		expect(readUnsubscribeToken(`${forged}.${signature}`)).toBeNull();
		expect(readUnsubscribeToken(createSignedValue({ userId: 'u1', kind: 'daily' }))).toBeNull();
		expect(
			readUnsubscribeToken(
				createSignedValue({ purpose: 'unsubscribe', userId: 'u1', kind: 'everything' })
			)
		).toBeNull();
		expect(readUnsubscribeToken('abc')).toBeNull();
		expect(readUnsubscribeToken(null)).toBeNull();
	});
});

describe('daily time', () => {
	const now = new Date('2026-12-23T23:30:00Z');

	it('uses the wall clock of the time zone', () => {
		expect(localTime(now, 'Asia/Hong_Kong')).toEqual({ date: '2026-12-24', hour: 7 });
		expect(localTime(new Date('2026-12-23T00:10:00Z'), 'UTC').hour).toBe(0);
	});

	it('is due once the hour has come and not yet done that day', () => {
		const at = { now, timeZone: 'Asia/Hong_Kong' };
		const yesterday = new Date('2026-12-23T00:00:00Z');
		expect(isDailyDue({ ...at, hour: 8, lastDailyAt: yesterday })).toBe(false);
		expect(isDailyDue({ ...at, hour: 7, lastDailyAt: yesterday })).toBe(true);
		expect(isDailyDue({ ...at, hour: 7, lastDailyAt: new Date('2026-12-23T23:05:00Z') })).toBe(
			false
		);
		expect(isDailyDue({ ...at, hour: 7, lastDailyAt: null })).toBe(true);
	});

	it('knows real time zones', () => {
		expect(isTimeZone('Europe/Stockholm')).toBe(true);
		expect(isTimeZone('Mars/Base')).toBe(false);
		expect(isTimeZone(3)).toBe(false);
	});
});
