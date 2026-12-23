import type { RequestHandler } from './$types';
import { revokeSession } from '$lib/server/db';
import { getSessionCookieName, verifySession } from '$lib/server/session';

export const POST: RequestHandler = async ({ cookies }) => {
	const session = verifySession(cookies.get(getSessionCookieName()));
	cookies.delete(getSessionCookieName(), { path: '/' });
	if (session.sessionHash && session.expiresAt) {
		await revokeSession(session.sessionHash, session.expiresAt);
	}
	return new Response(null, { status: 204 });
};
