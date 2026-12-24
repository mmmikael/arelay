/** Change this with the content of /whats-new: it brings the dot back for everyone. */
export const WHATS_NEW_VERSION = '2026-12';

const STORAGE_KEY = 'agentRelay:whatsNewSeen';

/** False when storage is unavailable, so the dot never gets stuck. */
export function hasUnseenNews(): boolean {
	try {
		return localStorage.getItem(STORAGE_KEY) !== WHATS_NEW_VERSION;
	} catch {
		return false;
	}
}

export function markNewsSeen(): void {
	try {
		localStorage.setItem(STORAGE_KEY, WHATS_NEW_VERSION);
	} catch {
		// Without storage there is no dot to clear.
	}
}
