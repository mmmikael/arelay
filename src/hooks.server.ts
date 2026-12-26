import { redirect } from '@sveltejs/kit';
import type { Handle, HandleServerError, ResolveOptions, ServerInit } from '@sveltejs/kit/hooks';
import { dev } from '$app/env';
import { enforcePublicAuthIpRateLimit, isPublicAuthPath } from '$lib/server/auth-rate-limit';
import { readBearerToken, resolveAgent } from '$lib/server/agent-auth';
import {
	peekFailedAgentAuthIpRateLimit,
	recordFailedAgentAuthIpRateLimit
} from '$lib/server/agent-rate-limit';
import { isCrossSiteRequest } from '$lib/server/csrf';
import { ensureSchema, getE2eeConfig, getSessionUser } from '$lib/server/db';
import { hasCurrentLegalVersions } from '$lib/legal';
import { routeRateLimitResponse } from '$lib/server/api-error';
import { enforceHealthReadyIpRateLimit } from '$lib/server/health-rate-limit';
import {
	finishResponse,
	hookJsonError,
	publicErrorMessage,
	secureRedirect,
	type RequestContext
} from '$lib/server/http-response';
import { createRequestLogger, rootLogger } from '$lib/server/logger';
import { startNotificationWorker } from '$lib/server/notifications/worker';
import {
	declaredBodyTooLarge,
	limitUndeclaredBody,
	requestBodyLimitBytes
} from '$lib/server/request-body-limit';
import { resolveRequestId } from '$lib/server/request-id';
import { getRequestClientIp } from '$lib/server/request-client-ip';
import { getSessionCookieName, verifySession } from '$lib/server/session';
import { resolvePortalE2eeRedirect } from '$lib/server/portal-gate';

function stripDevPwaMarkup(html: string): string {
	return html
		.replace(/<link rel="manifest"[^>]*>\s*/g, '')
		.replace(
			/<meta name="apple-mobile-web-app-capable" content="yes"\s*\/?>/g,
			'<meta name="apple-mobile-web-app-capable" content="no" />'
		);
}

function sanitizeDevCsp(response: Response): void {
	const csp = response.headers.get('content-security-policy');
	if (!csp) return;

	const next = csp
		.replace(/;\s*upgrade-insecure-requests\b/g, '')
		.replace(/\bupgrade-insecure-requests;\s*/g, '')
		.replace(/\bupgrade-insecure-requests\b/g, '')
		.trim();

	if (next !== csp) {
		response.headers.set('content-security-policy', next);
	}
}

function resolveUmamiOrigin(): string | null {
	const scriptUrl = process.env.UMAMI_SCRIPT_URL?.trim();
	if (!scriptUrl) return null;
	try {
		return new URL(scriptUrl).origin;
	} catch {
		return null;
	}
}

function appendSourceToCspDirective(csp: string, directive: string, source: string): string {
	const pattern = new RegExp(`\\b${directive}\\s+([^;]+)`);
	return csp.replace(pattern, (match, sources: string) =>
		sources.split(/\s+/).includes(source) ? match : `${directive} ${sources} ${source}`
	);
}

function allowUmamiInCsp(response: Response): void {
	const origin = resolveUmamiOrigin();
	if (!origin) return;

	const csp = response.headers.get('content-security-policy');
	if (!csp) return;

	// Page views are sent by our own code (see $lib/umami), so no script source is allowed.
	const next = appendSourceToCspDirective(csp, 'connect-src', origin);

	if (next !== csp) {
		response.headers.set('content-security-policy', next);
	}
}

function rateLimitResponse(ctx: RequestContext, retryAfterSeconds: number): Response {
	return finishResponse(routeRateLimitResponse(ctx, retryAfterSeconds), ctx);
}

async function handleHealthRequest(
	ctx: RequestContext,
	event: Parameters<Handle>[0]['event'],
	resolve: (event: Parameters<Handle>[0]['event'], opts?: ResolveOptions) => Promise<Response>
): Promise<Response> {
	if (event.url.pathname === '/health/ready') {
		const readyLimit = enforceHealthReadyIpRateLimit(getRequestClientIp(event));
		if (!readyLimit.ok) {
			return rateLimitResponse(ctx, readyLimit.retryAfterSeconds);
		}
	}

	const startedAt = Date.now();
	const response = await resolve(event);
	return finishResponse(response, ctx, {
		startedAt,
		logMessage: 'health check',
		logLevel: 'debug'
	});
}

async function rejectFailedAgentAuth(ctx: RequestContext, clientIp: string): Promise<Response> {
	const failedAuthLimit = await recordFailedAgentAuthIpRateLimit(clientIp);
	if (!failedAuthLimit.ok) {
		return rateLimitResponse(ctx, failedAuthLimit.retryAfterSeconds);
	}
	return hookJsonError(ctx, 401, 'Unauthorized');
}

export const init: ServerInit = () => {
	startNotificationWorker();
};

export const handle: Handle = async ({ event, resolve }) => {
	const secure =
		event.url.protocol === 'https:' || event.request.headers.get('x-forwarded-proto') === 'https';
	const path = event.url.pathname;
	const requestId = resolveRequestId(event.request);
	const log = createRequestLogger(requestId, {
		method: event.request.method,
		path
	});
	const ctx: RequestContext = { requestId, isHttps: secure, log };

	event.locals.requestId = requestId;
	event.locals.log = log;
	event.locals.agentUser = null;
	event.locals.currentPasskeyId = null;
	event.locals.authenticated = false;
	event.locals.user = null;

	// SvelteKit's own check is off (see vite.config.ts). Like it, this one is not used in development.
	if (!dev && isCrossSiteRequest(event.request, event.url)) {
		return hookJsonError(ctx, 403, `Cross-site ${event.request.method} requests are forbidden.`);
	}

	const bodyLimit = requestBodyLimitBytes(path);
	if (bodyLimit !== null) {
		if (declaredBodyTooLarge(event.request, bodyLimit)) {
			return hookJsonError(ctx, 413, 'Request body too large.');
		}
		// Typed as read-only, but the routes read the body from this property.
		(event as { request: Request }).request = limitUndeclaredBody(event.request, bodyLimit);
	}

	if (path === '/health' || path === '/health/ready') {
		return handleHealthRequest(ctx, event, resolve);
	}

	try {
		await ensureSchema();
	} catch (err) {
		const internal =
			err instanceof Error
				? err.message
				: 'Database migrations have not been applied. Run npm run db:migrate.';
		log.error({ err }, 'database init failed');
		return hookJsonError(ctx, 503, publicErrorMessage(internal));
	}

	if (isPublicAuthPath(path)) {
		const authLimit = await enforcePublicAuthIpRateLimit(getRequestClientIp(event));
		if (!authLimit.ok) {
			return rateLimitResponse(ctx, authLimit.retryAfterSeconds);
		}
	}

	if (path.startsWith('/api/agent/')) {
		const clientIp = getRequestClientIp(event);
		const bearerToken = readBearerToken(event.request);

		const exhausted = await peekFailedAgentAuthIpRateLimit(clientIp);
		if (!exhausted.ok) {
			return rateLimitResponse(ctx, exhausted.retryAfterSeconds);
		}

		if (!bearerToken) {
			return rejectFailedAgentAuth(ctx, clientIp);
		}

		const agent = await resolveAgent(event.request);
		if (!agent) {
			return rejectFailedAgentAuth(ctx, clientIp);
		}
		event.locals.agentUser = agent.user;
		event.locals.agentTokenId = agent.tokenId;
		const startedAt = Date.now();
		const response = await resolve(event);
		return finishResponse(response, ctx, { startedAt });
	}

	const cookieValue = event.cookies.get(getSessionCookieName());
	const session = verifySession(cookieValue);
	if (session.userId && session.credentialId && session.sessionHash) {
		const user = await getSessionUser({
			userId: session.userId,
			credentialId: session.credentialId,
			sessionHash: session.sessionHash
		});
		if (user) {
			event.locals.authenticated = true;
			event.locals.user = user;
			event.locals.currentPasskeyId = session.credentialId;
		}
	}

	if (event.locals.authenticated && path === '/') {
		return secureRedirect(ctx, '/portal');
	}

	const needsLegalAcceptance =
		event.locals.user !== null && !hasCurrentLegalVersions(event.locals.user);
	if (event.locals.authenticated && needsLegalAcceptance && path.startsWith('/portal')) {
		return secureRedirect(ctx, '/legal/accept');
	}
	if (event.locals.authenticated && !needsLegalAcceptance && path === '/legal/accept') {
		return secureRedirect(ctx, '/portal');
	}

	const isDevPreview = dev && (path === '/dev/sidebar' || path.startsWith('/dev/sidebar/'));

	const isHumanApi =
		path.startsWith('/api/') && !path.startsWith('/api/agent/') && !isPublicAuthPath(path);
	if (!isDevPreview && (path.startsWith('/portal') || isHumanApi)) {
		if (!event.locals.authenticated) {
			if (isHumanApi) {
				return hookJsonError(ctx, 401, 'Unauthorized');
			}
			return secureRedirect(ctx, '/');
		}
		if (
			isHumanApi &&
			needsLegalAcceptance &&
			path !== '/api/logout' &&
			path !== '/api/legal/accept'
		) {
			return hookJsonError(ctx, 428, 'Legal acceptance required.');
		}
		// E2EE setup gate for portal pages. Lives here (not in the portal
		// layout load) so the layout load does not depend on the URL, which
		// would refetch the entire layout payload on every session switch.
		if (!isHumanApi && !needsLegalAcceptance) {
			// Data requests carry the page path with a /__data.json suffix.
			const pagePath = path.endsWith('/__data.json')
				? path.slice(0, -'/__data.json'.length) || '/'
				: path;
			const e2eeConfigured = Boolean(await getE2eeConfig(event.locals.user!.id));
			event.locals.e2eeConfigured = e2eeConfigured;
			const portalRedirect = resolvePortalE2eeRedirect(pagePath, e2eeConfigured);
			if (portalRedirect) {
				redirect(303, portalRedirect);
			}
		}
	}

	const startedAt = Date.now();
	const response = await resolve(event, {
		transformPageChunk: ({ html, done }) => (dev && done ? stripDevPwaMarkup(html) : html)
	});

	if (dev) {
		response.headers.set('Cache-Control', 'no-store, no-cache, must-revalidate');
		response.headers.set('Pragma', 'no-cache');
		sanitizeDevCsp(response);
	}

	allowUmamiInCsp(response);

	return finishResponse(response, ctx, { startedAt });
};

export const handleError: HandleServerError = ({ kind, error, event }) => {
	const { requestId } = event.locals;
	const details = { path: event.url.pathname, method: event.request.method, requestId };
	const log = event.locals.log ?? rootLogger;

	// Thrown on purpose with `error()`, such as "Session not found". Its message is meant to be seen.
	if (kind === 'app') return { requestId };
	// Found by SvelteKit itself, such as a page that does not exist.
	if (kind !== 'unknown') {
		log.warn({ ...details, status: error.status }, error.message);
		return { requestId };
	}

	log.error({ ...details, err: error, status: 500 }, 'unhandled error');
	const message = dev && error instanceof Error ? error.message : 'Internal Server Error';
	return { message, requestId };
};
