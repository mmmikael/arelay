import { json } from '@sveltejs/kit';
import type { RequestHandler } from './$types';
import { EMAIL_REVIEW_RELAY_PLUGIN_ID, requirePlugin } from '$lib/plugins';
import { getSession } from '$lib/server/db';
import { describeEmail } from '$lib/approval-proof';
import { getApprovalSettings } from '$lib/server/approvals/settings';
import { checkSignature } from '$lib/server/approvals/signatures';
import { routeJsonError } from '$lib/server/api-error';
import { encryptedJsonBytes, validateEnvelopeStorage } from '$lib/server/storage-quota';
import {
	getEmailDraftBySessionId,
	parseEmailDraftApproveFields,
	sendApprovedEmailDraft,
	transitionEmailDraftStatus,
	saveEmailDraftSentSnapshot
} from '$plugins/email-review-relay/server';

const APPROVABLE_STATUSES = new Set(['pending', 'failed']);

export const POST: RequestHandler = async ({ locals, params, request, url }) => {
	requirePlugin(EMAIL_REVIEW_RELAY_PLUGIN_ID);

	const sessionId = params.id;
	if (!sessionId) {
		return routeJsonError(locals, 400, 'Session id required');
	}

	const userId = locals.user!.id;
	const session = await getSession(sessionId, userId);
	if (!session) {
		return routeJsonError(locals, 404, 'Session not found');
	}

	if (session.delivery_type !== 'email_draft') {
		return routeJsonError(locals, 404, 'Session is not an email draft');
	}

	const draft = await getEmailDraftBySessionId(sessionId, userId);
	if (!draft) {
		return routeJsonError(locals, 404, 'Email draft not found');
	}
	if (!APPROVABLE_STATUSES.has(draft.status)) {
		return json({ error: `Draft is already ${draft.status}` }, { status: 409 });
	}

	let body: unknown;
	try {
		body = await request.json();
	} catch {
		return json(
			{ error: 'Decrypted email fields are required to approve an encrypted draft.' },
			{ status: 400 }
		);
	}
	const currentVersion = `${draft.id}:${draft.revision}`;
	// Older tabs echo the review ETag, which a proxy may have marked weak.
	// In either format require the exact draft ID and full database revision.
	const legacyVersion = request.headers.get('if-match')?.replace(/^W\//, '');
	if (
		(body &&
			typeof body === 'object' &&
			'reviewVersion' in body &&
			body.reviewVersion !== currentVersion) ||
		(legacyVersion !== undefined && legacyVersion !== `"${currentVersion}"`)
	) {
		return routeJsonError(locals, 412, 'Draft changed. Review it again before sending.');
	}

	const parsed = parseEmailDraftApproveFields(body);
	if (!parsed.ok) {
		return routeJsonError(locals, 400, parsed.error);
	}
	const approveFields = parsed.value;
	// Check before sending: the sent copy replaces the saved edits.
	const quota = await validateEnvelopeStorage(
		userId,
		encryptedJsonBytes(approveFields.encrypted_sent),
		encryptedJsonBytes(draft.encrypted_review)
	);
	if (!quota.ok) {
		return routeJsonError(locals, quota.status, quota.error);
	}
	const sendFields = {
		to: approveFields.to,
		cc: approveFields.cc,
		bcc: approveFields.bcc,
		from: approveFields.from,
		subject: approveFields.subject,
		html: approveFields.html,
		text: approveFields.text,
		attachments: approveFields.attachments
	};

	const refused = await checkSignature({
		userId,
		sessionId,
		body,
		action: await describeEmail(
			{ sessionId, version: currentVersion },
			body as Record<string, unknown>
		),
		required: (await getApprovalSettings(userId)).signEmails
	});
	if (refused) return routeJsonError(locals, 403, refused);

	const approved = await transitionEmailDraftStatus({
		draftId: draft.id,
		ownerUserId: userId,
		expectedStatus: draft.status as 'pending' | 'failed',
		expectedRevision: draft.revision,
		nextStatus: 'approved',
		reviewedAt: new Date(),
		sendError: null
	});
	if (!approved) {
		return routeJsonError(locals, 409, 'Draft changed. Review it again before sending.');
	}

	try {
		await sendApprovedEmailDraft({
			userId,
			draft: approved,
			fields: sendFields,
			origin: url.origin
		});
	} catch (err) {
		const message = err instanceof Error ? err.message : 'Email send failed';
		// Use 4xx, not 5xx: the hosting edge replaces 5xx response bodies with its own
		// HTML error page, which hid the real send error from the reviewer (client saw
		// "<!DOCTYPE …" instead of JSON). 422 keeps the JSON error body intact.
		const status = message.includes('not configured') ? 428 : 422;
		const failed = await transitionEmailDraftStatus({
			draftId: approved.id,
			ownerUserId: userId,
			expectedStatus: 'approved',
			nextStatus: 'failed',
			sendError: message
		});
		return json(
			{
				error: message,
				draft: failed ?? approved
			},
			{ status }
		);
	}

	const sent = await transitionEmailDraftStatus({
		draftId: approved.id,
		ownerUserId: userId,
		expectedStatus: 'approved',
		nextStatus: 'sent',
		sentAt: new Date(),
		sendError: null
	});

	if (sent && approveFields.encrypted_sent) {
		await saveEmailDraftSentSnapshot({
			draftId: sent.id,
			ownerUserId: userId,
			encryptedSent: approveFields.encrypted_sent
		});
	}

	return json({ draft: sent });
};
