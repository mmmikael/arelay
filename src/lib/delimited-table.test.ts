import { describe, expect, it } from 'vitest';
import { delimitedTableHtml, parseDelimited } from './delimited-table';

describe('parseDelimited', () => {
	it('reads quoted fields with delimiters, quotes and line breaks', () => {
		expect(parseDelimited('a,b\r\n"x, y","say ""hi""\nagain"\r\n')).toEqual([
			['a', 'b'],
			['x, y', 'say "hi"\nagain']
		]);
	});

	it('detects semicolons and tabs, and ignores a byte order mark and blank lines', () => {
		expect(parseDelimited('\uFEFFa;b\n\n1,5;2')).toEqual([
			['a', 'b'],
			['1,5', '2']
		]);
		expect(parseDelimited('a\tb\n1\t')).toEqual([
			['a', 'b'],
			['1', '']
		]);
	});
});

describe('delimitedTableHtml', () => {
	it('escapes cells', () => {
		expect(delimitedTableHtml('a,b\n<img src=x>,2')).toContain('<td>&lt;img src=x&gt;</td>');
	});

	it('says when rows are left out', () => {
		const text = 'a,b\n1,1\n2,2\n3,3';
		expect(delimitedTableHtml(text, 3)).not.toContain('Showing the first');
		const cut = delimitedTableHtml(text, 2);
		expect(cut).toContain('Showing the first 2 rows');
		expect(cut).not.toContain('<td>3</td>');
	});

	it('leaves text without columns alone', () => {
		expect(delimitedTableHtml('just a note\nand another')).toBeNull();
		expect(delimitedTableHtml('')).toBeNull();
	});
});
