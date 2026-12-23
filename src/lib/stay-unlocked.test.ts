import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import {
	DEFAULT_STAY_UNLOCKED_MS,
	getStayUnlockedMs,
	isRememberedKeyUsable,
	setStayUnlockedMs,
	unlockExpiresAt,
	type RememberedKey
} from './stay-unlocked';

const HOUR = 60 * 60 * 1000;

describe('stay-unlocked setting', () => {
	const values = new Map<string, string>();
	beforeEach(() => {
		values.clear();
		vi.stubGlobal('localStorage', {
			getItem: (key: string) => values.get(key) ?? null,
			setItem: (key: string, value: string) => values.set(key, value)
		});
	});
	afterEach(() => vi.unstubAllGlobals());

	it('defaults to 12 hours, also for values that are not offered', () => {
		expect(getStayUnlockedMs()).toBe(12 * HOUR);
		setStayUnlockedMs(365 * 24 * HOUR);
		expect(getStayUnlockedMs()).toBe(DEFAULT_STAY_UNLOCKED_MS);
	});

	it('keeps a chosen value, including asking every time', () => {
		setStayUnlockedMs(HOUR);
		expect(getStayUnlockedMs()).toBe(HOUR);
		setStayUnlockedMs(0);
		expect(getStayUnlockedMs()).toBe(0);
		expect(unlockExpiresAt(1000, 0)).toBeNull();
	});
});

describe('isRememberedKeyUsable', () => {
	const owner = { userId: 'user-1', publicKeyJwk: { x: 'x', y: 'y' } };
	const record: RememberedKey = {
		userId: 'user-1',
		publicKey: 'x.y',
		privateKey: {} as CryptoKey,
		unlockedAt: 1000
	};

	it('is usable until the time runs out', () => {
		expect(isRememberedKeyUsable(record, owner, HOUR, 1000 + HOUR - 1)).toBe(true);
		expect(isRememberedKeyUsable(record, owner, HOUR, 1000 + HOUR)).toBe(false);
		expect(isRememberedKeyUsable(record, owner, 0, 1000)).toBe(false);
	});

	it('rejects another account, a replaced key and a clock moved backwards', () => {
		expect(isRememberedKeyUsable(record, { ...owner, userId: 'user-2' }, HOUR, 1001)).toBe(false);
		expect(
			isRememberedKeyUsable(record, { ...owner, publicKeyJwk: { x: 'new', y: 'y' } }, HOUR, 1001)
		).toBe(false);
		expect(isRememberedKeyUsable(record, owner, HOUR, 999)).toBe(false);
	});
});
