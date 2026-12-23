import { json } from '@sveltejs/kit';
import type { RequestHandler } from './$types';
import { hasProFeatures } from '$lib/billing/plans';
import { isEncryptedEnvelope } from '$lib/e2ee-envelope';
import { routeJsonError } from '$lib/server/api-error';
import { saveApprovalRules } from '$lib/server/approvals/settings';
import { isBillingEnabled } from '$lib/server/billing/config';
import { getBillingAccount } from '$lib/server/billing/db';

/** Room for a few hundred rules. */
const MAX_RULES_LENGTH = 64 * 1024;

export const PUT: RequestHandler = async ({ locals, request }) => {
	const userId = locals.user!.id;
	const body = (await request.json().catch(() => null)) as Record<string, unknown> | null;
	const rules = body?.encrypted_rules;
	const version = body?.version ?? null;
	if (!isEncryptedEnvelope(rules, MAX_RULES_LENGTH)) {
		return routeJsonError(locals, 400, 'encrypted_rules envelope required');
	}
	if (version !== null && typeof version !== 'string') {
		return routeJsonError(locals, 400, 'version must be a string when provided');
	}
	const enabled = isBillingEnabled();
	const plan = enabled ? (await getBillingAccount(userId))?.plan : null;
	if (!hasProFeatures({ enabled, plan })) {
		return routeJsonError(locals, 402, 'Approval rules are part of Pro.');
	}
	if (!(await saveApprovalRules(userId, rules, version))) {
		return routeJsonError(locals, 409, 'Your rules changed in another tab. Reload and try again.');
	}
	return json({ ok: true });
};
