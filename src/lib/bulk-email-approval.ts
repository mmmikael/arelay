import { encryptString } from '$lib/e2ee';
import { decryptEmailDraftFields, emailDraftDisplayFields } from '$lib/email-draft-decrypt';
import {
	buildApproveRequestInit,
	buildSentEmailBundle,
	plainTextForSend
} from '$lib/email-draft-review-actions';
import { flushDraftEdits } from '$lib/email-draft-save-queue';
import type { EmailDraftBundle } from '$lib/email-draft-bundle';
import type { EmailDraftRecord } from '$plugins/email-review-relay/types';

export function approvableDraftIds(
	selected: Set<string>,
	summaries: Record<string, { status: string } | undefined>
) {
	return [...selected].filter((id) => {
		const status = summaries[id]?.status;
		return status === 'pending' || status === 'failed';
	});
}

export type PreparedEmail = {
	id: string;
	reviewVersion: string;
	retry: boolean;
	bundle: EmailDraftBundle;
	text: string | null;
};

export async function prepareEmail(
	id: string,
	key: CryptoKey,
	signal: AbortSignal
): Promise<PreparedEmail> {
	await flushDraftEdits(id);
	const res = await fetch(`/api/sessions/${id}/email/review`, { signal, cache: 'no-store' });
	const result: { draft?: EmailDraftRecord; reviewVersion?: string; error?: string } =
		await res.json();
	const { draft, reviewVersion } = result;
	if (
		!res.ok ||
		!draft ||
		typeof reviewVersion !== 'string' ||
		!reviewVersion ||
		draft.session_id !== id ||
		(draft.status !== 'pending' && draft.status !== 'failed')
	) {
		throw new Error(result.error || 'This draft is no longer available for approval.');
	}
	const fields = await decryptEmailDraftFields(draft, key);
	if (!fields || (draft.encrypted_review && !fields.review)) {
		throw new Error('Could not decrypt this draft or its edits.');
	}
	const bundle = emailDraftDisplayFields(fields, draft.status);
	if (![bundle.to, bundle.from_email, bundle.subject, bundle.html].every((value) => value.trim())) {
		throw new Error('Open this draft to fill in missing fields.');
	}
	return {
		id,
		reviewVersion,
		retry: draft.status === 'failed',
		bundle,
		text: plainTextForSend(fields, bundle.html)
	};
}

export async function sendPreparedEmail(email: PreparedEmail, publicKeyJwk: JsonWebKey) {
	const init = await buildApproveRequestInit({
		sentBundle: buildSentEmailBundle(email.bundle, email.bundle.html),
		plainText: email.text,
		reviewVersion: email.reviewVersion,
		encryptionVersion: 'e2ee-v1',
		publicKeyJwk,
		encryptString
	});
	const unknown = 'Delivery unconfirmed. Check the session before retrying.';
	const res = await fetch(`/api/sessions/${email.id}/email/approve`, init).catch(() => {
		throw new Error(unknown);
	});
	const result = await res.json().catch(() => null);
	if (!res.ok || result?.draft?.status !== 'sent') throw new Error(result?.error || unknown);
}

// Bound requests and crypto work even for Select all. Failures stay local
// to one row, and a cancelled review stops pulling items from the queue.
export async function processDrafts<T>(
	items: T[],
	work: (item: T) => Promise<void>,
	onError: (item: T, message: string) => void,
	signal?: AbortSignal
) {
	let next = 0;
	async function worker() {
		while (!signal?.aborted && next < items.length) {
			const item = items[next++];
			try {
				await work(item);
			} catch (err) {
				if (!signal?.aborted)
					onError(item, err instanceof Error ? err.message : 'Could not process draft.');
			}
		}
	}
	await Promise.all(Array.from({ length: Math.min(3, items.length) }, worker));
}
