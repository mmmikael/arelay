// Keeps the unlocked private key in this browser for a limited time, so a refresh or a
// new tab does not ask for the passkey again. The stored copy is non-extractable: page
// code can decrypt with it but cannot read it out. It never leaves the browser.

const DURATION_KEY = 'agentRelay:stayUnlockedMs';
const LOCKED_KEY = 'agentRelay:locked';
const DB_NAME = 'agentRelay';
const STORE = 'unlockedKey';
const RECORD_ID = 'current';
const CHANNEL = 'agentRelay:lock';
const TAB_ID = Math.random().toString(36).slice(2);

const HOUR = 60 * 60 * 1000;

export const STAY_UNLOCKED_OPTIONS = [
	{ ms: 0, label: 'Until I refresh or close the tab' },
	{ ms: HOUR, label: '1 hour' },
	{ ms: 12 * HOUR, label: '12 hours' },
	{ ms: 24 * HOUR, label: '24 hours' },
	{ ms: 7 * 24 * HOUR, label: '7 days' }
] as const;

export const DEFAULT_STAY_UNLOCKED_MS = 12 * HOUR;

type KeyOwner = { userId: string; publicKeyJwk: JsonWebKey };

export type RememberedKey = {
	userId: string;
	publicKey: string;
	privateKey: CryptoKey;
	unlockedAt: number;
};

function publicKeyId(jwk: JsonWebKey): string {
	return `${jwk.x}.${jwk.y}`;
}

export function getStayUnlockedMs(): number {
	try {
		const raw = localStorage.getItem(DURATION_KEY);
		const match = STAY_UNLOCKED_OPTIONS.find((option) => String(option.ms) === raw);
		return match?.ms ?? DEFAULT_STAY_UNLOCKED_MS;
	} catch {
		return DEFAULT_STAY_UNLOCKED_MS;
	}
}

export function setStayUnlockedMs(ms: number): void {
	try {
		localStorage.setItem(DURATION_KEY, String(ms));
	} catch {
		/* private mode / blocked storage */
	}
}

export function isStayUnlockedSetting(event: StorageEvent): boolean {
	return event.key === DURATION_KEY;
}

/** Locked on purpose: do not prompt for the passkey until the user asks to unlock. */
export function isManuallyLocked(): boolean {
	try {
		return localStorage.getItem(LOCKED_KEY) === '1';
	} catch {
		return false;
	}
}

function setManuallyLocked(locked: boolean): void {
	try {
		if (locked) localStorage.setItem(LOCKED_KEY, '1');
		else localStorage.removeItem(LOCKED_KEY);
	} catch {
		/* private mode / blocked storage */
	}
}

/** When an unlock runs out, or null when it lasts as long as the page. */
export function unlockExpiresAt(unlockedAt: number, durationMs: number): number | null {
	return durationMs > 0 ? unlockedAt + durationMs : null;
}

export function isRememberedKeyUsable(
	record: RememberedKey,
	owner: KeyOwner,
	durationMs: number,
	now: number
): boolean {
	return (
		record.userId === owner.userId &&
		record.publicKey === publicKeyId(owner.publicKeyJwk) &&
		// A clock that moved backwards must not extend the unlock.
		now >= record.unlockedAt &&
		now < record.unlockedAt + durationMs
	);
}

async function withStore<T>(
	mode: IDBTransactionMode,
	run: (store: IDBObjectStore) => IDBRequest<T>
): Promise<T> {
	const db = await new Promise<IDBDatabase>((resolve, reject) => {
		const request = indexedDB.open(DB_NAME, 1);
		request.onupgradeneeded = () => request.result.createObjectStore(STORE);
		request.onsuccess = () => resolve(request.result);
		request.onerror = () => reject(request.error);
	});
	try {
		return await new Promise<T>((resolve, reject) => {
			const transaction = db.transaction(STORE, mode);
			const request = run(transaction.objectStore(STORE));
			transaction.oncomplete = () => resolve(request.result);
			transaction.onabort = () => reject(transaction.error);
			transaction.onerror = () => reject(transaction.error);
		});
	} finally {
		db.close();
	}
}

async function nonExtractable(privateKey: CryptoKey): Promise<CryptoKey> {
	if (!privateKey.extractable) return privateKey;
	return crypto.subtle.importKey(
		'jwk',
		{ ...(await crypto.subtle.exportKey('jwk', privateKey)), ext: false },
		{ name: 'ECDH', namedCurve: 'P-256' },
		false,
		['deriveKey']
	);
}

/** Store the key if the setting allows it. Without storage, unlocking works as before. */
export async function rememberKey(
	owner: KeyOwner,
	privateKey: CryptoKey,
	unlockedAt: number
): Promise<void> {
	setManuallyLocked(false);
	try {
		if (getStayUnlockedMs() === 0) {
			await withStore('readwrite', (store) => store.delete(RECORD_ID));
			return;
		}
		const record: RememberedKey = {
			userId: owner.userId,
			publicKey: publicKeyId(owner.publicKeyJwk),
			privateKey: await nonExtractable(privateKey),
			unlockedAt
		};
		// Locked or signed out while the copy was being made.
		if (isManuallyLocked()) return;
		await withStore('readwrite', (store) => store.put(record, RECORD_ID));
	} catch (err) {
		console.warn('[e2ee] could not keep the relay unlocked in this browser:', err);
	}
}

export async function recallKey(owner: KeyOwner): Promise<RememberedKey | null> {
	try {
		const record = await withStore<RememberedKey | undefined>('readonly', (store) =>
			store.get(RECORD_ID)
		);
		if (!record) return null;
		if (
			!isManuallyLocked() &&
			isRememberedKeyUsable(record, owner, getStayUnlockedMs(), Date.now())
		) {
			return record;
		}
		await withStore('readwrite', (store) => store.delete(RECORD_ID));
	} catch {
		/* storage unavailable: ask for the passkey */
	}
	return null;
}

async function forgetKey(): Promise<void> {
	try {
		await withStore('readwrite', (store) => store.delete(RECORD_ID));
	} catch (err) {
		console.warn('[e2ee] could not delete the stored key:', err);
	}
}

function tellOtherTabs(): void {
	if (typeof BroadcastChannel === 'undefined') return;
	const channel = new BroadcastChannel(CHANNEL);
	channel.postMessage(TAB_ID);
	channel.close();
}

/** Delete the stored key and lock every open tab. */
export async function lockKey(): Promise<void> {
	setManuallyLocked(true);
	await forgetKey();
	tellOtherTabs();
}

/** The session is over: delete the key, and let the next sign-in unlock normally. */
export async function forgetKeyOnSignOut(): Promise<void> {
	await forgetKey();
	setManuallyLocked(false);
	tellOtherTabs();
}

/** Delete a key left behind by a session that ended while the portal was closed. */
export async function forgetKeyIfSignedOut(): Promise<void> {
	try {
		const stored = await withStore('readonly', (store) => store.count(RECORD_ID));
		if (stored && (await fetch('/api/inbox/version')).status === 401) await forgetKeyOnSignOut();
	} catch {
		/* storage or network unavailable: the next visit tries again */
	}
}

export function onLockedElsewhere(callback: () => void): () => void {
	if (typeof BroadcastChannel === 'undefined') return () => {};
	const channel = new BroadcastChannel(CHANNEL);
	channel.onmessage = (event) => {
		if (event.data !== TAB_ID) callback();
	};
	return () => channel.close();
}
