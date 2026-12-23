import { startAuthentication } from '@simplewebauthn/browser';
import { hashAction, toBase64Url, type ApprovalProof } from '$lib/approval-proof';
import { encryptString } from '$lib/e2ee';

export const MAX_SIGNED_TOGETHER = 100;

async function post(url: string, body: unknown) {
	const res = await fetch(url, {
		method: 'POST',
		headers: { 'content-type': 'application/json' },
		body: JSON.stringify(body)
	});
	const result = await res.json().catch(() => null);
	if (!res.ok) throw new Error(result?.error || 'Could not confirm with your passkey.');
	return result;
}

/** One passkey prompt for all these actions. Returns one proof for each, in the same order. */
export async function signApprovals(
	actions: string[],
	publicKeyJwk: JsonWebKey
): Promise<ApprovalProof[]> {
	if (actions.length > MAX_SIGNED_TOGETHER) {
		throw new Error(`Approve at most ${MAX_SIGNED_TOGETHER} at a time.`);
	}
	const salted = actions.map((action) => ({
		salt: toBase64Url(crypto.getRandomValues(new Uint8Array(32))),
		action
	}));
	const hashes = await Promise.all(salted.map(({ salt, action }) => hashAction(salt, action)));
	const { id, options } = await post('/api/approvals/challenge', { hashes });
	const assertion = await startAuthentication({ optionsJSON: options }).catch((err) => {
		throw new Error(
			err?.name === 'NotAllowedError'
				? 'Not confirmed with your passkey.'
				: 'Your passkey did not respond. Try again.'
		);
	});
	await post(`/api/approvals/${id}/sign`, assertion);
	return Promise.all(
		salted.map(async ({ salt, action }) => ({
			id,
			salt,
			encrypted_details: await encryptString(JSON.stringify({ salt, action }), publicKeyJwk)
		}))
	);
}
