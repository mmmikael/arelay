import {
	generateAuthenticationOptions,
	type AuthenticatorTransportFuture
} from '@simplewebauthn/server';
import { json } from '@sveltejs/kit';
import type { RequestHandler } from './$types';
import { routeJsonError } from '$lib/server/api-error';
import { isHashList, MAX_HASHES, startApproval } from '$lib/server/approvals/signatures';
import { listPasskeysForUser } from '$lib/server/db';
import { getWebAuthnSettings } from '$lib/server/webauthn';

export const POST: RequestHandler = async ({ locals, request, url }) => {
	const userId = locals.user!.id;
	const body = (await request.json().catch(() => null)) as { hashes?: unknown } | null;
	if (!isHashList(body?.hashes)) {
		return routeJsonError(locals, 400, `hashes must list 1 to ${MAX_HASHES} different hashes`);
	}
	const { id, challenge } = await startApproval(userId, body.hashes);
	const passkeys = await listPasskeysForUser(userId);
	const options = await generateAuthenticationOptions({
		rpID: getWebAuthnSettings(url).rpID,
		challenge,
		userVerification: 'required',
		timeout: 60_000,
		allowCredentials: passkeys.map((passkey) => ({
			id: passkey.id,
			transports: passkey.transports as AuthenticatorTransportFuture[]
		}))
	});
	return json({ id, options });
};
