import { matchesSignature } from '$lib/approval-proof';
import { decryptString, type EncryptedEnvelope } from '$lib/e2ee';
import { parseRecipientInput } from '$lib/email-draft-review-actions';
import type { JsonObject } from '$lib/server/db';
import type { HistoryRow } from '$lib/server/approvals/history';
import { decryptReply } from '$lib/session-reply';

type Json<T> = { [K in keyof T]: T[K] extends Date ? string : T[K] };
export type HistoryJson = Json<HistoryRow>;

export type HistoryEntry = {
	sessionId: string;
	kind: HistoryRow['kind'];
	decision: string;
	/** ISO time. */
	date: string;
	agent: string | null;
	title: string | null;
	to?: string[];
	cc?: string[];
	bcc?: string[];
	from?: string;
	subject?: string;
	payee?: string;
	amountMinor?: number;
	currency?: string;
	description?: string;
	answer?: string;
	/** Null when the approval was not signed. */
	signature: null | {
		/** Whether the signature covers exactly this action. */
		matches: boolean;
		passkeyId: string;
		/** What was signed, and all that is needed to check it independently. */
		evidence: Record<string, unknown>;
	};
	/** Set when something could not be decrypted. */
	incomplete?: true;
};

const open = (value: JsonObject, key: CryptoKey) =>
	decryptString(value as unknown as EncryptedEnvelope, key);
const openOptional = async (value: JsonObject | null | undefined, key: CryptoKey) =>
	value ? open(value, key) : null;

/** `from_email` in a sent copy and in signed text, `from` in a request. */
const emailFields = (value: Record<string, unknown>) => ({
	to: [String(value.to)],
	cc: (value.cc as string[] | undefined) ?? [],
	bcc: (value.bcc as string[] | undefined) ?? [],
	from: String(value.from_email),
	subject: String(value.subject)
});
const spendFields = (value: Record<string, unknown>) => ({
	payee: String(value.payee),
	amountMinor: Number(value.amount_minor),
	currency: String(value.currency),
	description: String(value.description)
});

async function readAction(row: HistoryJson, signed: string | null, key: CryptoKey) {
	if (row.kind === 'reply') return {};
	const approved = signed ?? (await openOptional(row.encrypted_result, key));
	if (approved) {
		const value = JSON.parse(approved);
		return row.kind === 'email' ? emailFields(value) : spendFields(value);
	}
	const request = row.encrypted_request ?? {};
	const read = async (name: string) => (await openOptional(request[name], key)) ?? '';
	if (row.kind === 'email') {
		const [to, cc, bcc, from, subject] = await Promise.all(
			['to', 'cc', 'bcc', 'from', 'subject'].map(read)
		);
		return {
			to: [to],
			cc: parseRecipientInput(cc),
			bcc: parseRecipientInput(bcc),
			from,
			subject
		};
	}
	const [payee, amount, currency, description] = await Promise.all(
		['payee', 'amount', 'currency', 'description'].map(read)
	);
	return { payee, amountMinor: Number(amount), currency: currency.toLowerCase(), description };
}

export async function decryptEntry(
	row: HistoryJson,
	key: CryptoKey,
	userId: string
): Promise<HistoryEntry> {
	const entry: HistoryEntry = {
		sessionId: row.session_id,
		kind: row.kind,
		decision: row.decision,
		date: new Date(row.decided_at).toISOString(),
		agent: row.agent_name,
		title: null,
		signature: null
	};
	try {
		const proof = row.signature;
		let action: string | null = null;
		if (proof) {
			const { encrypted_details, ...stored } = proof;
			entry.signature = { matches: false, passkeyId: stored.credential_id, evidence: stored };
			const details = JSON.parse(await open(encrypted_details, key)) as {
				salt: string;
				action: string;
			};
			entry.signature.evidence = { user_id: userId, ...details, ...stored };
			const { session } = JSON.parse(details.action) as { session?: unknown };
			entry.signature.matches =
				session === row.session_id && (await matchesSignature(userId, details, stored));
			action = details.action;
		}
		entry.title = await openOptional(row.encrypted_title, key);
		Object.assign(entry, await readAction(row, action, key));
		if (row.encrypted_reply) {
			const { choice, text } = await decryptReply(row.encrypted_reply, key);
			entry.answer = [choice, text].filter(Boolean).join('\n');
		}
	} catch {
		entry.incomplete = true;
	}
	return entry;
}

export async function fetchHistory(
	cursor: string | null,
	key: CryptoKey,
	userId: string
): Promise<{ entries: HistoryEntry[]; next: string | null }> {
	const query = cursor ? `?cursor=${encodeURIComponent(cursor)}` : '';
	const res = await fetch(`/api/approvals/history${query}`, { cache: 'no-store' });
	if (!res.ok) throw new Error('Could not load your history.');
	const { rows, next } = (await res.json()) as { rows: HistoryJson[]; next: string | null };
	return {
		entries: await Promise.all(rows.map((row) => decryptEntry(row, key, userId))),
		next
	};
}

const SIGNED = (entry: HistoryEntry) =>
	!entry.signature ? 'no' : entry.signature.matches ? 'yes' : 'does not match';

const COLUMNS: Array<[string, (entry: HistoryEntry) => string | number | null | undefined]> = [
	['date', (entry) => entry.date],
	['type', (entry) => entry.kind],
	['decision', (entry) => entry.decision],
	['agent', (entry) => entry.agent],
	['title', (entry) => entry.title],
	['to', (entry) => entry.to?.join(', ')],
	['cc', (entry) => entry.cc?.join(', ')],
	['bcc', (entry) => entry.bcc?.join(', ')],
	['from', (entry) => entry.from],
	['subject', (entry) => entry.subject],
	['payee', (entry) => entry.payee],
	['amount_minor', (entry) => entry.amountMinor],
	['currency', (entry) => entry.currency],
	['description', (entry) => entry.description],
	['answer', (entry) => entry.answer],
	['signed', SIGNED],
	['passkey_id', (entry) => entry.signature?.passkeyId],
	['session_id', (entry) => entry.sessionId]
];

/** Agents write much of this text, so it must not run as a formula in a spreadsheet. */
function csvCell(value: string | number | null | undefined): string {
	if (typeof value === 'number') return String(value);
	const text = /^[\s]*[=+\-@]|^[\t\r]/.test(value ?? '') ? `'${value}` : (value ?? '');
	return /[",\r\n]/.test(text) ? `"${text.replaceAll('"', '""')}"` : text;
}

export function toCsv(entries: HistoryEntry[]): string {
	const lines = [
		COLUMNS.map(([name]) => name),
		...entries.map((entry) => COLUMNS.map(([, read]) => csvCell(read(entry))))
	];
	return lines.map((cells) => cells.join(',')).join('\r\n') + '\r\n';
}

export const toJson = (entries: HistoryEntry[]) =>
	JSON.stringify({ format: 'arelay-approval-history-v1', entries }, null, 2) + '\n';
