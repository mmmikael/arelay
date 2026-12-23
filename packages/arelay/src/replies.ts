import { decryptString, type EncryptedEnvelope, type JsonWebKey } from '@arelay/core';
import type { webcrypto } from 'node:crypto';
import { chmod, mkdir, readdir, readFile, rm, stat, writeFile } from 'node:fs/promises';
import { homedir } from 'node:os';
import { join } from 'node:path';

const MAX_AGE_MS = 30 * 24 * 60 * 60 * 1000;
const SESSION_ID = /^[0-9a-z-]{1,64}$/i;

export type Reply = {
	/** One of the suggested answers, when the human picked one. */
	choice?: string;
	text?: string;
};

export type ReplyKeyPair = { publicJwk: JsonWebKey; privateJwk: JsonWebKey };

/** A key pair for one request. The private half never leaves this machine. */
export async function createReplyKeyPair(): Promise<ReplyKeyPair> {
	const pair = await globalThis.crypto.subtle.generateKey(
		{ name: 'ECDH', namedCurve: 'P-256' },
		true,
		['deriveKey']
	);
	const [publicJwk, privateJwk] = await Promise.all([
		globalThis.crypto.subtle.exportKey('jwk', pair.publicKey),
		globalThis.crypto.subtle.exportKey('jwk', pair.privateKey)
	]);
	return { publicJwk, privateJwk };
}

export async function decryptReply(
	envelope: EncryptedEnvelope,
	privateJwk: JsonWebKey
): Promise<Reply> {
	const key = (await globalThis.crypto.subtle.importKey(
		'jwk',
		privateJwk,
		{ name: 'ECDH', namedCurve: 'P-256' },
		false,
		['deriveKey']
	)) as webcrypto.CryptoKey;
	const { choice, text } = JSON.parse(await decryptString(envelope, key)) as Record<
		string,
		unknown
	>;
	return {
		...(typeof choice === 'string' ? { choice } : {}),
		...(typeof text === 'string' ? { text } : {})
	};
}

export interface ReplyKeyStore {
	/** Resolves to false when the key could not be kept beyond this process. */
	save(sessionId: string, privateJwk: JsonWebKey): Promise<boolean>;
	load(sessionId: string): Promise<JsonWebKey | null>;
}

export class MemoryReplyKeyStore implements ReplyKeyStore {
	#keys = new Map<string, JsonWebKey>();

	async save(sessionId: string, privateJwk: JsonWebKey): Promise<boolean> {
		this.#keys.set(sessionId, privateJwk);
		return false;
	}
	async load(sessionId: string): Promise<JsonWebKey | null> {
		return this.#keys.get(sessionId) ?? null;
	}
}

/** Where private reply keys live: $ARELAY_STATE_DIR, or ~/.config/arelay. */
export function stateDir(env: NodeJS.ProcessEnv = process.env): string {
	return env.ARELAY_STATE_DIR || join(env.XDG_CONFIG_HOME || join(homedir(), '.config'), 'arelay');
}

/**
 * One owner-only file per request, so a later process can still read the reply. Files are
 * deleted after 30 days.
 */
export class FileReplyKeyStore implements ReplyKeyStore {
	readonly dir: string;
	#memory = new MemoryReplyKeyStore();

	constructor(env: NodeJS.ProcessEnv = process.env) {
		this.dir = join(stateDir(env), 'replies');
	}

	#path(sessionId: string): string {
		if (!SESSION_ID.test(sessionId)) throw new Error('Not a valid session id.');
		return join(this.dir, `${sessionId}.json`);
	}

	async save(sessionId: string, privateJwk: JsonWebKey): Promise<boolean> {
		await this.#memory.save(sessionId, privateJwk);
		const path = this.#path(sessionId);
		try {
			await mkdir(this.dir, { recursive: true, mode: 0o700 });
			await chmod(this.dir, 0o700);
			await writeFile(path, JSON.stringify(privateJwk), { mode: 0o600, flag: 'wx' });
			await this.#removeOld();
			return true;
		} catch {
			// A read-only container: this process can still read the reply.
			return false;
		}
	}

	async load(sessionId: string): Promise<JsonWebKey | null> {
		const kept = await this.#memory.load(sessionId);
		if (kept) return kept;
		try {
			return JSON.parse(await readFile(this.#path(sessionId), 'utf8')) as JsonWebKey;
		} catch {
			return null;
		}
	}

	async #removeOld(): Promise<void> {
		const limit = Date.now() - MAX_AGE_MS;
		for (const name of await readdir(this.dir)) {
			if (!name.endsWith('.json')) continue;
			const path = join(this.dir, name);
			const info = await stat(path).catch(() => null);
			if (info && info.mtimeMs < limit) await rm(path, { force: true });
		}
	}
}
