import { describe, expect, it } from 'vitest';
import { createExcerptLoader, isPlaceholderSummary, markdownExcerpt } from './delivery-excerpt';

describe('isPlaceholderSummary', () => {
	it('recognises missing summaries and upload script defaults only', () => {
		expect(isPlaceholderSummary(null)).toBe(true);
		expect(isPlaceholderSummary(' ')).toBe(true);
		expect(isPlaceholderSummary('Encrypted artifact upload')).toBe(true);
		expect(isPlaceholderSummary('Encrypted artifact upload fails on Safari')).toBe(false);
	});
});

describe('markdownExcerpt', () => {
	it('skips the title and formatting', () => {
		const text =
			'# Quality guard\n\nHead audited: `9757cdf9` (10 commits since the **previous** log, see [log](https://x.test)).\n\n## Speed\n\nMore';
		expect(markdownExcerpt(text)).toBe(
			'Head audited: 9757cdf9 (10 commits since the previous log, see log).'
		);
	});

	it('skips front matter, code, tables, rules and underlined titles', () => {
		const text =
			'---\ntitle: x\n---\nTitle\n=====\n\n```sh\nrm -rf\n\nx\n```\n\n| a | b |\n|---|---|\n\n---\n\nAll stations report.';
		expect(markdownExcerpt(text)).toBe('All stations report.');
	});

	it('joins a short opening and list items, and keeps names with underscores', () => {
		expect(markdownExcerpt('Two findings:\n\n- *First* in run_log_file\n- [x] Second one')).toBe(
			'Two findings: First in run_log_file · Second one'
		);
	});

	it('cuts long text at a word', () => {
		const excerpt = markdownExcerpt('word '.repeat(100));
		expect(excerpt).toMatch(/word…$/);
		expect(excerpt!.length).toBeLessThanOrEqual(181);
	});

	it('returns null without prose', () => {
		expect(markdownExcerpt('# Only a title\n\n## And another')).toBeNull();
		expect(markdownExcerpt('```\nunclosed code')).toBeNull();
	});
});

describe('createExcerptLoader', () => {
	it('loads each session once, two at a time, dropping those scrolled past', async () => {
		const loaded: string[] = [];
		const finish: Record<string, () => void> = {};
		const request = createExcerptLoader(
			(key) => loaded.push(key),
			(id) => new Promise((resolve) => (finish[id] = () => resolve(id)))
		);
		const ask = (...ids: string[]) =>
			request(
				ids.map((id) => ({ sessionId: id, key: id })),
				{} as CryptoKey
			);
		ask('a', 'b', 'skipped');
		ask('b', 'c');
		expect(Object.keys(finish)).toEqual(['a', 'b']);
		finish.a();
		await new Promise((resolve) => setTimeout(resolve));
		expect(Object.keys(finish)).toEqual(['a', 'b', 'c']);
		expect(loaded).toEqual(['a']);
	});
});
