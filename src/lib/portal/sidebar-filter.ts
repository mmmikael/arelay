import type { SidebarFilter } from './sidebar-types';

/** Minimal shape the sidebar filters reason about. */
export type FilterableSession = {
	id: string;
	is_read: boolean;
	is_archived?: boolean;
	artifact_count?: number;
	needs_you?: boolean;
	attention?: string;
};

/** Archived sessions are hidden everywhere except the dedicated archived filter. */
export function isActiveSession(session: FilterableSession): boolean {
	return !session.is_archived;
}

/**
 * A pending decision, an open question or an unopened problem. A problem stays while it is
 * open on screen, so the row does not jump away on the click that opens it.
 */
export function needsYou(session: FilterableSession, activeSessionId?: string | null): boolean {
	if (!isActiveSession(session)) return false;
	if (session.attention === 'problem' && session.id === activeSessionId) return true;
	// The server decides, but marking as read is applied here first.
	return Boolean(session.needs_you) && !(session.attention === 'problem' && session.is_read);
}

/** Goes before a page title, so a background tab shows that something is waiting. */
export function needsYouTitlePrefix(sessions: FilterableSession[]): string {
	const count = sessions.filter((session) => needsYou(session)).length;
	return count ? `(${count}) ` : '';
}

/** The "N active" count excludes archived sessions. */
export function countActiveSessions(sessions: FilterableSession[]): number {
	return sessions.filter(isActiveSession).length;
}

/**
 * The single source of truth for which sessions a sidebar filter shows. Every
 * non-archived filter excludes archived sessions; only `archived` shows them.
 * `hasEmailDraft` is injected so this stays pure and unit-testable.
 */
export function filterSidebarSessions<T extends FilterableSession>(
	sessions: T[],
	filter: SidebarFilter,
	hasEmailDraft: (id: string) => boolean,
	activeSessionId?: string | null
): T[] {
	switch (filter) {
		case 'needs':
			return sessions.filter((session) => needsYou(session, activeSessionId));
		case 'unread':
			return sessions.filter((session) => !session.is_read && isActiveSession(session));
		case 'email':
			return sessions.filter((session) => hasEmailDraft(session.id) && isActiveSession(session));
		case 'files':
			return sessions.filter(
				(session) => (session.artifact_count ?? 0) > 0 && isActiveSession(session)
			);
		case 'archived':
			return sessions.filter((session) => Boolean(session.is_archived));
		default:
			return sessions.filter(isActiveSession);
	}
}
