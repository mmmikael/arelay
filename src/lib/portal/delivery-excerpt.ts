import { fetchAndDecryptArtifactBytes, type ArtifactBytesSource } from '$lib/artifact-bytes';
import { decryptString, type EncryptedEnvelope } from '$lib/e2ee';
import { decryptEmailCard, type EmailCardSource } from '$lib/portal/email-excerpt';
import type { Token, Tokens } from 'marked';

const MAX_EXCERPT_LENGTH = 180;
/** Long enough to read as a sentence; shorter openings are joined with what follows. */
const MIN_EXCERPT_LENGTH = 60;
const MAX_SOURCE_BYTES = 512 * 1024;
const MAX_PARSED_CHARS = 20_000;
/** Files looked at per session, which also bounds the names listed when none has text. */
const MAX_FILES = 5;

const PLACEHOLDER_SUMMARY = /^(encrypted artifact upload|uploaded via reference e2ee script)\.?$/i;

/** True when the agent sent no summary, or only an upload script's default. */
export function isPlaceholderSummary(summary: string | null): boolean {
	return !summary?.trim() || PLACEHOLDER_SUMMARY.test(summary.trim());
}

function shorten(text: string): string {
	if (text.length <= MAX_EXCERPT_LENGTH) return text;
	const cut = text.slice(0, MAX_EXCERPT_LENGTH);
	return `${cut.slice(0, cut.lastIndexOf(' ') > 0 ? cut.lastIndexOf(' ') : undefined)}…`;
}

/** The visible text of a parsed Markdown token, without images or raw HTML. */
function tokenText(token: Token): string {
	switch (token.type) {
		case 'html':
		case 'image':
			return '';
		case 'br':
			return ' ';
		case 'list':
			return (token as Tokens.List).items.map(tokenText).join(' · ');
		default:
			return 'tokens' in token && token.tokens
				? token.tokens.map(tokenText).join('')
				: 'text' in token
					? String(token.text)
					: '';
	}
}

/** The opening text of a Markdown document as one plain line, or null when it has none. */
export async function markdownExcerpt(markdown: string): Promise<string | null> {
	// Loaded on demand, like the document view does, to keep it out of the portal bundle.
	const { marked } = await import('marked');
	const body = markdown
		.slice(0, MAX_PARSED_CHARS)
		.replace(/^\s*---\r?\n[\s\S]*?\n---(?:\r?\n|$)/, '');

	let excerpt = '';
	for (const token of marked.lexer(body)) {
		if (!['paragraph', 'list', 'blockquote', 'text'].includes(token.type)) continue;
		excerpt = `${excerpt} ${tokenText(token)}`.replace(/\s+/g, ' ').trim();
		if (excerpt.length >= MIN_EXCERPT_LENGTH) break;
	}
	return excerpt ? shorten(excerpt) : null;
}

/** The first paragraph of an HTML document. Parsing this way runs and loads nothing. */
function htmlExcerpt(html: string): string | null {
	const page = new DOMParser().parseFromString(html, 'text/html');
	const paragraphs = [...page.querySelectorAll('p')].map((p) =>
		(p.textContent ?? '').replace(/\s+/g, ' ').trim()
	);
	const text = paragraphs.find((p) => p.length >= MIN_EXCERPT_LENGTH) ?? paragraphs.find(Boolean);
	return text ? shorten(text) : null;
}

type Artifact = ArtifactBytesSource & {
	size_bytes: number | string;
	encrypted_filename: EncryptedEnvelope | null;
};

export type Excerpt = { text: string | null; recipient?: string };

/** What to show for an email, or for a delivery without a summary. */
async function loadExcerpt(sessionId: string, privateKey: CryptoKey): Promise<Excerpt | null> {
	const response = await fetch(`/api/sessions/${sessionId}`);
	if (!response.ok) throw new Error(`Could not load session: ${response.status}`);
	const { artifacts, emailCard } = (await response.json()) as {
		artifacts: Artifact[];
		emailCard?: EmailCardSource | null;
	};
	if (emailCard) {
		const email = await decryptEmailCard(emailCard, privateKey);
		return email && { ...email, text: email.text && shorten(email.text) };
	}
	return { text: await artifactsExcerpt(artifacts, privateKey) };
}

/** The opening text of the first readable file, else the file names. */
async function artifactsExcerpt(
	artifacts: Artifact[],
	privateKey: CryptoKey
): Promise<string | null> {
	const names: string[] = [];
	for (const artifact of artifacts.slice(0, MAX_FILES)) {
		if (!artifact.encrypted_filename) continue;
		const filename = await decryptString(artifact.encrypted_filename, privateKey).catch(() => null);
		if (!filename) continue;
		names.push(filename);

		const isHtml = /\.html?$/i.test(filename);
		if (!isHtml && !/\.(md|markdown|txt)$/i.test(filename)) continue;
		if (Number(artifact.size_bytes) > MAX_SOURCE_BYTES) continue;
		const text = new TextDecoder().decode(await fetchAndDecryptArtifactBytes(artifact, privateKey));
		const excerpt = isHtml ? htmlExcerpt(text) : await markdownExcerpt(text);
		if (excerpt) return excerpt;
	}
	return names.join(', ') || null;
}

const MAX_CONCURRENT_LOADS = 2;

export type ExcerptRequest = { sessionId: string; key: string };

/**
 * Loads excerpts for the sessions on screen, a few at a time. Each request replaces the
 * queue, so scrolling past a session does not load it. A failed load is reported as null.
 */
export function createExcerptLoader(
	onLoaded: (request: ExcerptRequest, excerpt: Excerpt | null) => void,
	load = loadExcerpt
) {
	const started = new Set<string>();
	let queue: ExcerptRequest[] = [];
	let active = 0;

	function next(privateKey: CryptoKey) {
		while (active < MAX_CONCURRENT_LOADS) {
			const request = queue.shift();
			if (!request) return;
			if (started.has(request.key)) continue;
			started.add(request.key);
			active++;
			void load(request.sessionId, privateKey)
				.catch((err) => {
					console.error('[excerpt] load failed:', err);
					return null;
				})
				.then((excerpt) => {
					active--;
					onLoaded(request, excerpt);
					next(privateKey);
				});
		}
	}

	return (requests: ExcerptRequest[], privateKey: CryptoKey) => {
		queue = [...requests];
		next(privateKey);
	};
}
