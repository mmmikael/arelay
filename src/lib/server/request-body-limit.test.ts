import { describe, expect, it } from 'vitest';
import {
	declaredBodyTooLarge,
	DEFAULT_BODY_LIMIT_BYTES,
	EMAIL_BODY_LIMIT_BYTES,
	limitUndeclaredBody,
	PUBLIC_BODY_LIMIT_BYTES,
	requestBodyLimitBytes
} from './request-body-limit';

describe('requestBodyLimitBytes', () => {
	it.each([
		['/api/auth/passkeys/login/options', PUBLIC_BODY_LIMIT_BYTES],
		['/webhooks/stripe', PUBLIC_BODY_LIMIT_BYTES],
		['/api/agent/sessions', DEFAULT_BODY_LIMIT_BYTES],
		['/api/agent/email-drafts', EMAIL_BODY_LIMIT_BYTES],
		['/api/sessions/abc/email/approve', EMAIL_BODY_LIMIT_BYTES],
		['/api/agent/sessions/abc/artifacts', null],
		['/api/agent/sessions/abc/artifacts/extra', DEFAULT_BODY_LIMIT_BYTES]
	])('%s', (path, limit) => {
		expect(requestBodyLimitBytes(path)).toBe(limit);
	});
});

describe('body limits', () => {
	const post = (init: RequestInit) =>
		new Request('https://relay.example', {
			method: 'POST',
			duplex: 'half',
			...init
		} as RequestInit);
	const stream = (size: number) => new Blob(['x'.repeat(size)]).stream();

	it('rejects on the declared length', () => {
		expect(declaredBodyTooLarge(post({ headers: { 'content-length': '11' } }), 10)).toBe(true);
		expect(declaredBodyTooLarge(post({ headers: { 'content-length': '10' } }), 10)).toBe(false);
	});

	it('stops reading an undeclared body at the limit', async () => {
		await expect(limitUndeclaredBody(post({ body: stream(11) }), 10).text()).rejects.toMatchObject({
			status: 413
		});
		expect(await limitUndeclaredBody(post({ body: stream(10) }), 10).text()).toHaveLength(10);
	});
});
