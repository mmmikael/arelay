import { preloadData } from '$app/navigation';
import { fetchAndDecryptArtifactBytes } from '$lib/artifact-bytes';
import { decryptEmailDraftFields } from '$lib/email-draft-decrypt';
import { decryptString, type EncryptedEnvelope } from '$lib/e2ee';
import { MAX_AUTO_OPEN_BYTES } from '$lib/portal/session-files';
import { decryptEncryptedSessionMeta } from '$lib/session-detail-decrypt';
import {
	forgetSessionDetailCache,
	getSessionDetailCache,
	mergeSessionDetailCache,
	resetSessionDetailCache,
	sessionDetailCacheKey,
	sessionDetailCacheVersion
} from '$lib/session-detail-cache';
import type { EmailDraftRecord } from '$plugins/email-review-relay/types';

const MAX_ARTIFACT_WARM_CONCURRENCY = 2;

type PrefetchArtifact = {
	id: string;
	encrypted_filename: EncryptedEnvelope | Record<string, unknown> | null;
	encrypted_content_type: EncryptedEnvelope | Record<string, unknown> | null;
	encrypted_payload: EncryptedEnvelope | Record<string, unknown> | null;
	size_bytes: number;
};

type PrefetchPageData = {
	session: {
		id: string;
		updated_at: string | Date;
		encrypted_title: EncryptedEnvelope | Record<string, unknown> | null;
		encrypted_summary: EncryptedEnvelope | Record<string, unknown> | null;
	};
	artifacts: PrefetchArtifact[];
	emailDraft?: EmailDraftRecord | null;
};

type Detail = ReturnType<typeof getSessionDetailCache>;
const inflight = new Map<string, { version: string; key: CryptoKey; promise: Promise<Detail> }>();
let intentSequence = 0;

export function forgetSessionPrefetch(id: string) {
	intentSequence++;
	inflight.delete(id);
	forgetSessionDetailCache(id);
}

export function resetSessionPrefetch() {
	intentSequence++;
	inflight.clear();
	resetSessionDetailCache();
}

// SvelteKit retains only the most recent route preload. Warm the intended
// destination, sharing both its route request and its decryption with the page.
export async function prefetchSessionOnIntent(id: string, key: CryptoKey | null) {
	const started = ++intentSequence;
	try {
		const result = await preloadData(`/portal/${id}`);
		if (!key || started !== intentSequence || result.type !== 'loaded' || result.status !== 200)
			return;
		const data = result.data as PrefetchPageData;
		if (data.session?.id === id) await loadSessionMetadata(data, key);
	} catch {
		// Navigation handles load errors and retries failed speculative work.
	}
}

export function loadSessionMetadata(data: PrefetchPageData, key: CryptoKey): Promise<Detail> {
	// Once a page starts decrypting, a late speculative response must
	// never supersede it, even for the same session with an older draft.
	intentSequence++;
	const { session, artifacts, emailDraft } = data;
	const cacheKey = sessionDetailCacheKey(session.updated_at, emailDraft?.updated_at);
	const version = sessionDetailCacheVersion(cacheKey);
	const existing = inflight.get(session.id);
	if (existing?.version === version && existing.key === key) return existing.promise;
	const cached = getSessionDetailCache(session.id, cacheKey);
	const encrypted = artifacts.filter((a) => a.encrypted_filename && a.encrypted_content_type);
	if (
		cached?.session &&
		(!emailDraft || cached.emailDraft) &&
		encrypted.every((a) => cached.artifacts[a.id])
	) {
		return Promise.resolve(cached);
	}

	async function decrypt() {
		const metadata = { ...cached?.artifacts };
		const [title, draft] = await Promise.all([
			cached?.session ??
				decryptEncryptedSessionMeta(session.encrypted_title, session.encrypted_summary, key),
			cached?.emailDraft ?? (emailDraft ? decryptEmailDraftFields(emailDraft, key) : null),
			Promise.all(
				encrypted.map(async (artifact) => {
					if (metadata[artifact.id]) return;
					try {
						const [filename, contentType] = await Promise.all([
							decryptString(artifact.encrypted_filename as EncryptedEnvelope, key),
							decryptString(artifact.encrypted_content_type as EncryptedEnvelope, key)
						]);
						metadata[artifact.id] = { filename, contentType };
					} catch (err) {
						console.error('[e2ee] artifact metadata decrypt failed:', err);
					}
				})
			)
		]);
		// A refresh, deletion or logout may have superseded this request.
		if (inflight.get(session.id)?.promise !== promise) return null;
		mergeSessionDetailCache(session.id, cacheKey, {
			session: title,
			emailDraft: draft,
			artifacts: metadata,
			artifactIds: artifacts.map((a) => a.id)
		});
		return getSessionDetailCache(session.id, cacheKey);
	}

	const promise: Promise<Detail> = decrypt().finally(() => {
		if (inflight.get(session.id)?.promise === promise) inflight.delete(session.id);
	});
	inflight.set(session.id, { version, key, promise });
	return promise;
}

export async function warmArtifactBytes(
	artifacts: PrefetchArtifact[],
	privateKey: CryptoKey,
	cancelled: () => boolean
) {
	const warmTargets = artifacts.filter(
		(artifact) => artifact.encrypted_payload && Number(artifact.size_bytes) <= MAX_AUTO_OPEN_BYTES
	);

	let index = 0;
	async function artifactWorker() {
		while (!cancelled() && index < warmTargets.length) {
			const artifact = warmTargets[index++];
			try {
				await fetchAndDecryptArtifactBytes(artifact, privateKey);
			} catch (err) {
				console.error('[prefetch] artifact bytes warm failed:', err);
			}
		}
	}

	const workers = Math.min(MAX_ARTIFACT_WARM_CONCURRENCY, warmTargets.length);
	if (workers > 0) {
		await Promise.all(Array.from({ length: workers }, () => artifactWorker()));
	}
}
