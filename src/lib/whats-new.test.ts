import { afterEach, describe, expect, it, vi } from 'vitest';
import { hasUnseenNews, markNewsSeen } from './whats-new';

afterEach(() => vi.unstubAllGlobals());

describe('news dot', () => {
	it('shows until the page is opened, and again for the next news', () => {
		const items = new Map<string, string>();
		vi.stubGlobal('localStorage', {
			getItem: (key: string) => items.get(key) ?? null,
			setItem: (key: string, value: string) => items.set(key, value)
		});
		expect(hasUnseenNews()).toBe(true);
		markNewsSeen();
		expect(hasUnseenNews()).toBe(false);
		for (const key of items.keys()) items.set(key, 'older');
		expect(hasUnseenNews()).toBe(true);
	});

	it('stays hidden when storage is blocked', () => {
		const blocked = () => {
			throw new Error('blocked');
		};
		vi.stubGlobal('localStorage', { getItem: blocked, setItem: blocked });
		expect(hasUnseenNews()).toBe(false);
		expect(markNewsSeen).not.toThrow();
	});
});
