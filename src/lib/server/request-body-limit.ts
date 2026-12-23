import { error } from '@sveltejs/kit';
import { isPublicAuthPath } from '$lib/server/auth-rate-limit';

const MB = 1024 * 1024;

export const PUBLIC_BODY_LIMIT_BYTES = 1 * MB;
export const DEFAULT_BODY_LIMIT_BYTES = 4 * MB;
/** An email body and its sent copy, each with up to 10 MB of inline images. */
export const EMAIL_BODY_LIMIT_BYTES = 40 * MB;

const ARTIFACT_UPLOAD_PATH = /^\/api\/agent\/sessions\/[^/]+\/artifacts\/?$/;
const EMAIL_PATH = /^\/api\/(?:agent\/email-drafts|sessions\/[^/]+\/email)(?:\/|$)/;

/**
 * Largest request body a path accepts. BODY_SIZE_LIMIT has to allow artifact uploads, so
 * without this every route, including those that need no sign-in, would buffer 140 MB.
 * Null leaves the limit to the route: artifact uploads are authenticated and plan-limited.
 */
export function requestBodyLimitBytes(path: string): number | null {
	if (ARTIFACT_UPLOAD_PATH.test(path)) return null;
	if (EMAIL_PATH.test(path)) return EMAIL_BODY_LIMIT_BYTES;
	if (isPublicAuthPath(path) || path.startsWith('/webhooks/')) return PUBLIC_BODY_LIMIT_BYTES;
	return DEFAULT_BODY_LIMIT_BYTES;
}

export function declaredBodyTooLarge(request: Request, limitBytes: number): boolean {
	return Number(request.headers.get('content-length') ?? 0) > limitBytes;
}

/** Enforce the limit while reading, for bodies sent without a Content-Length. */
export function limitUndeclaredBody(request: Request, limitBytes: number): Request {
	if (!request.body || request.headers.has('content-length')) return request;

	let received = 0;
	const body = request.body.pipeThrough(
		new TransformStream<Uint8Array, Uint8Array>({
			transform(chunk, controller) {
				received += chunk.byteLength;
				if (received > limitBytes) error(413, 'Request body too large.');
				controller.enqueue(chunk);
			}
		})
	);
	return new Request(request, { body, duplex: 'half' } as RequestInit);
}
