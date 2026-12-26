<script lang="ts">
	import { afterNavigate, goto, invalidate } from '$app/navigation';
	import { navigating, page } from '$app/state';
	import { clearE2eePasskeyHint } from '$lib/e2ee-passkey-hint';
	import { clearLoginHints } from '$lib/login-hint';
	import { e2eePrivateKey, resetE2eeClientState } from '$lib/e2ee-store';
	import PortalE2eeShell from '$lib/components/portal/PortalE2eeShell.svelte';
	import PortalInboxSidebar from '$lib/components/portal/PortalInboxSidebar.svelte';
	import PortalShellHeader from '$lib/components/portal/PortalShellHeader.svelte';
	import {
		createExcerptLoader,
		isPlaceholderSummary,
		type Excerpt
	} from '$lib/portal/delivery-excerpt';
	import type { SidebarDecryptedMeta } from '$lib/portal/sidebar-types';
	import { INBOX_POLL_INVALIDATIONS } from '$lib/portal/inbox-poll-invalidations';
	import {
		loadSidebarSessionTitles,
		type SidebarSessionMeta
	} from '$lib/portal/inbox-sidebar-titles';
	import { hasProFeatures } from '$lib/billing/plans';
	import { turnOffPush } from '$lib/push';
	import { forgetKeyOnSignOut } from '$lib/stay-unlocked';
	import { resetSessionPrefetch } from '$lib/session-prefetch';
	import { BRIEF_CONTEXT_KEY, type BriefContext } from '$lib/portal-context';
	import { onMount, setContext, untrack } from 'svelte';
	import type { LayoutData } from './$types';

	const POLL_MS = 5000;
	const POLL_MAX_BACKOFF_MS = 60_000;
	const NAV_PENDING_TIMEOUT_MS = 5_000;
	// Roughly one sidebar viewport of sessions; matches the sidebar's own hint.
	const INITIAL_DECRYPT_PRIORITY_COUNT = 8;

	let { data, children }: { data: LayoutData; children: import('svelte').Snippet } = $props();

	let e2eeShell: PortalE2eeShell | undefined = $state();
	let handleShieldClick = $state<() => void | Promise<void>>(() => {});
	let detailPane: HTMLElement;
	let pendingSessionId = $state<string | null>(null);
	let visibleSessionIds = $state<string[]>([]);
	let decryptedSessions = $state<Record<string, SidebarSessionMeta>>({});

	const activeSessionId = $derived(page.params.sessionId ?? null);
	const isAccountPage = $derived(page.url.pathname === '/portal/account');
	const isSetupPage = $derived(page.url.pathname === '/portal/setup');
	const proFeatures = $derived(hasProFeatures(data.billing));
	const isBriefPage = $derived(page.url.pathname === '/portal/brief');
	const isHistoryPage = $derived(page.url.pathname === '/portal/history');
	const showMobileDetail = $derived(
		Boolean(activeSessionId) || isAccountPage || isSetupPage || isBriefPage || isHistoryPage
	);
	const navigatingToSessionId = $derived.by(() => {
		const pathname = navigating.to?.url.pathname;
		if (!pathname?.startsWith('/portal/')) return null;
		const sessionId = pathname.slice('/portal/'.length).split('/')[0];
		return sessionId || null;
	});
	let sidebarSessions = $derived(data.sessions);
	const unreadCount = $derived(sidebarSessions.filter((session) => !session.is_read).length);
	// Navigation targets first, then whatever the sidebar reports as visible.
	const prioritySessionIds = $derived.by(() => {
		const ids = new Set<string>();
		const add = (id: string | null | undefined) => {
			if (id) ids.add(id);
		};
		add(activeSessionId);
		add(navigatingToSessionId);
		add(pendingSessionId);
		for (const id of visibleSessionIds) ids.add(id);
		return [...ids];
	});

	// Emails show their recipient and message, and sessions without a real summary
	// the opening of their document.
	let excerpts = $state.raw<Record<string, { key: string; excerpt: Excerpt | null }>>({});
	let loadExcerpts = newExcerptLoader();

	function newExcerptLoader() {
		const loader = createExcerptLoader(({ sessionId, key }, excerpt) => {
			// Skip results from before a lock, and of a version since replaced.
			if (loader !== loadExcerpts) return;
			const session = sessionsNeedingExcerpt.find(({ id }) => id === sessionId);
			if (!session || excerptKey(session) !== key) return;
			excerpts = { ...excerpts, [sessionId]: { key, excerpt } };
		});
		return loader;
	}

	const excerptKey = (session: LayoutData['sessions'][number]) =>
		[
			session.id,
			new Date(session.updated_at).getTime(),
			new Date(data.emailDraftSummaries[session.id]?.updated_at ?? 0).getTime()
		].join('|');
	const sessionsNeedingExcerpt = $derived(
		data.sessions.filter((session) => {
			const meta = decryptedSessions[session.id];
			if (!meta || data.spendRequestSummaries[session.id]) return false;
			if (data.emailDraftSummaries[session.id]) return true;
			return isPlaceholderSummary(meta.summary) && (session.artifact_count ?? 0) > 0;
		})
	);
	const sidebarMetas = $derived.by(() => {
		const metas: Record<string, SidebarDecryptedMeta> = { ...decryptedSessions };
		for (const session of sessionsNeedingExcerpt) {
			// While a newer version loads, the previous text stays.
			const loaded = excerpts[session.id];
			metas[session.id] = {
				...metas[session.id],
				summary: loaded?.excerpt?.text ?? null,
				recipient: loaded?.excerpt?.recipient,
				summaryPending: !loaded
			};
		}
		return metas;
	});

	let briefIds = $state.raw<string[]>([]);
	setContext<BriefContext>(BRIEF_CONTEXT_KEY, {
		get metas() {
			return sidebarMetas;
		},
		setBriefIds: (ids) => (briefIds = ids)
	});

	$effect(() => {
		const privateKey = $e2eePrivateKey;
		if (!privateKey) {
			// Locked: keep no decrypted text.
			excerpts = {};
			loadExcerpts = newExcerptLoader();
			return;
		}
		const visible = new Set([...visibleSessionIds, ...briefIds]);
		loadExcerpts(
			sessionsNeedingExcerpt
				.filter((session) => visible.has(session.id))
				.map((session) => ({ sessionId: session.id, key: excerptKey(session) })),
			privateKey
		);
	});

	async function logout() {
		try {
			// While still signed in: this device should not show the next person's notifications.
			await turnOffPush().catch(() => undefined);
			await fetch('/api/logout', { method: 'POST' });
		} finally {
			await forgetKeyOnSignOut();
		}
		clearE2eePasskeyHint();
		clearLoginHints();
		resetE2eeClientState();
		resetSessionPrefetch();
		goto('/', { replace: true });
	}

	// A route invalidation can cancel a newer navigation. Apply read receipts
	// locally and let the version poll reconcile the list with the server.
	const markingRead = new Set<string>();
	async function markSessionRead(id: string) {
		if (markingRead.has(id)) return;
		markingRead.add(id);
		try {
			const res = await fetch(`/api/sessions/${id}`, {
				method: 'PATCH',
				headers: { 'Content-Type': 'application/json' },
				body: JSON.stringify({ is_read: true })
			});
			if (!res.ok) throw new Error('Mark read failed');
			sidebarSessions = sidebarSessions.map((row) =>
				row.id === id ? { ...row, is_read: true } : row
			);
		} catch (err) {
			console.error('[sessions] mark read failed:', err);
		} finally {
			markingRead.delete(id);
		}
	}

	function isReload(): boolean {
		const [entry] = performance.getEntriesByType('navigation') as PerformanceNavigationTiming[];
		return entry?.type === 'reload';
	}

	afterNavigate(({ from, type, shallow }) => {
		// Switching files is not opening either.
		if (shallow && type === 'goto') return;
		pendingSessionId = null;
		// SvelteKit leaves `to.params` empty on the first page load, so read the page instead.
		const id = activeSessionId;
		if (id && id !== from?.params?.sessionId && detailPane) detailPane.scrollTop = 0;
		// Reloading is not opening: it must not undo "Mark as unread".
		if (type === 'enter' && isReload()) return;
		if (id && sidebarSessions.find((session) => session.id === id)?.is_read === false) {
			void markSessionRead(id);
		}
	});

	$effect(() => {
		if (pendingSessionId && activeSessionId === pendingSessionId) {
			pendingSessionId = null;
		}
	});

	$effect(() => {
		const pendingId = pendingSessionId;
		if (!pendingId || activeSessionId === pendingId) return;

		const timer = setTimeout(() => {
			if (pendingSessionId === pendingId) {
				pendingSessionId = null;
			}
		}, NAV_PENDING_TIMEOUT_MS);

		return () => clearTimeout(timer);
	});

	$effect(() => {
		const privateKey = $e2eePrivateKey;
		const sessions = data.sessions;
		const emailDraftSummaries = data.emailDraftSummaries;
		if (!privateKey) {
			decryptedSessions = {};
			return;
		}

		// Snapshot at unlock/data refresh; avoid restarting decrypt on scroll.
		// Seed with the top of the session list: this effect runs before the
		// sidebar reports visibility, and the first rows are what's on screen.
		const priorities = untrack(() => [
			...prioritySessionIds,
			...sessions.slice(0, INITIAL_DECRYPT_PRIORITY_COUNT).map((session) => session.id)
		]);
		let cancelled = false;

		void (async () => {
			// Defer past a microtask so cache hits never run inside effect tracking.
			await Promise.resolve();
			if (cancelled) return;
			const next = await loadSidebarSessionTitles(sessions, emailDraftSummaries, privateKey, {
				prioritySessionIds: priorities,
				isCancelled: () => cancelled,
				onSessionDecrypted: (sessionId, meta) => {
					if (cancelled) return;
					decryptedSessions[sessionId] = meta;
				}
			});
			if (!cancelled) decryptedSessions = next;
		})();

		return () => {
			cancelled = true;
		};
	});

	// Baseline for the poll; kept in sync with layout reloads so a refetch
	// triggered elsewhere (mark read, delete, ...) does not re-invalidate.
	let lastInboxVersion: string | null = null;
	$effect(() => {
		lastInboxVersion = data.inboxVersion;
	});

	onMount(() => {
		void e2eeShell?.loadE2eeConfig();

		let timer: ReturnType<typeof setTimeout> | null = null;
		let stopped = false;
		let pollFailures = 0;

		// Poll a tiny version endpoint and only refetch the layout payload when
		// something changed; back off while the network is failing.
		const refresh = async () => {
			try {
				const response = await fetch('/api/inbox/version');
				if (response.status === 401) {
					// Signed out elsewhere, expired, or this device's passkey was removed.
					stopped = true;
					await forgetKeyOnSignOut();
					location.reload();
					return;
				}
				if (!response.ok) throw new Error(`poll failed: ${response.status}`);
				const body = (await response.json()) as { version?: string };
				pollFailures = 0;
				const version = body.version ?? '';
				if (stopped || navigating.to || pendingSessionId || version === lastInboxVersion) return;
				// Refresh the sidebar list AND the open session detail. The inbox
				// version also bumps when the active session's own content changes,
				// so without `inbox:session` the right panel keeps showing stale
				// data while the sidebar updates — a visible session/content
				// mismatch. See INBOX_POLL_INVALIDATIONS for the full rationale.
				await Promise.all(INBOX_POLL_INVALIDATIONS.map((dep) => invalidate(dep)));
				// $effect syncs lastInboxVersion from data.inboxVersion after reload.
			} catch {
				pollFailures += 1;
			}
		};

		const pollDelay = () => Math.min(POLL_MS * 2 ** Math.min(pollFailures, 8), POLL_MAX_BACKOFF_MS);

		const schedule = () => {
			if (stopped || timer) return;
			timer = setTimeout(run, pollDelay());
		};

		const run = async () => {
			timer = null;
			if (!document.hidden) {
				await refresh();
			}
			if (!document.hidden) schedule();
		};

		const stop = () => {
			if (!timer) return;
			clearTimeout(timer);
			timer = null;
		};

		const onVisibility = () => {
			if (document.hidden) {
				stop();
				return;
			}
			stop();
			void run();
		};

		schedule();
		document.addEventListener('visibilitychange', onVisibility);
		return () => {
			stopped = true;
			stop();
			document.removeEventListener('visibilitychange', onVisibility);
		};
	});
</script>

<svelte:head>
	<meta name="robots" content="noindex, nofollow" />
</svelte:head>

<PortalE2eeShell
	bind:this={e2eeShell}
	userId={data.currentUser?.id ?? ''}
	passkeys={data.passkeys}
	{isSetupPage}
	onShieldClickChange={(handler) => {
		handleShieldClick = handler;
	}}
>
	<div
		class="flex h-[100dvh] min-h-screen flex-col overflow-hidden bg-white sm:bg-slate-50 dark:bg-slate-950"
	>
		<PortalShellHeader
			currentUserEmail={data.currentUser?.email}
			{unreadCount}
			sessionCount={data.sessions.length}
			{showMobileDetail}
			{isAccountPage}
			onShieldClick={handleShieldClick}
			onLogout={logout}
		/>

		<div class="relative flex min-h-0 flex-1 overflow-hidden">
			<PortalInboxSidebar
				sessions={sidebarSessions}
				emailDraftSummaries={data.emailDraftSummaries}
				cloudflareEmailConfigured={data.cloudflareEmail.configured}
				stripeConfigured={data.stripeCredentials.configured}
				encryptedRules={proFeatures ? data.approvals.encryptedRules : null}
				foldJobs={proFeatures}
				spendRequestSummaries={data.spendRequestSummaries}
				decryptedSessions={sidebarMetas}
				{activeSessionId}
				{navigatingToSessionId}
				{showMobileDetail}
				bind:pendingSessionId
				bind:visibleSessionIds
			/>

			<main
				bind:this={detailPane}
				class="min-w-0 overflow-y-auto bg-slate-50 dark:bg-slate-950 {showMobileDetail
					? 'flex-1'
					: 'hidden sm:block sm:flex-1'} sm:p-6"
			>
				{@render children()}
			</main>
		</div>
	</div>
</PortalE2eeShell>
