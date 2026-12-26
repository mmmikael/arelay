const MUTATING_METHODS = new Set(['POST', 'PUT', 'PATCH', 'DELETE']);
/** What a page on another site can send without asking the browser for permission first. */
const CROSS_SITE_CONTENT_TYPES = new Set([
	'application/x-www-form-urlencoded',
	'multipart/form-data',
	'text/plain',
	'text/ping'
]);

/**
 * Whether to refuse a request that another website could have made a visitor's browser send.
 *
 * Replaces SvelteKit's own check, which cannot make an exception for one path. The rules are the
 * same, except that agent requests may leave out the content type: the `arelay` command sends
 * none when it withdraws a request. That is safe, as agents use a token and never a cookie.
 */
export function isCrossSiteRequest(request: Request, url: URL): boolean {
	if (!MUTATING_METHODS.has(request.method)) return false;
	if (request.headers.get('origin') === url.origin) return false;

	const contentType = request.headers.get('content-type')?.split(';', 1)[0].trim().toLowerCase();
	if (!contentType) return !url.pathname.startsWith('/api/agent/');
	return CROSS_SITE_CONTENT_TYPES.has(contentType);
}
