import { describe, expect, it } from 'vitest';
import { initialFileId, openDocument } from './session-files';

const zip = { id: 'zip', kind: 'none' } as const;
const report = { id: 'report', kind: 'markdown' } as const;
const page = { id: 'page', kind: 'html' } as const;

describe('initialFileId', () => {
	it('skips files that cannot be displayed', () => {
		expect(initialFileId([zip, report, page], null)).toBe('report');
	});

	it('prefers the file in the URL, unless it is not in this session', () => {
		expect(initialFileId([zip, report, page], 'page')).toBe('page');
		expect(initialFileId([zip, report, page], 'zip')).toBe('zip');
		expect(initialFileId([zip, report, page], 'other')).toBe('report');
	});

	it('falls back to the first file, and to nothing when there are none', () => {
		expect(initialFileId([zip], null)).toBe('zip');
		expect(initialFileId([], 'report')).toBeNull();
	});
});

describe('openDocument', () => {
	it('keeps the list unchanged when the document is already open', () => {
		const open = ['a', 'b'];
		expect(openDocument(open, 'a')).toBe(open);
	});

	it('drops the oldest document when full', () => {
		expect(openDocument(['a', 'b', 'c', 'd', 'e', 'f'], 'g')).toEqual([
			'b',
			'c',
			'd',
			'e',
			'f',
			'g'
		]);
	});
});
