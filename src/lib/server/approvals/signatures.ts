import { randomBytes } from 'node:crypto';
import {
	verifyAuthenticationResponse,
	type AuthenticationResponseJSON
} from '@simplewebauthn/server';
import { approvalChallenge, hashAction, toBase64Url } from '$lib/approval-proof';
import { isEncryptedEnvelope } from '$lib/e2ee-envelope';
import { listCredentialsForUser, updateWebAuthnCredentialCounter, type JsonObject } from '../db';
import { getDb } from '../db-connection';

const SIGN_MINUTES = 5;
/** Long enough to work through a large batch. */
const USE_MINUTES = 15;
const HASH = /^[A-Za-z0-9_-]{43}$/;
const UUID = /^[0-9a-f]{8}(-[0-9a-f]{4}){3}-[0-9a-f]{12}$/i;
/** Recipients, subject and hashes of one action. */
const MAX_DETAILS_LENGTH = 64 * 1024;
export const MAX_HASHES = 100;

export function isHashList(value: unknown): value is string[] {
	return (
		Array.isArray(value) &&
		value.length > 0 &&
		value.length <= MAX_HASHES &&
		new Set(value).size === value.length &&
		value.every((hash) => typeof hash === 'string' && HASH.test(hash))
	);
}

export async function startApproval(
	userId: string,
	hashes: string[]
): Promise<{ id: string; challenge: Uint8Array<ArrayBuffer> }> {
	const db = getDb();
	const id = crypto.randomUUID();
	const nonce = toBase64Url(randomBytes(32));
	await db`
		DELETE FROM approvals
		WHERE user_id = ${userId} AND signed_at IS NULL AND created_at < NOW() - INTERVAL '1 hour'
	`;
	await db`
		INSERT INTO approvals (id, user_id, nonce, hashes)
		VALUES (${id}, ${userId}, ${nonce}, ${hashes})
	`;
	return { id, challenge: await approvalChallenge(userId, nonce, hashes) };
}

export async function signApproval(input: {
	id: string;
	userId: string;
	response: AuthenticationResponseJSON | null;
	rpID: string;
	origin: string;
}): Promise<boolean> {
	const { id, userId, response } = input;
	if (!UUID.test(id) || !response) return false;
	const db = getDb();
	const [approval] = await db<Array<{ nonce: string; hashes: string[] }>>`
		SELECT nonce, hashes FROM approvals
		WHERE id = ${id}
			AND user_id = ${userId}
			AND signed_at IS NULL
			AND created_at > NOW() - make_interval(mins => ${SIGN_MINUTES})
	`;
	const credential = (await listCredentialsForUser(userId)).find((row) => row.id === response.id);
	if (!approval || !credential) return false;

	const verification = await verifyAuthenticationResponse({
		response,
		expectedChallenge: toBase64Url(
			await approvalChallenge(userId, approval.nonce, approval.hashes)
		),
		expectedOrigin: input.origin,
		expectedRPID: input.rpID,
		requireUserVerification: true,
		credential: {
			id: credential.id,
			publicKey: new Uint8Array(credential.public_key),
			counter: Number(credential.counter)
		}
	}).catch(() => null);
	if (!verification?.verified) return false;
	await updateWebAuthnCredentialCounter(credential.id, verification.authenticationInfo.newCounter);

	const { authenticatorData, clientDataJSON, signature } = response.response;
	// The public key is copied: the signature stays checkable after the passkey is removed.
	const rows = await db`
		UPDATE approvals
		SET signed_at = NOW(),
			credential_id = ${credential.id},
			public_key = ${credential.public_key},
			authenticator_data = ${authenticatorData},
			client_data_json = ${clientDataJSON},
			signature = ${signature}
		WHERE id = ${id} AND signed_at IS NULL
		RETURNING id
	`;
	return rows.length > 0;
}

type ParsedProof = { id: string; salt: string; encryptedDetails: JsonObject };

/** Null when the request carries no valid proof. */
export function parseProof(value: unknown): ParsedProof | null {
	if (!value || typeof value !== 'object') return null;
	const { id, salt, encrypted_details: details } = value as Record<string, unknown>;
	if (typeof id !== 'string' || !UUID.test(id)) return null;
	if (typeof salt !== 'string' || !HASH.test(salt)) return null;
	if (!isEncryptedEnvelope(details, MAX_DETAILS_LENGTH)) return null;
	return { id, salt, encryptedDetails: details };
}

/**
 * Accepts a signature for exactly this action, once. A request that fails afterwards needs
 * a new signature.
 */
export async function useApproval(input: {
	userId: string;
	sessionId: string;
	proof: ParsedProof;
	action: string;
}): Promise<boolean> {
	const { userId, sessionId, proof, action } = input;
	const hash = await hashAction(proof.salt, action);
	const db = getDb();
	const rows = await db`
		INSERT INTO approval_uses (approval_id, hash, session_id, encrypted_details)
		SELECT id, ${hash}, ${sessionId}, ${db.json(proof.encryptedDetails)}
		FROM approvals
		WHERE id = ${proof.id}
			AND user_id = ${userId}
			AND ${hash} = ANY(hashes)
			AND signed_at > NOW() - make_interval(mins => ${USE_MINUTES})
		ON CONFLICT DO NOTHING
		RETURNING approval_id
	`;
	return rows.length > 0;
}

export const SIGNATURE_REQUIRED =
	'Confirm this with your passkey. Reload the page if it does not ask for it.';
export const SIGNATURE_INVALID =
	'Your passkey confirmation does not match this request or was already used. Approve it again.';

/** Null when the action may go ahead. */
export async function checkSignature(input: {
	userId: string;
	sessionId: string;
	body: unknown;
	action: string;
	required: boolean;
}): Promise<string | null> {
	const value = (input.body as { approval?: unknown } | null)?.approval;
	if (value === undefined && !input.required) return null;
	const proof = parseProof(value);
	if (!proof) return value === undefined ? SIGNATURE_REQUIRED : SIGNATURE_INVALID;
	return (await useApproval({ ...input, proof })) ? null : SIGNATURE_INVALID;
}
