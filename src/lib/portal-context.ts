import type { SidebarDecryptedMeta } from './portal/sidebar-types';

export const ENSURE_E2EE_UNLOCK_KEY = Symbol('ensureE2eeUnlock');
export const OPEN_E2EE_DIALOG_KEY = Symbol('openE2eeDialog');

export type EnsureE2eeUnlock = () => Promise<boolean>;
export type OpenE2eeDialog = () => void;

export const CHANGE_STAY_UNLOCKED_KEY = Symbol('changeStayUnlocked');
export type ChangeStayUnlocked = (ms: number) => Promise<void>;

export const BRIEF_CONTEXT_KEY = Symbol('brief');
export type BriefContext = {
	/** Decrypted titles and summaries, by session id. */
	readonly metas: Record<string, SidebarDecryptedMeta>;
	/** Sessions on the brief whose opening lines should load. */
	setBriefIds: (ids: string[]) => void;
};
