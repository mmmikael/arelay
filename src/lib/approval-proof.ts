/**
 * What a passkey signs when a user approves something. The browser and the server build the
 * same text from the approve request, so a signature covers exactly what is sent or paid.
 */

export type ApprovalTarget = {
	sessionId: string;
	/** The draft and its revision, or the payment request. */
	version: string;
};

/** Sent along with an approve request. */
export type ApprovalProof = {
	id: string;
	/** 32 random bytes in base64url. */
	salt: string;
	/** `{ salt, action }` encrypted to the user, for their history. */
	encrypted_details: unknown;
};

const encoder = new TextEncoder();

export function toBase64Url(bytes: Uint8Array): string {
	let binary = '';
	for (const byte of bytes) binary += String.fromCharCode(byte);
	return btoa(binary).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
}

async function sha256(value: string): Promise<Uint8Array<ArrayBuffer>> {
	return new Uint8Array(await crypto.subtle.digest('SHA-256', encoder.encode(value)));
}
const digest = async (value: string) => toBase64Url(await sha256(value));

const asText = (value: unknown): string | null => (typeof value === 'string' ? value : null);
/** Anything other than a list is signed as it is, so it can never pass for an empty list. */
const asList = (value: unknown): unknown => value ?? [];

/** Takes the body of an email approve request. Long parts are signed as hashes. */
export async function describeEmail(
	target: ApprovalTarget,
	body: Record<string, unknown>
): Promise<string> {
	const from = (body.from ?? {}) as Record<string, unknown>;
	const text = asText(body.text);
	return JSON.stringify({
		type: 'email',
		session: target.sessionId,
		version: target.version,
		to: body.to ?? null,
		cc: asList(body.cc),
		bcc: asList(body.bcc),
		from_email: from.email ?? null,
		from_name: from.name ?? null,
		subject: body.subject ?? null,
		html_sha256: await digest(asText(body.html) ?? ''),
		text_sha256: text === null ? null : await digest(text),
		attachments: await Promise.all(
			(Array.isArray(body.attachments) ? body.attachments : []).map(async (file) => ({
				filename: file?.filename ?? null,
				type: file?.type ?? null,
				content_id: file?.content_id ?? null,
				base64_sha256: await digest(asText(file?.content) ?? '')
			}))
		)
	});
}

/** Takes the body of a payment approve request. */
export function describeSpend(target: ApprovalTarget, body: Record<string, unknown>): string {
	return JSON.stringify({
		type: 'spend',
		session: target.sessionId,
		version: target.version,
		payee: body.payee ?? null,
		amount_minor: body.amount_minor ?? null,
		currency: body.currency ?? null,
		description: body.description ?? null
	});
}

/** Salted, because a payee and an amount are easy to guess. */
export const hashAction = (salt: string, action: string) => digest(`${salt}.${action}`);

/** Ties one signature to a user, one request to sign, and every action in it. */
export const approvalChallenge = (userId: string, nonce: string, hashes: string[]) =>
	sha256(JSON.stringify(['arelay-approval-v1', userId, nonce, hashes]));

export type StoredSignature = {
	nonce: string;
	hashes: string[];
	/** Base64url, as the browser made it. */
	client_data_json: string;
};

/**
 * Checks that a stored signature belongs to this action. The server checked the signature
 * itself when it was made; an export carries what is needed to check that again.
 */
export async function matchesSignature(
	userId: string,
	details: { salt: string; action: string },
	signature: StoredSignature
): Promise<boolean> {
	const hash = await hashAction(details.salt, details.action);
	if (!signature.hashes.includes(hash)) return false;
	const json = atob(signature.client_data_json.replace(/-/g, '+').replace(/_/g, '/'));
	const { challenge } = JSON.parse(json) as { challenge?: unknown };
	return (
		challenge === toBase64Url(await approvalChallenge(userId, signature.nonce, signature.hashes))
	);
}
