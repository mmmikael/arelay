import { isActiveSession, needsYou, type FilterableSession } from './sidebar-filter';

export type BriefSession = FilterableSession & {
	thread_key?: string | null;
	agent_token_id?: string | null;
	agent_name?: string | null;
};

/** Unread deliveries of one recurring job, or the loose ones of one agent. Newest first. */
export type BriefGroup<T> = {
	key: string;
	recurring: boolean;
	agentName: string | null;
	sessions: T[];
};

export type Brief<T> = { decisions: T[]; problems: T[]; updates: BriefGroup<T>[] };

/** What happened since the user last looked: built in the browser from a list, newest first. */
export function buildBrief<T extends BriefSession>(sessions: T[]): Brief<T> {
	const brief: Brief<T> = { decisions: [], problems: [], updates: [] };
	const groups = new Map<string, BriefGroup<T>>();
	for (const session of sessions) {
		if (needsYou(session)) {
			(session.attention === 'problem' ? brief.problems : brief.decisions).push(session);
			continue;
		}
		if (session.is_read || !isActiveSession(session)) continue;
		const recurring = Boolean(session.thread_key);
		const key = recurring ? `job:${session.thread_key}` : `agent:${session.agent_token_id ?? ''}`;
		let group = groups.get(key);
		if (!group) {
			group = { key, recurring, agentName: session.agent_name ?? null, sessions: [] };
			groups.set(key, group);
			brief.updates.push(group);
		}
		group.sessions.push(session);
	}
	return brief;
}
