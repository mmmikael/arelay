import { needsYou, type FilterableSession } from './sidebar-filter';
import type { SidebarFilter } from './sidebar-types';

type Row = FilterableSession & { thread_key?: string | null };

/** Older deliveries of a recurring job, shown behind its newest one. */
export type Earlier = { key: string; count: number; unread: number; expanded: boolean };

export type SidebarArrangement<T> = {
	/** Everything to draw, in order. The first `needsCount` rows need the user. */
	rows: T[];
	needsCount: number;
	/** By the id of the newest delivery of a job. */
	earlier: Map<string, Earlier>;
};

/**
 * Orders an already filtered list, newest first: what needs the user leads the full list,
 * and each recurring job folds into its newest delivery. Items that need the user never fold.
 */
export function arrangeSidebar<T extends Row>(
	sessions: T[],
	options: {
		filter: SidebarFilter;
		activeSessionId?: string | null;
		expanded: ReadonlySet<string>;
		/** Off while selecting, so nobody deletes rows they cannot see. */
		fold: boolean;
	}
): SidebarArrangement<T> {
	const { filter, activeSessionId, expanded } = options;
	const needing: T[] = [];
	const others: T[] = [];
	for (const session of sessions) {
		(filter === 'all' && needsYou(session, activeSessionId) ? needing : others).push(session);
	}

	const earlier = new Map<string, Earlier>();
	if (!options.fold || (filter !== 'all' && filter !== 'unread')) {
		return { rows: [...needing, ...others], needsCount: needing.length, earlier };
	}

	const jobs = new Map<string, T[]>();
	for (const session of others) {
		if (!session.thread_key) continue;
		const job = jobs.get(session.thread_key);
		if (job) job.push(session);
		else jobs.set(session.thread_key, [session]);
	}
	const rows: T[] = [];
	for (const session of others) {
		const key = session.thread_key;
		const [latest, ...older] = (key && jobs.get(key)) || [session];
		if (!key || !older.length) {
			rows.push(session);
			continue;
		}
		// The whole job sits where its newest delivery is.
		if (session !== latest) continue;
		// Opening an older one, from a link for example, unfolds its job.
		const isExpanded = expanded.has(key) || older.some(({ id }) => id === activeSessionId);
		earlier.set(latest.id, {
			key,
			count: older.length,
			unread: older.filter((row) => !row.is_read).length,
			expanded: isExpanded
		});
		rows.push(latest, ...(isExpanded ? older : []));
	}
	return { rows: [...needing, ...rows], needsCount: needing.length, earlier };
}
