// No longer written; still cleared for browsers that stored it.
const LAST_LOGIN_EMAIL_KEY = 'agentRelay:lastLoginEmail';
const LAST_LOGIN_CREDENTIAL_ID_KEY = 'agentRelay:lastLoginCredentialId';

export function saveLastLoginCredentialId(credentialId: string): void {
	try {
		localStorage.setItem(LAST_LOGIN_CREDENTIAL_ID_KEY, credentialId);
	} catch {}
}

export function readLastLoginCredentialId(): string | null {
	try {
		const credentialId = localStorage.getItem(LAST_LOGIN_CREDENTIAL_ID_KEY)?.trim();
		return credentialId || null;
	} catch {
		return null;
	}
}

export function clearLoginHints(): void {
	try {
		localStorage.removeItem(LAST_LOGIN_EMAIL_KEY);
		localStorage.removeItem(LAST_LOGIN_CREDENTIAL_ID_KEY);
	} catch {}
}
