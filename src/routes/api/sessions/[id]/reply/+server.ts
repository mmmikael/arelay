import { json } from '@sveltejs/kit';
import type { RequestHandler } from './$types';
import { getDb, getSession, setSessionReadState } from '$lib/server/db';
import { routeJsonError } from '$lib/server/api-error';
import { readReply, saveReply } from '$lib/server/session-replies';

/** Answers a question or replies to a delivery. Notes on emails and payments go with the rejection. */
export const POST: RequestHandler = async ({ locals, params, request }) => {
	const userId = locals.user!.id;
	const session = await getSession(params.id, userId);
	if (!session) return routeJsonError(locals, 404, 'Session not found');
	if (session.delivery_type !== 'question' && session.delivery_type !== 'generic') {
		return routeJsonError(locals, 409, 'Approve or reject this request instead');
	}
	if (session.withdrawn_at) {
		return routeJsonError(locals, 409, 'The agent withdrew this question');
	}
	if (!session.encrypted_reply_key) {
		return routeJsonError(locals, 409, 'This agent cannot receive replies');
	}
	const reply = await readReply(request);
	if (!reply.ok || !reply.value) {
		return routeJsonError(locals, 400, reply.ok ? 'A reply is required' : reply.error);
	}
	if (!(await saveReply(getDb(), session.id, userId, reply.value))) {
		const expired = session.expires_at && session.expires_at <= new Date();
		return routeJsonError(
			locals,
			409,
			expired ? 'This question has expired' : 'You already replied'
		);
	}
	await setSessionReadState(session.id, userId, true);
	return json({ ok: true }, { status: 201 });
};
