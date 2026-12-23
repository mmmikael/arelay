import { beforeEach, describe, expect, it, vi } from 'vitest';
import { PLAN_LIMITS } from '$lib/billing/plans';
import { getAccountStorageUsedBytes } from '$lib/server/db';
import { encryptedJsonBytes, validateEnvelopeStorage } from './storage-quota';

vi.mock('$lib/server/db', () => ({ getAccountStorageUsedBytes: vi.fn() }));
vi.mock('$lib/server/billing/db', () => ({ getEffectivePlan: async () => 'free' }));

const LIMIT = PLAN_LIMITS.free.maxAccountStorageBytes;

describe('validateEnvelopeStorage', () => {
	beforeEach(() => void vi.mocked(getAccountStorageUsedBytes).mockResolvedValue(LIMIT - 100));

	it('rejects content that would exceed the account quota', async () => {
		expect(await validateEnvelopeStorage('user', 100)).toEqual({ ok: true });
		expect(await validateEnvelopeStorage('user', 101)).toMatchObject({ ok: false, status: 413 });
	});

	it('only counts growth when replacing content', async () => {
		expect(await validateEnvelopeStorage('user', 5000, 5000)).toEqual({ ok: true });
		expect(await validateEnvelopeStorage('user', 5000, 4000)).toMatchObject({ ok: false });
	});
});

it('measures only envelopes that are present', () => {
	expect(encryptedJsonBytes({ a: 1 }, null, undefined)).toBe(7);
});
