import { describe, expect, it } from 'vitest';
import { isCrossSiteRequest } from './csrf';

const SITE = 'https://relay.example';

function check(path: string, method: string, headers: Record<string, string> = {}) {
	// Built from a stub: `Request` drops a forbidden header such as Origin in some runtimes.
	const request = { method, headers: new Headers(headers) } as Request;
	return isCrossSiteRequest(request, new URL(path, SITE));
}

describe('isCrossSiteRequest', () => {
	it.each(['POST', 'PUT', 'PATCH', 'DELETE'])('refuses %s from another site', (method) => {
		for (const type of [
			'application/x-www-form-urlencoded',
			'multipart/form-data; boundary=x',
			'text/plain;charset=UTF-8',
			'Text/Plain',
			'text/ping'
		]) {
			const headers = { 'content-type': type, origin: 'https://evil.example' };
			expect(check('/api/logout', method, headers), type).toBe(true);
			expect(check('/api/logout', method, { 'content-type': type }), type).toBe(true);
		}
		expect(check('/api/logout', method, { origin: 'https://evil.example' })).toBe(true);
		expect(check('/api/logout', method, { origin: 'null' })).toBe(true);
		expect(check('/api/logout', method)).toBe(true);
	});

	it('allows our own pages', () => {
		expect(check('/api/logout', 'POST', { origin: SITE })).toBe(false);
		const form = { 'content-type': 'application/x-www-form-urlencoded', origin: SITE };
		expect(check('/unsubscribe', 'POST', form)).toBe(false);
	});

	it('allows reads, and JSON, which a browser never sends to another site unasked', () => {
		expect(check('/portal', 'GET', { origin: 'https://evil.example' })).toBe(false);
		expect(check('/webhooks/stripe', 'POST', { 'content-type': 'application/json' })).toBe(false);
	});

	it('lets agents leave out the content type, but not send a form', () => {
		const withdraw = '/api/agent/sessions/1/withdraw';
		expect(check(withdraw, 'POST', { authorization: 'Bearer x' })).toBe(false);
		expect(check(withdraw, 'POST', { 'content-type': 'text/plain' })).toBe(true);
		expect(check('/api/agentless', 'POST')).toBe(true);
	});
});
