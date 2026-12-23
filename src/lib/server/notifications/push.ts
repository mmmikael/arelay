import { sendNotification, WebPushError } from 'web-push';
import { getDb } from '$lib/server/db-connection';
import { rootLogger } from '$lib/server/logger';
import { pushConfig } from './config';

export type PushSubscriptionInput = { endpoint: string; p256dh: string; auth: string };

const MAX_DEVICES = 10;
const TTL_SECONDS = 24 * 60 * 60;

// The server posts to this address, so only known push services are accepted. Anything
// else would let a user aim the server at an address of their choice.
const PUSH_HOSTS = [
	/^fcm\.googleapis\.com$/,
	/^web\.push\.apple\.com$/,
	/^[a-z0-9-]+\.push\.services\.mozilla\.com$/,
	/^[a-z0-9.-]+\.notify\.windows\.com$/
];

export function isPushEndpoint(value: unknown): value is string {
	if (typeof value !== 'string' || value.length > 2048) return false;
	try {
		const url = new URL(value);
		return (
			url.protocol === 'https:' &&
			!url.port &&
			!url.username &&
			!url.password &&
			PUSH_HOSTS.some((host) => host.test(url.hostname))
		);
	} catch {
		return false;
	}
}

export function parsePushSubscription(body: unknown): PushSubscriptionInput | null {
	const input = body as { endpoint?: unknown; keys?: { p256dh?: unknown; auth?: unknown } } | null;
	const { p256dh, auth } = input?.keys ?? {};
	const isKey = (value: unknown, bytes: number): value is string =>
		typeof value === 'string' &&
		value.length < 200 &&
		Buffer.from(value, 'base64url').length === bytes;
	if (!isPushEndpoint(input?.endpoint) || !isKey(p256dh, 65) || !isKey(auth, 16)) return null;
	return { endpoint: input.endpoint, p256dh, auth };
}

export async function savePushSubscription(
	userId: string,
	subscription: PushSubscriptionInput
): Promise<void> {
	const db = getDb();
	await db.begin(async (tx) => {
		// The same browser may have been used by another account before.
		await tx`
			INSERT INTO push_subscriptions (id, user_id, endpoint, p256dh, auth)
			VALUES (
				${crypto.randomUUID()}, ${userId}, ${subscription.endpoint},
				${subscription.p256dh}, ${subscription.auth}
			)
			ON CONFLICT (endpoint) DO UPDATE SET
				user_id = EXCLUDED.user_id,
				p256dh = EXCLUDED.p256dh,
				auth = EXCLUDED.auth,
				created_at = NOW()
		`;
		await tx`
			DELETE FROM push_subscriptions
			WHERE id IN (
				SELECT id FROM push_subscriptions
				WHERE user_id = ${userId}
				ORDER BY created_at DESC
				OFFSET ${MAX_DEVICES}
			)
		`;
	});
}

export async function deletePushSubscription(userId: string, endpoint: string): Promise<void> {
	const db = getDb();
	await db`DELETE FROM push_subscriptions WHERE user_id = ${userId} AND endpoint = ${endpoint}`;
}

/** Best effort: a device that cannot be reached never blocks the email. */
export async function sendPushToUser(userId: string, message: string): Promise<number> {
	const config = pushConfig();
	if (!config) return 0;
	const db = getDb();
	const devices = await db<Array<PushSubscriptionInput>>`
		SELECT endpoint, p256dh, auth FROM push_subscriptions WHERE user_id = ${userId}
	`;
	const results = await Promise.all(
		devices.map(async ({ endpoint, p256dh, auth }) => {
			try {
				await sendNotification({ endpoint, keys: { p256dh, auth } }, JSON.stringify({ message }), {
					vapidDetails: config,
					TTL: TTL_SECONDS,
					urgency: 'high',
					timeout: 10_000
				});
				return true;
			} catch (err) {
				const status = err instanceof WebPushError ? err.statusCode : null;
				if (status === 404 || status === 410) await deletePushSubscription(userId, endpoint);
				else rootLogger.warn({ err, userId, status }, 'push failed');
				return false;
			}
		})
	);
	return results.filter(Boolean).length;
}
