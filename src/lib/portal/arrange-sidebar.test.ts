import { describe, expect, it } from 'vitest';
import { arrangeSidebar } from './arrange-sidebar';

const row = (id: string, extra: object = {}) => ({ id, is_read: true, ...extra });
const night = { thread_key: 'night' };
const list = [
	row('n3', { ...night, is_read: false }),
	row('report'),
	row('n2', { ...night, is_read: false }),
	row('question', { needs_you: true }),
	row('n1', night)
];
const arrange = (options: Partial<Parameters<typeof arrangeSidebar>[1]> = {}, rows = list) =>
	arrangeSidebar(rows, { filter: 'all', expanded: new Set(), fold: true, ...options });
const ids = (result: ReturnType<typeof arrange>) => result.rows.map((session) => session.id);

describe('arrangeSidebar', () => {
	it('leads with what needs the user and folds recurring jobs', () => {
		const result = arrange();
		expect(ids(result)).toEqual(['question', 'n3', 'report']);
		expect(result.needsCount).toBe(1);
		expect(result.earlier.get('n3')).toEqual({
			key: 'night',
			count: 2,
			unread: 1,
			expanded: false
		});
	});

	it('unfolds on request, and when an older delivery is open', () => {
		const unfolded = ['question', 'n3', 'n2', 'n1', 'report'];
		expect(ids(arrange({ expanded: new Set(['night']) }))).toEqual(unfolded);
		expect(ids(arrange({ activeSessionId: 'n1' }))).toEqual(unfolded);
	});

	it('never folds something that needs the user', () => {
		const problem = row('n0', { ...night, needs_you: true, attention: 'problem', is_read: false });
		const result = arrange({}, [...list, problem]);
		expect(ids(result)).toEqual(['question', 'n0', 'n3', 'report']);
	});

	it('shows every row while selecting and in other filters', () => {
		expect(arrange({ fold: false }).rows).toHaveLength(5);
		const archived = arrange({ filter: 'archived' });
		expect(archived.rows).toEqual(list);
		expect(archived.needsCount).toBe(0);
	});
});
