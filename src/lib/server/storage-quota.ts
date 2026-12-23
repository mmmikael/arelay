import { checkArtifactStorageLimits } from '$lib/storage-limits';
import { planLimits, type PlanLimits } from '$lib/billing/plans';
import { getAccountStorageUsedBytes } from '$lib/server/db';
import { getEffectivePlan } from '$lib/server/billing/db';

/** Plan-resolved storage limits for an account (free plan when billing is disabled). */
export async function resolveStorageLimits(ownerUserId: string): Promise<PlanLimits> {
	return planLimits(await getEffectivePlan(ownerUserId));
}

export async function validateArtifactStorageUpload(
	ownerUserId: string,
	incomingBytes: number,
	limits?: PlanLimits
): Promise<{ ok: true } | { ok: false; status: number; error: string }> {
	const effectiveLimits = limits ?? (await resolveStorageLimits(ownerUserId));
	const usedBytes = await getAccountStorageUsedBytes(ownerUserId);
	const result = checkArtifactStorageLimits(incomingBytes, usedBytes, effectiveLimits);
	if (!result.ok) {
		return {
			ok: false,
			status: result.code === 'artifact_too_large' ? 413 : 507,
			error: result.message
		};
	}
	return { ok: true };
}

/** JSON size of envelopes about to be stored in PostgreSQL. */
export function encryptedJsonBytes(...values: unknown[]): number {
	return values.reduce<number>(
		(total, value) => total + (value ? JSON.stringify(value).length : 0),
		0
	);
}

/**
 * Account quota check for envelopes stored in PostgreSQL. `replacedBytes` is the size of
 * content the write overwrites, so editing a draft on a nearly full account still works.
 */
export async function validateEnvelopeStorage(
	ownerUserId: string,
	incomingBytes: number,
	replacedBytes = 0
): Promise<{ ok: true } | { ok: false; status: 413; error: string }> {
	const addedBytes = incomingBytes - replacedBytes;
	if (addedBytes <= 0) return { ok: true };
	const limits = await resolveStorageLimits(ownerUserId);
	const result = await validateArtifactStorageUpload(ownerUserId, addedBytes, {
		...limits,
		// The per-file limit is for artifacts; envelopes have their own caps.
		maxArtifactBytes: Number.POSITIVE_INFINITY
	});
	// Not 507: the hosting edge replaces 5xx bodies, which would hide the message.
	return result.ok ? result : { ...result, status: 413 };
}
