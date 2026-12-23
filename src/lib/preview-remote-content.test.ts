import { describe, expect, it } from 'vitest';
import { blockRemoteContent, remoteContentReferences } from './preview-remote-content';

describe('blockRemoteContent', () => {
	it('puts the policy before any content and keeps the doctype first', () => {
		const doc = blockRemoteContent('<!doctype html><html><body><img src="https://t.example/x">');
		expect(doc).toMatch(/^<!doctype html><meta http-equiv="Content-Security-Policy"/);
		expect(doc.indexOf('<meta')).toBeLessThan(doc.indexOf('<img'));
	});

	it('handles documents without a doctype', () => {
		expect(blockRemoteContent('<html></html>')).toMatch(/^<meta .*<html><\/html>$/);
	});
});

describe('remoteContentReferences', () => {
	it.each([
		'<img src="https://t.example/open?id=1">',
		'<img src=//t.example/x.png>',
		'<img srcset="/a.png 1x, https://t.example/b.png 2x">',
		'<td background="http://t.example/bg.png">',
		'<div style="background:url(https://t.example/bg.png)">'
	])('finds %s', (html) => {
		expect(remoteContentReferences(html)).toContain('t.example');
	});

	it('ignores embedded images, links and plain text', () => {
		expect(
			remoteContentReferences(
				'<img src="data:image/png;base64,aGk//="><a href="https://example.com">https://example.com</a>'
			)
		).toBe('');
	});

	it('changes when the references change', () => {
		expect(remoteContentReferences('<img src="https://t.example/1">')).not.toBe(
			remoteContentReferences('<img src="https://t.example/2">')
		);
	});
});
