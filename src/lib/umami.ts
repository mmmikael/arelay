import { isUmamiOptedOut } from '$lib/umami-opt-out';

export type UmamiConfig = { endpoint: string; websiteId: string };

/** Umami's collection endpoint sits next to its script. */
export function umamiEndpoint(scriptUrl: string): string | null {
	try {
		return new URL('api/send', scriptUrl).href;
	} catch {
		return null;
	}
}

export function isTrackedPath(path: string): boolean {
	return path !== '/portal' && !path.startsWith('/portal/');
}

let cacheToken: string | undefined;

/**
 * Report a public page view to Umami. We send this ourselves rather than loading Umami's
 * script: sign-in continues into the inbox without a page reload, so a script loaded on
 * the homepage would still be running where deliveries are decrypted.
 */
export async function trackPageview(
	config: UmamiConfig,
	url: URL,
	previousUrl: URL | null
): Promise<void> {
	if (!isTrackedPath(url.pathname) || isUmamiOptedOut()) return;

	const referrer = previousUrl
		? isTrackedPath(previousUrl.pathname)
			? previousUrl.pathname
			: ''
		: document.referrer;

	try {
		const response = await fetch(config.endpoint, {
			method: 'POST',
			keepalive: true,
			credentials: 'omit',
			headers: {
				'Content-Type': 'application/json',
				'x-umami-website-id': config.websiteId,
				'x-umami-hostname': url.hostname,
				...(cacheToken ? { 'x-umami-cache': cacheToken } : {})
			},
			body: JSON.stringify({
				type: 'event',
				payload: {
					website: config.websiteId,
					hostname: url.hostname,
					url: url.href,
					referrer,
					title: document.title,
					language: navigator.language,
					screen: `${screen.width}x${screen.height}`
				}
			})
		});
		const result = (await response.json()) as { cache?: string };
		cacheToken = result.cache;
	} catch {
		/* analytics must never affect the page */
	}
}
