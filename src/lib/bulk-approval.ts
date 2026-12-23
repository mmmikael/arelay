import { describeEmail, describeSpend, type ApprovalProof } from '$lib/approval-proof';
import type { EmailAction, SpendAction } from '$lib/approval-rules';
import { decryptString, encryptString, type EncryptedEnvelope } from '$lib/e2ee';
import { decryptEmailDraftFields, emailDraftDisplayFields } from '$lib/email-draft-decrypt';
import {
	buildApproveFields,
	buildApproveRequestInit,
	buildSentEmailBundle,
	plainTextForSend
} from '$lib/email-draft-review-actions';
import { flushDraftEdits } from '$lib/email-draft-save-queue';
import type { EmailDraftBundle } from '$lib/email-draft-bundle';
import type { JsonObject } from '$lib/server/db';
import type { SpendForApproval } from '$plugins/spend-review-relay/server';
import type { EmailDraftRecord } from '$plugins/email-review-relay/types';

/** Of the selected sessions, the emails or payments that can be approved now. */
export function approvableIds(
	selected: Set<string>,
	summaries: Record<string, { status: string } | undefined>
) {
	return [...selected].filter((id) => {
		const status = summaries[id]?.status;
		return status === 'pending' || status === 'failed';
	});
}

export type PreparedEmail = {
	kind: 'email';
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
		kind: 'email',
		id,
		reviewVersion,
		retry: draft.status === 'failed',
		bundle,
		text: plainTextForSend(fields, bundle.html)
	};
}

export async function sendPreparedEmail(
	email: PreparedEmail,
	publicKeyJwk: JsonWebKey,
	approval?: ApprovalProof
) {
	const init = await buildApproveRequestInit({
		sentBundle: buildSentEmailBundle(email.bundle, email.bundle.html),
		plainText: email.text,
		reviewVersion: email.reviewVersion,
		encryptionVersion: 'e2ee-v1',
		publicKeyJwk,
		encryptString,
		approval
	});
	const unknown = 'Delivery unconfirmed. Check the session before retrying.';
	const res = await fetch(`/api/sessions/${email.id}/email/approve`, init).catch(() => {
		throw new Error(unknown);
	});
	const result = await res.json().catch(() => null);
	if (!res.ok || result?.draft?.status !== 'sent') throw new Error(result?.error || unknown);
}

export type PreparedSpend = {
	kind: 'spend';
	id: string;
	requestId: string;
	agentTokenId: string | null;
	retry: boolean;
	payee: string;
	amountMinor: number;
	currency: string;
	description: string;
};

export type PreparedItem = PreparedEmail | PreparedSpend;

export type SpendList = {
	open: PreparedSpend[];
	/** Approved in the last 24 hours. */
	recent: SpendAction[];
};

const read = (value: JsonObject, key: CryptoKey) =>
	decryptString(value as unknown as EncryptedEnvelope, key);

async function decryptSpend(row: SpendForApproval, key: CryptoKey): Promise<PreparedSpend> {
	const base = {
		kind: 'spend' as const,
		id: row.session_id,
		requestId: row.id,
		agentTokenId: row.agent_token_id,
		retry: row.status === 'failed'
	};
	// The receipt holds what was approved, which may differ from what the agent asked for.
	if (row.encrypted_receipt && row.status !== 'pending' && row.status !== 'failed') {
		const receipt = JSON.parse(await read(row.encrypted_receipt, key));
		return {
			...base,
			payee: receipt.payee,
			amountMinor: receipt.amount_minor,
			currency: receipt.currency,
			description: receipt.description
		};
	}
	const [payee, amount, currency, description] = await Promise.all([
		read(row.encrypted_payee, key),
		read(row.encrypted_amount, key),
		read(row.encrypted_currency, key),
		read(row.encrypted_description, key)
	]);
	return {
		...base,
		payee: payee.trim(),
		amountMinor: Number(amount),
		currency: currency.trim().toLowerCase(),
		description: description.trim()
	};
}

/** Fails as a whole when an approved payment cannot be read: its daily total would be wrong. */
export async function loadSpend(key: CryptoKey, signal?: AbortSignal): Promise<SpendList> {
	const res = await fetch('/api/approvals/spend', { signal, cache: 'no-store' });
	if (!res.ok) throw new Error('Could not load payments.');
	const rows: { open: SpendForApproval[]; recent: SpendForApproval[] } = await res.json();
	const [open, recent] = await Promise.all([
		// One that cannot be read is left for the user to open.
		Promise.all(rows.open.map((row) => decryptSpend(row, key).catch(() => null))),
		Promise.all(rows.recent.map((row) => decryptSpend(row, key)))
	]);
	return { open: open.filter((item) => item !== null), recent };
}

export function assertPayable(item: PreparedSpend | undefined): PreparedSpend {
	if (!item) throw new Error('This payment is no longer available for approval.');
	if (!item.payee || !item.description || !Number.isSafeInteger(item.amountMinor)) {
		throw new Error('Open this payment to check its details.');
	}
	return item;
}

const spendFields = (item: PreparedSpend) => ({
	payee: item.payee,
	amount_minor: item.amountMinor,
	currency: item.currency,
	description: item.description
});

/** The text a passkey signs for this item. */
export async function describeItem(item: PreparedItem): Promise<string> {
	if (item.kind === 'spend') {
		return describeSpend({ sessionId: item.id, version: item.requestId }, spendFields(item));
	}
	return describeEmail(
		{ sessionId: item.id, version: item.reviewVersion },
		buildApproveFields({
			sentBundle: buildSentEmailBundle(item.bundle, item.bundle.html),
			plainText: item.text
		})
	);
}

export async function sendPreparedSpend(
	item: PreparedSpend,
	publicKeyJwk: JsonWebKey,
	approval: ApprovalProof
) {
	const fields = spendFields(item);
	const encrypted_receipt = await encryptString(JSON.stringify(fields), publicKeyJwk);
	const unknown = 'Payment unconfirmed. Check the session before retrying.';
	const res = await fetch(`/api/sessions/${item.id}/spend/approve`, {
		method: 'POST',
		headers: { 'Content-Type': 'application/json' },
		body: JSON.stringify({ ...fields, encrypted_receipt, approval })
	}).catch(() => {
		throw new Error(unknown);
	});
	const result = await res.json().catch(() => null);
	if (!res.ok || result?.request?.status !== 'paid') throw new Error(result?.error || unknown);
}

/** What the rules look at. */
export function toAction(
	item: PreparedItem,
	agentTokenId: string | null
): SpendAction | EmailAction {
	if (item.kind === 'spend') return { ...item, agentTokenId };
	const { to, cc, bcc } = item.bundle;
	return { kind: 'email', agentTokenId, recipients: [to, ...cc, ...bcc] };
}

// Bound requests and crypto work even for Select all. Failures stay local
// to one row, and a cancelled review stops pulling items from the queue.
export async function processItems<T>(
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
					onError(item, err instanceof Error ? err.message : 'Could not process this item.');
			}
		}
	}
	await Promise.all(Array.from({ length: Math.min(3, items.length) }, worker));
}
