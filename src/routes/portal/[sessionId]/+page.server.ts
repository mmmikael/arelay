import { error } from '@sveltejs/kit';
import type { PageServerLoad } from './$types';
import { isEmailReviewRelayEnabled, isSpendReviewRelayEnabled } from '$lib/plugins';
import { getSession, listArtifacts } from '$lib/server/db';
import { getReplacementId, getReplyCopy } from '$lib/server/session-replies';
import { getEmailDraftBySessionId } from '$plugins/email-review-relay/server';
import { getSpendRequestBySessionId } from '$plugins/spend-review-relay/server';

export const load: PageServerLoad = async ({ locals, params, depends }) => {
	depends('inbox:session');

	const userId = locals.user!.id;
	const [session, artifacts, reply, replacementId] = await Promise.all([
		getSession(params.sessionId, userId),
		listArtifacts(params.sessionId, userId),
		getReplyCopy(params.sessionId, userId),
		getReplacementId(params.sessionId, userId)
	]);
	if (!session) throw error(404, 'Session not found');

	// Account configuration is already available from the portal layout.
	const emailDraft =
		session.delivery_type === 'email_draft' && isEmailReviewRelayEnabled()
			? await getEmailDraftBySessionId(session.id, userId)
			: null;
	const spendRequest =
		session.delivery_type === 'spend_request' && isSpendReviewRelayEnabled()
			? await getSpendRequestBySessionId(session.id, userId)
			: null;

	return {
		session,
		artifacts: artifacts.map((artifact) => ({
			...artifact,
			size_bytes: Number(artifact.size_bytes),
			previewKind: 'none' as const
		})),
		emailDraft,
		spendRequest,
		reply,
		replacementId
	};
};
