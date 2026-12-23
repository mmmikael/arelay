import { describe, expect, it, vi } from 'vitest';

vi.mock('$env/dynamic/private', () => ({ env: {} }));

import { isPushEndpoint, parsePushSubscription } from './push';

describe('push subscriptions', () => {
	it.each([
		'https://fcm.googleapis.com/fcm/send/abc',
		'https://updates.push.services.mozilla.com/wpush/v2/abc',
		'https://web.push.apple.com/abc',
		'https://wns2-par02p.notify.windows.com/w/?token=abc'
	])('accepts %s', (endpoint) => expect(isPushEndpoint(endpoint)).toBe(true));

	it.each([
		'http://fcm.googleapis.com/x',
		'https://fcm.googleapis.com:8443/x',
		'https://fcm.googleapis.com.evil.test/x',
		'https://evil.test/fcm.googleapis.com',
		'https://user@fcm.googleapis.com/x',
		'https://169.254.169.254/latest',
		'https://localhost/x',
		'not a url',
		null
	])('refuses %s', (endpoint) => expect(isPushEndpoint(endpoint)).toBe(false));

	it('needs keys of the right size', () => {
		const endpoint = 'https://web.push.apple.com/abc';
		const p256dh = Buffer.alloc(65, 4).toString('base64url');
		const auth = Buffer.alloc(16, 1).toString('base64url');
		expect(parsePushSubscription({ endpoint, keys: { p256dh, auth } })).toEqual({
			endpoint,
			p256dh,
			auth
		});
		expect(parsePushSubscription({ endpoint, keys: { p256dh, auth: 'x' } })).toBeNull();
		expect(parsePushSubscription({ endpoint })).toBeNull();
		expect(parsePushSubscription(null)).toBeNull();
	});
});
