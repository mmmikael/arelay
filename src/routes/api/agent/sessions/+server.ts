import { json } from '@sveltejs/kit';
import type { RequestHandler } from './$types';
import { toSessionView } from '$lib/session-view';
import { AGENT_SESSION_LIMIT_ERROR, reserveAgentSessionCreate } from '$lib/server/agent-rate-limit';
import { routeRateLimitResponse } from '$lib/server/api-error';
import { createEncryptedSession, listSessions, type JsonObject } from '$lib/server/db';
import {
	isE2eePolicyResponse,
	isEncryptedEnvelope,
	rejectPlaintextPayload,
	requireOwnerE2eeForAgent
} from '$lib/server/e2ee-policy';
import { parseSessionOptions } from '$lib/server/session-options';
import { encryptedJsonBytes, validateEnvelopeStorage } from '$lib/server/storage-quota';

export const GET: RequestHandler = async ({ locals }) => {
	const sessions = await listSessions(locals.agentUser!.id);
	return json({ sessions: sessions.map(toSessionView) });
};

export const POST: RequestHandler = async ({ locals, request }) => {
	const ownerUserId = locals.agentUser!.id;
	const policy = await requireOwnerE2eeForAgent(ownerUserId);
	if (isE2eePolicyResponse(policy)) {
		return policy;
	}

	let body: {
		encrypted?: boolean;
		encrypted_title?: JsonObject;
		encrypted_summary?: JsonObject | null;
	} = {};
	const contentType = request.headers.get('content-type') ?? '';
	if (contentType.includes('application/json')) {
		body = await request.json();
	}

	if (!body.encrypted) {
		return rejectPlaintextPayload();
	}

	if (!isEncryptedEnvelope(body.encrypted_title)) {
		return json({ error: 'encrypted_title envelope required' }, { status: 400 });
	}

	if (
		body.encrypted_summary !== undefined &&
		body.encrypted_summary !== null &&
		!isEncryptedEnvelope(body.encrypted_summary)
	) {
		return json(
			{ error: 'encrypted_summary must be a valid envelope when provided' },
			{ status: 400 }
		);
	}

	const options = parseSessionOptions(body);
	if (!options.ok) return json({ error: options.error }, { status: 400 });

	const sessionLimit = await reserveAgentSessionCreate(ownerUserId);
	if (!sessionLimit.ok) {
		return routeRateLimitResponse(
			locals,
			sessionLimit.retryAfterSeconds,
			AGENT_SESSION_LIMIT_ERROR
		);
	}

	const quota = await validateEnvelopeStorage(
		ownerUserId,
		encryptedJsonBytes(
			body.encrypted_title,
			body.encrypted_summary,
			options.value.encryptedReplyKey
		)
	);
	if (!quota.ok) {
		return json({ error: quota.error }, { status: quota.status });
	}

	const id = crypto.randomUUID();
	const session = await createEncryptedSession({
		id,
		ownerUserId,
		encryptedTitle: body.encrypted_title,
		encryptedSummary: body.encrypted_summary ?? null,
		options: { ...options.value, agentTokenId: locals.agentTokenId ?? null }
	});

	return json({ session: toSessionView(session) }, { status: 201 });
};
