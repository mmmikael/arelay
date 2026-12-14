import { beforeEach, describe, expect, it, vi } from 'vitest';
import { preloadData } from '$app/navigation';
import { decryptEmailDraftFields, type DecryptedEmailDraftFields } from './email-draft-decrypt';
import { getSessionDetailCache, sessionDetailCacheKey } from './session-detail-cache';
import {
	forgetSessionPrefetch,
	loadSessionMetadata,
	prefetchSessionOnIntent,
	resetSessionPrefetch
} from './session-prefetch';

vi.mock('$app/navigation', () => ({ preloadData: vi.fn() }));
vi.mock('./email-draft-decrypt', () => ({ decryptEmailDraftFields: vi.fn() }));
vi.mock('./session-detail-decrypt', () => ({
	decryptEncryptedSessionMeta: async () => ({ title: 'Draft', summary: null })
}));

const key = {} as CryptoKey;
const draft = (subject: string) => ({ subject }) as DecryptedEmailDraftFields;
type Page = Parameters<typeof loadSessionMetadata>[0];
function page(ms = 1): Page {
	return {
		session: { id: 'a', updated_at: new Date(0), encrypted_title: {}, encrypted_summary: null },
		artifacts: [],
		emailDraft: { updated_at: new Date(ms) } as Page['emailDraft']
	};
}

describe('sidebar navigation', () => {
	beforeEach(() => {
		resetSessionPrefetch();
		vi.resetAllMocks();
	});

	it('shares draft decryption between preload, click and revisit', async () => {
		const data = page();
		vi.mocked(preloadData).mockResolvedValue({ type: 'loaded', status: 200, data });
		vi.mocked(decryptEmailDraftFields).mockResolvedValue(draft('shared'));
		const hover = prefetchSessionOnIntent('a', key);
		await Promise.resolve();
		const detail = await loadSessionMetadata(data, key);
		await hover;
		expect(detail?.emailDraft?.subject).toBe('shared');
		await loadSessionMetadata(data, key);
		expect(decryptEmailDraftFields).toHaveBeenCalledTimes(1);
	});

	it('keeps a newer draft when an earlier decrypt finishes late within the same second', async () => {
		let finish!: (value: DecryptedEmailDraftFields) => void;
		vi.mocked(decryptEmailDraftFields)
			.mockReturnValueOnce(
				new Promise((resolve) => {
					finish = resolve;
				})
			)
			.mockResolvedValueOnce(draft('new'));
		const old = loadSessionMetadata(page(1), key);
		const newer = loadSessionMetadata(page(2), key);
		finish(draft('stale'));
		expect(await old).toBeNull();
		expect((await newer)?.emailDraft?.subject).toBe('new');
		expect(
			getSessionDetailCache('a', sessionDetailCacheKey(new Date(0), new Date(2)))?.emailDraft
				?.subject
		).toBe('new');
	});

	it('ignores a late route preload once a newer page is active', async () => {
		vi.mocked(preloadData).mockResolvedValue({ type: 'loaded', status: 200, data: page(1) });
		vi.mocked(decryptEmailDraftFields).mockResolvedValue(draft('current'));
		const hover = prefetchSessionOnIntent('a', key);
		const active = loadSessionMetadata(page(2), key);
		await hover;
		expect((await active)?.emailDraft?.subject).toBe('current');
		expect(decryptEmailDraftFields).toHaveBeenCalledTimes(1);
	});

	it('discards pending work on deletion and logout', async () => {
		vi.mocked(decryptEmailDraftFields).mockResolvedValue(draft('discard'));
		const pending = loadSessionMetadata(page(), key);
		forgetSessionPrefetch('a');
		expect(await pending).toBeNull();
		vi.mocked(preloadData).mockResolvedValue({ type: 'loaded', status: 200, data: page() });
		const preloading = prefetchSessionOnIntent('a', key);
		resetSessionPrefetch();
		await preloading;
		expect(decryptEmailDraftFields).toHaveBeenCalledTimes(1);
	});
});
