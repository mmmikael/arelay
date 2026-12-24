#!/usr/bin/env node
/**
 * Who may get a product update, each with their own link to stop them. Read-only, sends nothing.
 * Prints one JSON object per line: { email, unsubscribeUrl }. Keep the output private: whoever has
 * a link can turn product updates off for that person.
 *
 *   DATABASE_URL=... SESSION_SECRET=... node scripts/product-update-recipients.mjs --exclude you@example.com
 */
import { createHmac } from 'node:crypto';
import { parseArgs } from 'node:util';
import postgres from 'postgres';

const { values } = parseArgs({
	options: {
		origin: { type: 'string', default: 'https://arelay.app' },
		exclude: { type: 'string', multiple: true, default: [] }
	}
});
const { DATABASE_URL, SESSION_SECRET, SESSION_VERSION = '1' } = process.env;
if (!DATABASE_URL || !SESSION_SECRET) {
	console.error('DATABASE_URL and SESSION_SECRET are required.');
	process.exit(1);
}

/** Must match createUnsubscribeToken in src/lib/server/notifications/unsubscribe.ts. */
function unsubscribeUrl(userId) {
	const payload = { purpose: 'unsubscribe', userId, kind: 'updates' };
	const encoded = Buffer.from(JSON.stringify(payload)).toString('base64url');
	const signature = createHmac('sha256', SESSION_SECRET)
		.update(`${SESSION_VERSION}:${encoded}`)
		.digest('hex');
	const url = new URL('/unsubscribe', values.origin);
	url.searchParams.set('token', `${encoded}.${signature}`);
	return url.href;
}

const exclude = values.exclude.map((email) => email.trim().toLowerCase());
const sql = postgres(DATABASE_URL, { max: 1, prepare: false, onnotice: () => undefined });
const people = await sql
	.begin(
		'read only',
		(tx) => tx`
			SELECT u.id, u.email
			FROM users u
			JOIN notification_preferences p ON p.user_id = u.id
			WHERE p.product_updates AND NOT (lower(u.email) = ANY(${exclude}))
			ORDER BY u.created_at
		`
	)
	.finally(() => sql.end());

for (const { id, email } of people) {
	console.log(JSON.stringify({ email, unsubscribeUrl: unsubscribeUrl(id) }));
}
