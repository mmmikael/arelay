import { json } from '@sveltejs/kit';
import type { RequestHandler } from './$types';
import { isEmailReviewRelayEnabled } from '$lib/plugins';
import { toSessionView } from '$lib/session-view';
import {
	deleteSession,
	getSession,
	listArtifacts,
	listArtifactStorageKeys,
	setSessionArchivedState,
	setSessionReadState
} from '$lib/server/db';
import { deleteObjects } from '$lib/server/s3';
import { emailCardSource } from '$plugins/email-review-relay/card';
import { getEmailDraftBySessionId } from '$plugins/email-review-relay/server';

export const PATCH: RequestHandler = async ({ locals, params, request }) => {
	const sessionId = params.id;
	if (!sessionId) {
		return json({ error: 'Session id required' }, { status: 400 });
	}

	const body = (await request.json()) as { is_read?: boolean; is_archived?: boolean };

	if (typeof body.is_archived === 'boolean') {
		const session = await setSessionArchivedState(sessionId, locals.user!.id, body.is_archived);
		if (!session) {
			return json({ error: 'Session not found' }, { status: 404 });
		}
		return json({ session: toSessionView(session) });
	}

	if (typeof body.is_read === 'boolean') {
		const session = await setSessionReadState(sessionId, locals.user!.id, body.is_read);
		if (!session) {
			return json({ error: 'Session not found' }, { status: 404 });
		}
		return json({ session: toSessionView(session) });
	}

	return json({ error: 'is_read or is_archived boolean required' }, { status: 400 });
};

export const DELETE: RequestHandler = async ({ locals, params }) => {
	const sessionId = params.id;
	if (!sessionId) {
		return json({ error: 'Session id required' }, { status: 400 });
	}

	const existing = await getSession(sessionId, locals.user!.id);
	if (!existing) {
		return json({ error: 'Session not found' }, { status: 404 });
	}

	const keys = await listArtifactStorageKeys(sessionId, locals.user!.id);
	try {
		await deleteObjects(keys);
	} catch (err) {
		locals.log.warn({ err, sessionId, keyCount: keys.length }, 'S3 cleanup failed');
	}

	const deleted = await deleteSession(sessionId, locals.user!.id);
	if (!deleted) {
		return json({ error: 'Session not found' }, { status: 404 });
	}

	return new Response(null, { status: 204 });
};

export const GET: RequestHandler = async ({ locals, params }) => {
	const sessionId = params.id;
	if (!sessionId) {
		return json({ error: 'Session id required' }, { status: 400 });
	}

	const [session, artifacts] = await Promise.all([
		getSession(sessionId, locals.user!.id),
		listArtifacts(sessionId, locals.user!.id)
	]);
	if (!session) {
		return json({ error: 'Session not found' }, { status: 404 });
	}

	const emailDraft =
		session.delivery_type === 'email_draft' && isEmailReviewRelayEnabled()
			? await getEmailDraftBySessionId(session.id, locals.user!.id)
			: null;

	return json({
		session: toSessionView(session),
		artifacts,
		emailCard: emailDraft && emailCardSource(emailDraft)
	});
};
