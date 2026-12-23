import { env } from '$env/dynamic/private';
import { isTruthyEnv } from '$lib/plugin-registry';

/** Off by default, so updating a self-hosted server never starts sending mail by itself. */
export function areNotificationsEnabled(): boolean {
	return isTruthyEnv(env.NOTIFICATIONS_ENABLED);
}

/** The address used in links. The worker has no request to take it from. */
export function notificationOrigin(): string | null {
	const origin = env.ORIGIN?.trim() || env.WEBAUTHN_ORIGIN?.trim();
	return origin ? origin.replace(/\/$/, '') : null;
}

/** For a gradual rollout: when set, only these accounts are notified. */
export function isNotificationRecipientAllowed(email: string): boolean {
	const allowed = (env.NOTIFICATIONS_ALLOWLIST ?? '')
		.split(',')
		.map((entry) => entry.trim().toLowerCase())
		.filter(Boolean);
	return allowed.length === 0 || allowed.includes(email.trim().toLowerCase());
}
