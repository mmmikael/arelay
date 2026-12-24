import { json } from '@sveltejs/kit';
import type { RequestHandler } from './$types';
import { isEncryptedEnvelope } from '$lib/e2ee-envelope';
import { routeJsonError } from '$lib/server/api-error';
import type { JsonObject } from '$lib/server/db';
import { getAgentResponse } from '$lib/server/session-replies';
import { withdrawRequest } from '$lib/server/withdraw';

/** About 3,000 characters of text. */
const MAX_REASON_LENGTH = 4 * 1024;

export const POST: RequestHandler = async ({ locals, params, request }) => {
	const ownerUserId = locals.agentUser!.id;
	const text = await request.text();
	let reason: unknown;
	try {
		reason = text ? (JSON.parse(text)?.encrypted_reason ?? null) : null;
	} catch {
		return routeJsonError(locals, 400, 'Invalid JSON body');
	}
	if (reason !== null && !isEncryptedEnvelope(reason, MAX_REASON_LENGTH)) {
		return routeJsonError(locals, 400, 'encrypted_reason must be a valid, short envelope');
	}

	const result = await withdrawRequest({
		sessionId: params.id,
		ownerUserId,
		agentTokenId: locals.agentTokenId!,
		encryptedReason: reason as JsonObject | null
	});
	if (result === 'not_found') {
		return routeJsonError(locals, 404, 'No such request from this agent');
	}
	if (result === 'not_a_request') {
		return routeJsonError(locals, 409, 'Only emails, payments and questions can be withdrawn');
	}
	if (result === 'decided') {
		const status = (await getAgentResponse(params.id, ownerUserId))?.status ?? 'closed';
		// Two withdrawals at once: the other one did it.
		if (status !== 'withdrawn') {
			return routeJsonError(locals, 409, `Too late to withdraw: this request is ${status}`);
		}
	}
	return json({ session_id: params.id, status: 'withdrawn' });
};
