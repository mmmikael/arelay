import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { trackPageview, umamiEndpoint } from './umami';

const config = { endpoint: 'https://stats.example/api/send', websiteId: 'site' };
const page = (path: string) => new URL(path, 'https://relay.example');

describe('umamiEndpoint', () => {
	it('resolves next to the script', () => {
		expect(umamiEndpoint('https://stats.example/script.js')).toBe('https://stats.example/api/send');
		expect(umamiEndpoint('https://x.example/umami/script.js')).toBe(
			'https://x.example/umami/api/send'
		);
		expect(umamiEndpoint('')).toBeNull();
	});
});

describe('trackPageview', () => {
	const fetchMock = vi.fn(async (_url: string, _init: RequestInit) => Response.json({}));
	const payload = () => JSON.parse(String(fetchMock.mock.calls[0][1].body)).payload;

	beforeEach(() => {
		fetchMock.mockClear();
		vi.stubGlobal('fetch', fetchMock);
		vi.stubGlobal('document', { title: 'Home', referrer: 'https://search.example/' });
		vi.stubGlobal('navigator', { language: 'en' });
		vi.stubGlobal('screen', { width: 100, height: 50 });
		vi.stubGlobal('localStorage', { getItem: () => null });
	});
	afterEach(() => vi.unstubAllGlobals());

	it('reports public pages', async () => {
		await trackPageview(config, page('/pricing'), null);
		expect(payload()).toMatchObject({
			website: 'site',
			url: 'https://relay.example/pricing',
			referrer: 'https://search.example/'
		});
	});

	it('never reports inbox pages, even as a referrer', async () => {
		await trackPageview(config, page('/portal/secret-id'), page('/'));
		expect(fetchMock).not.toHaveBeenCalled();

		await trackPageview(config, page('/'), page('/portal/secret-id'));
		expect(payload().referrer).toBe('');
	});

	it('respects the opt-out', async () => {
		vi.stubGlobal('localStorage', { getItem: () => '1' });
		await trackPageview(config, page('/'), null);
		expect(fetchMock).not.toHaveBeenCalled();
	});
});
