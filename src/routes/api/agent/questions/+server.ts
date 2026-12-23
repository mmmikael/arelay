import { json } from '@sveltejs/kit';
import type { RequestHandler } from './$types';
import { toSessionView } from '$lib/session-view';
import { AGENT_SESSION_LIMIT_ERROR, reserveAgentSessionCreate } from '$lib/server/agent-rate-limit';
import { routeJsonError, routeRateLimitResponse } from '$lib/server/api-error';
import {
	isE2eePolicyResponse,
	isEncryptedEnvelope,
	rejectPlaintextPayload,
	requireOwnerE2eeForAgent
} from '$lib/server/e2ee-policy';
import { parseSessionOptions } from '$lib/server/session-options';
import { createQuestion, parseExpiry } from '$lib/server/session-replies';
import { encryptedJsonBytes, validateEnvelopeStorage } from '$lib/server/storage-quota';

export const POST: RequestHandler = async ({ locals, request }) => {
	const ownerUserId = locals.agentUser!.id;
	const policy = await requireOwnerE2eeForAgent(ownerUserId);
	if (isE2eePolicyResponse(policy)) return policy;

	const body = (await request.json().catch(() => null)) as Record<string, unknown> | null;
	if (!body || body.encrypted !== true) return rejectPlaintextPayload();

	const { encrypted_title: title, encrypted_question: question } = body;
	const summary = body.encrypted_summary ?? null;
	if (!isEncryptedEnvelope(title)) {
		return routeJsonError(locals, 400, 'encrypted_title envelope required');
	}
	if (!isEncryptedEnvelope(question)) {
		return routeJsonError(locals, 400, 'encrypted_question envelope required');
	}
	if (summary !== null && !isEncryptedEnvelope(summary)) {
		return routeJsonError(locals, 400, 'encrypted_summary must be a valid envelope when provided');
	}
	const options = parseSessionOptions(body);
	if (!options.ok) return routeJsonError(locals, 400, options.error);
	if (!options.value.encryptedReplyKey) {
		return routeJsonError(locals, 400, 'encrypted_reply_key is required: it receives the answer');
	}
	const expiry = parseExpiry(body.expires_at);
	if (!expiry.ok) return routeJsonError(locals, 400, expiry.error);

	const limit = await reserveAgentSessionCreate(ownerUserId);
	if (!limit.ok) {
		return routeRateLimitResponse(locals, limit.retryAfterSeconds, AGENT_SESSION_LIMIT_ERROR);
	}
	const quota = await validateEnvelopeStorage(
		ownerUserId,
		encryptedJsonBytes(title, summary, question, options.value.encryptedReplyKey)
	);
	if (!quota.ok) return routeJsonError(locals, quota.status, quota.error);

	const session = await createQuestion({
		id: crypto.randomUUID(),
		ownerUserId,
		encryptedTitle: title,
		encryptedSummary: summary,
		encryptedQuestion: question,
		expiresAt: expiry.value,
		options: { ...options.value, agentTokenId: locals.agentTokenId ?? null }
	});
	return json({ session: toSessionView(session) }, { status: 201 });
};
