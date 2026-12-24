<script lang="ts">
	import BulkApproval from './BulkApproval.svelte';
	import RuleMatches from './RuleMatches.svelte';
	import { approvableIds } from '$lib/bulk-approval';
	import type { JsonObject } from '$lib/server/db';
	import { goto, invalidate } from '$app/navigation';
	import { page } from '$app/stores';
	import * as AlertDialog from '$lib/components/ui/alert-dialog';
	import { e2eeConfig, e2eePrivateKey } from '$lib/e2ee-store';
	import { emailDraftStatusClass, emailDraftStatusLabel } from '$lib/email-draft-status';
	import { spendRequestStatusClass, spendRequestStatusLabel } from '$lib/spend-request-status';
	import { ENSURE_E2EE_UNLOCK_KEY, type EnsureE2eeUnlock } from '$lib/portal-context';
	import { resolveSidebarSessionIcon } from '$lib/portal/sidebar-icon';
	import { arrangeSidebar } from '$lib/portal/arrange-sidebar';
	import { countActiveSessions, filterSidebarSessions } from '$lib/portal/sidebar-filter';
	import {
		EMAIL_DRAFT_SIDEBAR_DESCRIPTION,
		SIDEBAR_ARCHIVE_FILTER_ENABLED,
		type SidebarDecryptedMeta,
		type SidebarFilter,
		type SidebarSessionIcon
	} from '$lib/portal/sidebar-types';
	import { questionStatus } from '$lib/session-reply';
	import { forgetSessionPrefetch, prefetchSessionOnIntent } from '$lib/session-prefetch';
	import Archive from '@lucide/svelte/icons/archive';
	import ArchiveRestore from '@lucide/svelte/icons/archive-restore';
	import BarChart3 from '@lucide/svelte/icons/bar-chart-3';
	import CircleCheck from '@lucide/svelte/icons/circle-check';
	import CircleHelp from '@lucide/svelte/icons/circle-help';
	import Check from '@lucide/svelte/icons/check';
	import ChevronDown from '@lucide/svelte/icons/chevron-down';
	import ChevronLeft from '@lucide/svelte/icons/chevron-left';
	import ChevronRight from '@lucide/svelte/icons/chevron-right';
	import CreditCard from '@lucide/svelte/icons/credit-card';
	import FileText from '@lucide/svelte/icons/file-text';
	import Inbox from '@lucide/svelte/icons/inbox';
	import LoaderCircle from '@lucide/svelte/icons/loader-circle';
	import Mail from '@lucide/svelte/icons/mail';
	import MailOpen from '@lucide/svelte/icons/mail-open';
	import History from '@lucide/svelte/icons/history';
	import Newspaper from '@lucide/svelte/icons/newspaper';
	import Server from '@lucide/svelte/icons/server';
	import Trash2 from '@lucide/svelte/icons/trash-2';
	import TriangleAlert from '@lucide/svelte/icons/triangle-alert';
	import { getContext, onMount, type ComponentProps } from 'svelte';

	const VISIBLE_SESSION_ROOT_MARGIN = '80px 0px';
	const INITIAL_VISIBLE_SESSION_HINT = 8;

	const SIDEBAR_KEY = 'agentRelay:sidebarCollapsed';
	const SIDEBAR_WIDTH_KEY = 'agentRelay:sidebarWidth';
	const SIDEBAR_MIN_WIDTH = 300;
	const SIDEBAR_MAX_WIDTH = 560;
	const SIDEBAR_DEFAULT_WIDTH = 380;
	const TAP_MOVE_THRESHOLD = 10;

	type SessionRow = {
		id: string;
		updated_at: string | Date;
		encryption_version: string;
		encrypted_title?: unknown;
		encrypted_summary?: unknown;
		is_read: boolean;
		artifact_count?: number;
		is_archived?: boolean;
		delivery_type?: string;
		expires_at?: string | Date | null;
		withdrawn_at?: string | Date | null;
		replied?: boolean;
		attention?: string;
		needs_you?: boolean;
		thread_key?: string | null;
		agent_token_id?: string | null;
	};

	type EmailDraftSummary = {
		status: string;
		updated_at?: string | Date;
	};

	type SpendRequestSummary = {
		status: string;
		updated_at?: string | Date;
	};

	type SessionPointer = {
		id: string;
		pointerId: number;
		x: number;
		y: number;
		moved: boolean;
	};

	const FILTER_OPTIONS: { id: SidebarFilter; label: string; icon?: 'mail' }[] = [
		{ id: 'all', label: 'All' },
		{ id: 'needs', label: 'Needs you' },
		{ id: 'unread', label: 'Unread' },
		{ id: 'email', label: 'Email', icon: 'mail' },
		{ id: 'files', label: 'Files' },
		...(SIDEBAR_ARCHIVE_FILTER_ENABLED ? [{ id: 'archived' as const, label: 'Archived' }] : [])
	];

	let {
		sessions,
		emailDraftSummaries,
		cloudflareEmailConfigured = false,
		stripeConfigured = false,
		encryptedRules = null,
		foldJobs = true,
		spendRequestSummaries = {},
		decryptedSessions,
		activeSessionId,
		navigatingToSessionId,
		showMobileDetail,
		pendingSessionId = $bindable<string | null>(null),
		visibleSessionIds = $bindable<string[]>([])
	}: {
		sessions: SessionRow[];
		cloudflareEmailConfigured?: boolean;
		stripeConfigured?: boolean;
		encryptedRules?: JsonObject | null;
		foldJobs?: boolean;
		emailDraftSummaries: Record<string, EmailDraftSummary | undefined>;
		spendRequestSummaries?: Record<string, SpendRequestSummary | undefined>;
		decryptedSessions: Record<string, SidebarDecryptedMeta>;
		activeSessionId: string | null;
		navigatingToSessionId: string | null;
		showMobileDetail: boolean;
		pendingSessionId?: string | null;
		visibleSessionIds?: string[];
	} = $props();

	const ensureE2eeUnlocked = getContext<EnsureE2eeUnlock>(ENSURE_E2EE_UNLOCK_KEY);

	let deleteDialogOpen = $state(false);
	let deleteTargetIds = $state<string[]>([]);
	let deleting = $state(false);
	let removedSessionIds = $state<Set<string>>(new Set());
	// Optimistic archived state, keyed by session id, applied until the next
	// server load reflects the change (then reconciled away in an $effect).
	let archiveOverrides = $state<Map<string, boolean>>(new Map());
	let selectionMode = $state(false);
	let selectedIds = $state<Set<string>>(new Set());
	let markingReadSessionId = $state<string | null>(null);
	let sessionPointer: SessionPointer | null = null;
	let sidebarCollapsed = $state(false);
	let sidebarWidth = $state(SIDEBAR_DEFAULT_WIDTH);
	let isResizing = $state(false);
	let isDesktop = $state(false);
	let activeFilter = $state<SidebarFilter>('all');
	let filterMenuOpen = $state(false);
	let filterMenuEl = $state<HTMLDivElement | undefined>(undefined);
	let sessionScrollEl = $state<HTMLDivElement | undefined>(undefined);

	const effectiveSidebarCollapsed = $derived(isDesktop && sidebarCollapsed);

	// Sessions the server still reports but that the user has already deleted in
	// this session are hidden immediately (optimistic removal); the actual DELETE
	// runs in the background. Archive overrides are layered on the same way so a
	// just-archived row leaves the active view before the server load catches up.
	const availableSessions = $derived(
		sessions
			.filter((session) => !removedSessionIds.has(session.id))
			.map((session) => {
				const override = archiveOverrides.get(session.id);
				return override === undefined ? session : { ...session, is_archived: override };
			})
	);

	const activeSessionCount = $derived(countActiveSessions(availableSessions));

	const filteredSessions = $derived(
		filterSidebarSessions(
			availableSessions,
			activeFilter,
			(id) => Boolean(emailDraftSummaries[id]),
			activeSessionId
		)
	);

	let expandedJobs = $state<ReadonlySet<string>>(new Set());
	const arrangement = $derived(
		arrangeSidebar(filteredSessions, {
			filter: activeFilter,
			activeSessionId,
			expanded: expandedJobs,
			fold: foldJobs && !selectionMode
		})
	);
	const orderedSessions = $derived(arrangement.rows);
	const needsCount = $derived(arrangement.needsCount);
	/** The full list starts with what needs the user. */
	const sectioned = $derived(activeFilter === 'all' && filteredSessions.length > 0);

	function toggleJob(key: string) {
		const next = new Set(expandedJobs);
		if (!next.delete(key)) next.add(key);
		expandedJobs = next;
	}

	const activeFilterLabel = $derived(
		FILTER_OPTIONS.find((filter) => filter.id === activeFilter)?.label ?? 'All'
	);

	function selectFilter(id: SidebarFilter) {
		activeFilter = id;
		filterMenuOpen = false;
	}

	// Close the filter dropdown on outside click or Escape while it is open.
	$effect(() => {
		if (!filterMenuOpen) return;
		const onPointerDown = (event: PointerEvent) => {
			if (filterMenuEl && !filterMenuEl.contains(event.target as Node)) {
				filterMenuOpen = false;
			}
		};
		const onKeyDown = (event: KeyboardEvent) => {
			if (event.key === 'Escape') filterMenuOpen = false;
		};
		document.addEventListener('pointerdown', onPointerDown, true);
		document.addEventListener('keydown', onKeyDown);
		return () => {
			document.removeEventListener('pointerdown', onPointerDown, true);
			document.removeEventListener('keydown', onKeyDown);
		};
	});

	const allFilteredSelected = $derived(
		filteredSessions.length > 0 && filteredSessions.every((session) => selectedIds.has(session.id))
	);

	// Once the server load reflects a deletion (the id is gone from `sessions`),
	// drop it from the optimistic-removal and selection sets so they don't grow
	// unbounded and so a future session reusing the id wouldn't stay hidden.
	$effect(() => {
		const present = new Set(sessions.map((session) => session.id));
		let removedChanged = false;
		for (const id of removedSessionIds) {
			if (!present.has(id)) removedChanged = true;
		}
		if (removedChanged) {
			removedSessionIds = new Set([...removedSessionIds].filter((id) => present.has(id)));
		}
		let selectedChanged = false;
		for (const id of selectedIds) {
			if (!present.has(id)) selectedChanged = true;
		}
		if (selectedChanged) {
			selectedIds = new Set([...selectedIds].filter((id) => present.has(id)));
		}
	});

	// Drop an optimistic archive override once the server load agrees with it (or
	// the session is gone), so a later server-driven change isn't masked by a
	// stale local value.
	$effect(() => {
		let changed = false;
		const next = new Map(archiveOverrides);
		const present = new Set(sessions.map((session) => session.id));
		for (const session of sessions) {
			const override = next.get(session.id);
			if (override !== undefined && session.is_archived === override) {
				next.delete(session.id);
				changed = true;
			}
		}
		for (const id of [...next.keys()]) {
			if (!present.has(id)) {
				next.delete(id);
				changed = true;
			}
		}
		if (changed) archiveOverrides = next;
	});

	function sessionMeta(session: SessionRow): SidebarDecryptedMeta {
		return (
			decryptedSessions[session.id] ?? {
				title: displaySessionTitle(session),
				summary: displaySessionSummary(session)
			}
		);
	}

	function sessionIconKind(
		session: SessionRow,
		emailDraft: EmailDraftSummary | undefined,
		spendRequest: SpendRequestSummary | undefined
	): SidebarSessionIcon {
		if (emailDraft) return 'email';
		if (spendRequest) return 'payment';
		if (session.delivery_type === 'question') return 'question';
		if (session.attention === 'problem') return 'warning';
		const meta = sessionMeta(session);
		return resolveSidebarSessionIcon(meta.icon, meta.title);
	}

	function displaySessionCardSummary(
		session: SessionRow,
		emailDraft: EmailDraftSummary | undefined
	): string | null {
		const meta = sessionMeta(session);
		// Locked, or the email could not be read.
		if (emailDraft && !meta.recipient) return EMAIL_DRAFT_SIDEBAR_DESCRIPTION;
		return meta.summary;
	}

	function iconContainerClass(iconKind: SidebarSessionIcon): string {
		switch (iconKind) {
			case 'server':
				return 'bg-blue-50 text-[#2563eb] dark:bg-blue-950/60 dark:text-blue-300';
			case 'warning':
				return 'bg-orange-50 text-orange-500 dark:bg-orange-950/40 dark:text-orange-400';
			case 'document':
				return 'bg-violet-50 text-violet-500 dark:bg-violet-950/40 dark:text-violet-400';
			case 'chart':
				return 'bg-emerald-50 text-emerald-600 dark:bg-emerald-950/40 dark:text-emerald-400';
			case 'email':
				return 'bg-rose-50 text-rose-600 dark:bg-rose-950/40 dark:text-rose-400';
			case 'question':
				return 'bg-amber-50 text-amber-600 dark:bg-amber-950/40 dark:text-amber-400';
			case 'payment':
				return 'bg-indigo-50 text-indigo-600 dark:bg-indigo-950/40 dark:text-indigo-300';
			default:
				return 'bg-slate-100 text-slate-600 dark:bg-slate-800 dark:text-slate-400';
		}
	}

	function formatRelativeSessionDate(iso: string | Date): string {
		const date = new Date(iso);
		const now = new Date();
		const startOfToday = new Date(now.getFullYear(), now.getMonth(), now.getDate());
		const startOfDate = new Date(date.getFullYear(), date.getMonth(), date.getDate());
		const dayDiff = Math.round((startOfToday.getTime() - startOfDate.getTime()) / 86_400_000);
		const time = date.toLocaleTimeString(undefined, { hour: '2-digit', minute: '2-digit' });

		if (dayDiff === 0) return `Today ${time}`;
		if (dayDiff === 1) return 'Yesterday';
		if (dayDiff > 1) return `${dayDiff} days ago`;
		return date.toLocaleDateString(undefined, { month: 'short', day: 'numeric' });
	}

	function formatFileCount(count: number): string {
		return `${count} file${count === 1 ? '' : 's'}`;
	}

	type MetadataPart =
		| { kind: 'text'; text: string; unread?: boolean }
		| { kind: 'problem' }
		| { kind: 'question'; status: ReturnType<typeof questionStatus> }
		| { kind: 'email-draft'; status: string }
		| { kind: 'spend-request'; status: string };

	function sessionMetadataParts(
		session: SessionRow,
		emailDraft: EmailDraftSummary | undefined,
		spendRequest: SpendRequestSummary | undefined
	): MetadataPart[] {
		const parts: MetadataPart[] = [
			{ kind: 'text', text: formatRelativeSessionDate(session.updated_at) }
		];
		const fileCount = session.artifact_count ?? 0;
		if (fileCount > 1) {
			parts.push({ kind: 'text', text: formatFileCount(fileCount) });
		}
		if (session.attention === 'problem') parts.push({ kind: 'problem' });
		if (emailDraft) {
			parts.push({ kind: 'email-draft', status: emailDraft.status });
		}
		if (spendRequest) {
			parts.push({ kind: 'spend-request', status: spendRequest.status });
		}
		if (session.delivery_type === 'question') {
			parts.push({ kind: 'question', status: questionStatus(session) });
		} else if (session.replied && !emailDraft && !spendRequest) {
			parts.push({ kind: 'text', text: 'Replied' });
		}
		if (!session.is_read) {
			parts.push({ kind: 'text', text: 'Unread', unread: true });
		}
		return parts;
	}

	function filterEmptyState(filter: SidebarFilter): { title: string; description: string } {
		switch (filter) {
			case 'needs':
				return {
					title: 'Nothing needs you',
					description: 'Approvals, questions and problems from your agents show up here.'
				};
			case 'unread':
				return {
					title: 'No unread sessions',
					description: 'You are caught up. New deliveries will appear here when they arrive.'
				};
			case 'email':
				return {
					title: 'No email drafts',
					description: 'Outbound email drafts awaiting review will show up here.'
				};
			case 'files':
				return {
					title: 'No file deliveries',
					description: 'Sessions with attached files will appear in this filter.'
				};
			case 'archived':
				return {
					title: 'No archived sessions',
					description: 'Sessions you archive will appear here. Archiving never deletes anything.'
				};
			default:
				return {
					title: 'No sessions yet',
					description: 'New agent deliveries will show up here as sessions.'
				};
		}
	}

	const emptyState = $derived(filterEmptyState(activeFilter));

	function isEncryptedSession(session: SessionRow): boolean {
		return session.encryption_version === 'e2ee-v1';
	}

	function displaySessionTitle(session: SessionRow): string {
		return decryptedSessions[session.id]?.title ?? 'Encrypted delivery';
	}

	function displaySessionSummary(session: SessionRow): string | null {
		return decryptedSessions[session.id]?.summary ?? 'Unlock encryption to view this session.';
	}

	let hoverTimer: ReturnType<typeof setTimeout> | undefined;

	function cancelHover() {
		clearTimeout(hoverTimer);
	}

	function preloadSession(id: string) {
		cancelHover();
		if (selectionMode || activeSessionId === id || navigatingToSessionId) return;
		void prefetchSessionOnIntent(id, $e2eePrivateKey);
	}

	function hoverSession(id: string, event: PointerEvent) {
		if (event.pointerType !== 'mouse') return;
		cancelHover();
		hoverTimer = setTimeout(() => preloadSession(id), 65);
	}

	function confirmDeleteSession(id: string, event: MouseEvent) {
		event.preventDefault();
		event.stopPropagation();
		deleteTargetIds = [id];
		deleteDialogOpen = true;
	}

	function enterSelectionMode() {
		selectionMode = true;
		selectedIds = new Set();
	}

	function exitSelectionMode() {
		selectionMode = false;
		selectedIds = new Set();
	}

	function toggleSessionSelected(id: string) {
		const next = new Set(selectedIds);
		if (next.has(id)) {
			next.delete(id);
		} else {
			next.add(id);
		}
		selectedIds = next;
	}

	function toggleSelectAll() {
		if (allFilteredSelected) {
			selectedIds = new Set();
		} else {
			selectedIds = new Set(filteredSessions.map((session) => session.id));
		}
	}

	const draftIds = $derived(
		cloudflareEmailConfigured ? approvableIds(selectedIds, emailDraftSummaries) : []
	);
	const paymentIds = $derived(
		stripeConfigured ? approvableIds(selectedIds, spendRequestSummaries) : []
	);
	const approvableCount = $derived(draftIds.length + paymentIds.length);
	/** Selected, but the account has no way to send or pay yet. */
	const needsSetup = $derived(
		(!cloudflareEmailConfigured && approvableIds(selectedIds, emailDraftSummaries).length > 0) ||
			(!stripeConfigured && approvableIds(selectedIds, spendRequestSummaries).length > 0)
	);
	let batch = $state<Pick<ComponentProps<typeof BulkApproval>, 'targets' | 'skipped'> | null>(null);

	async function reviewSelected() {
		if (batch || !approvableCount) return;
		if (!$e2eePrivateKey && !(await ensureE2eeUnlocked())) return;
		if (!$e2eeConfig.publicKeyJwk || !approvableCount) return;
		batch = {
			targets: [
				...draftIds.map((id) => ({
					id,
					kind: 'email' as const,
					title: decryptedSessions[id]?.title ?? 'Email draft'
				})),
				...paymentIds.map((id) => ({
					id,
					kind: 'spend' as const,
					title: decryptedSessions[id]?.title ?? 'Payment'
				}))
			],
			skipped: selectedIds.size - approvableCount
		};
	}

	function finishBatch(sent: string[]) {
		batch = null;
		if (!sent.length) return;
		const remaining = new Set(selectedIds);
		for (const id of sent) remaining.delete(id);
		selectedIds = remaining;
		if (!remaining.size) exitSelectionMode();
	}

	function confirmDeleteSelected() {
		if (selectedIds.size === 0) return;
		deleteTargetIds = [...selectedIds];
		deleteDialogOpen = true;
	}

	function startSessionPointer(id: string, event: PointerEvent) {
		if (!event.isPrimary || event.button !== 0) return;
		preloadSession(id);
		sessionPointer = {
			id,
			pointerId: event.pointerId,
			x: event.clientX,
			y: event.clientY,
			moved: false
		};
	}

	function moveSessionPointer(event: PointerEvent) {
		if (!sessionPointer || sessionPointer.pointerId !== event.pointerId) return;
		if (
			Math.abs(event.clientX - sessionPointer.x) > TAP_MOVE_THRESHOLD ||
			Math.abs(event.clientY - sessionPointer.y) > TAP_MOVE_THRESHOLD
		) {
			sessionPointer.moved = true;
		}
	}

	function cancelSessionPointer(event: PointerEvent) {
		if (sessionPointer?.pointerId === event.pointerId) sessionPointer = null;
	}

	let clickSequence = 0;

	async function handleSessionClick(id: string, event: MouseEvent) {
		// A new pointerdown always starts a fresh gesture. Keyboard activation
		// has no pointerdown and must not inherit a previous drag.
		const start = sessionPointer;
		sessionPointer = null;
		if (event.detail !== 0 && start?.id === id && start.moved) {
			event.preventDefault();
			return;
		}

		if (selectionMode) {
			event.preventDefault();
			toggleSessionSelected(id);
			return;
		}

		if (event.button !== 0 || event.metaKey || event.ctrlKey || event.shiftKey || event.altKey)
			return;
		cancelHover();
		const sequence = ++clickSequence;
		pendingSessionId = id;
		const session = sessions.find((entry) => entry.id === id);
		const needsUnlock =
			session && isEncryptedSession(session) && !$e2eePrivateKey && $e2eeConfig.configured;

		if (needsUnlock) {
			event.preventDefault();
			const unlocked = await ensureE2eeUnlocked();
			if (sequence !== clickSequence) return;
			if (!unlocked) {
				pendingSessionId = null;
				return;
			}
			if (activeSessionId !== id) {
				pendingSessionId = id;
				await goto(`/portal/${id}`);
			}
		}
	}

	async function setSessionReadState(id: string, isRead: boolean, event: MouseEvent) {
		event.preventDefault();
		event.stopPropagation();
		if (markingReadSessionId) return;

		markingReadSessionId = id;
		try {
			const res = await fetch(`/api/sessions/${id}`, {
				method: 'PATCH',
				headers: { 'Content-Type': 'application/json' },
				body: JSON.stringify({ is_read: isRead })
			});
			if (!res.ok) throw new Error(isRead ? 'Mark read failed' : 'Mark unread failed');
			await Promise.all([invalidate('inbox:sessions'), invalidate('account:storage')]);
		} catch (err) {
			alert(err instanceof Error ? err.message : 'Could not update read state');
		} finally {
			markingReadSessionId = null;
		}
	}

	async function doDeleteSessions() {
		const ids = deleteTargetIds;
		if (ids.length === 0 || deleting) return;

		// Hide the sessions from the UI right away, then delete in the background —
		// the list updates instantly instead of waiting on the network round-trip.
		removedSessionIds = new Set([...removedSessionIds, ...ids]);
		for (const id of ids) forgetSessionPrefetch(id);
		selectionMode = false;
		selectedIds = new Set();
		deleteDialogOpen = false;
		deleteTargetIds = [];

		// If the open session was deleted, leave the detail view.
		if (activeSessionId && ids.includes(activeSessionId)) {
			await goto('/portal', { replaceState: true });
		}

		const results = await Promise.allSettled(
			ids.map((id) => fetch(`/api/sessions/${id}`, { method: 'DELETE' }))
		);

		// Restore any sessions whose deletion failed so they reappear in the list.
		const failedIds = ids.filter((_, index) => {
			const result = results[index];
			return result.status === 'rejected' || !result.value.ok;
		});
		if (failedIds.length > 0) {
			const restored = new Set(removedSessionIds);
			for (const id of failedIds) restored.delete(id);
			removedSessionIds = restored;
			alert(
				failedIds.length === ids.length
					? 'Delete failed'
					: `Failed to delete ${failedIds.length} of ${ids.length} sessions`
			);
		}

		await Promise.all([invalidate('inbox:sessions'), invalidate('account:storage')]);
	}

	async function doArchiveSessions(ids: string[], archived: boolean) {
		if (ids.length === 0) return;

		// Optimistically flip the rows so they move between the active and archived
		// views instantly; the PATCH runs in the background. No confirmation dialog
		// — archiving is reversible, unlike delete.
		const next = new Map(archiveOverrides);
		for (const id of ids) next.set(id, archived);
		archiveOverrides = next;
		exitSelectionMode();

		const results = await Promise.allSettled(
			ids.map((id) =>
				fetch(`/api/sessions/${id}`, {
					method: 'PATCH',
					headers: { 'Content-Type': 'application/json' },
					body: JSON.stringify({ is_archived: archived })
				})
			)
		);

		// Roll back any whose PATCH failed so they snap back to their prior view.
		const failedIds = ids.filter((_, index) => {
			const result = results[index];
			return result.status === 'rejected' || !result.value.ok;
		});
		if (failedIds.length > 0) {
			const rolledBack = new Map(archiveOverrides);
			for (const id of failedIds) rolledBack.delete(id);
			archiveOverrides = rolledBack;
			const verb = archived ? 'archive' : 'unarchive';
			alert(
				failedIds.length === ids.length
					? `Failed to ${verb} ${failedIds.length === 1 ? 'session' : 'sessions'}`
					: `Failed to ${verb} ${failedIds.length} of ${ids.length} sessions`
			);
		}

		await Promise.all([invalidate('inbox:sessions'), invalidate('account:storage')]);
	}

	function archiveSessionRow(id: string, archived: boolean, event: MouseEvent) {
		event.preventDefault();
		event.stopPropagation();
		void doArchiveSessions([id], archived);
	}

	function archiveSelected() {
		if (selectedIds.size === 0) return;
		// In the archived view the bulk action unarchives; everywhere else it archives.
		void doArchiveSessions([...selectedIds], activeFilter !== 'archived');
	}

	function toggleSidebar() {
		sidebarCollapsed = !sidebarCollapsed;
		try {
			localStorage.setItem(SIDEBAR_KEY, sidebarCollapsed ? '1' : '0');
		} catch {}
	}

	function clampSidebarWidth(width: number): number {
		return Math.min(SIDEBAR_MAX_WIDTH, Math.max(SIDEBAR_MIN_WIDTH, width));
	}

	function saveSidebarWidth() {
		try {
			localStorage.setItem(SIDEBAR_WIDTH_KEY, String(sidebarWidth));
		} catch {}
	}

	function startSidebarResize(event: PointerEvent) {
		if (effectiveSidebarCollapsed || !isDesktop) return;

		const handle = event.currentTarget as HTMLElement;
		handle.setPointerCapture(event.pointerId);
		isResizing = true;

		const startX = event.clientX;
		const startWidth = sidebarWidth;

		const onMove = (ev: PointerEvent) => {
			sidebarWidth = clampSidebarWidth(startWidth + (ev.clientX - startX));
		};

		const onEnd = (ev: PointerEvent) => {
			isResizing = false;
			handle.releasePointerCapture(ev.pointerId);
			handle.removeEventListener('pointermove', onMove);
			handle.removeEventListener('pointerup', onEnd);
			handle.removeEventListener('pointercancel', onEnd);
			document.body.style.cursor = '';
			document.body.style.userSelect = '';
			saveSidebarWidth();
		};

		document.body.style.cursor = 'col-resize';
		document.body.style.userSelect = 'none';
		handle.addEventListener('pointermove', onMove);
		handle.addEventListener('pointerup', onEnd);
		handle.addEventListener('pointercancel', onEnd);
	}

	const sidebarStyle = $derived.by(() => {
		if (effectiveSidebarCollapsed) return 'width: 0px';
		return `--sidebar-width: ${sidebarWidth}px`;
	});

	function initialVisibleSessionIds(sessions: SessionRow[]): string[] {
		const ids: string[] = [];
		for (const session of sessions) {
			ids.push(session.id);
			if (ids.length >= INITIAL_VISIBLE_SESSION_HINT) break;
		}
		return ids;
	}

	$effect(() => {
		const scrollRoot = sessionScrollEl;
		const sessions = orderedSessions;
		const sidebarVisible = !effectiveSidebarCollapsed && (!showMobileDetail || isDesktop);

		if (!scrollRoot || !sidebarVisible || sessions.length === 0) {
			visibleSessionIds = [];
			return;
		}

		visibleSessionIds = initialVisibleSessionIds(sessions);

		const visibility = new Map<string, boolean>();
		for (const session of sessions) {
			visibility.set(session.id, false);
		}

		const observer = new IntersectionObserver(
			(entries) => {
				let changed = false;
				for (const entry of entries) {
					const sessionId = entry.target.getAttribute('data-session-id');
					if (!sessionId || !visibility.has(sessionId)) continue;
					const nextVisible = entry.isIntersecting;
					if (visibility.get(sessionId) === nextVisible) continue;
					visibility.set(sessionId, nextVisible);
					changed = true;
				}
				if (changed) {
					// Use the effect-local snapshot, not live `orderedSessions`,
					// so a late observer callback can't emit IDs from a newer filter.
					visibleSessionIds = sessions
						.filter((session) => visibility.get(session.id))
						.map((session) => session.id);
				}
			},
			{
				root: scrollRoot,
				rootMargin: VISIBLE_SESSION_ROOT_MARGIN,
				threshold: 0
			}
		);

		const items = scrollRoot.querySelectorAll<HTMLElement>('[data-session-id]');
		for (const item of items) observer.observe(item);

		return () => observer.disconnect();
	});

	onMount(() => {
		try {
			sidebarCollapsed = localStorage.getItem(SIDEBAR_KEY) === '1';
			const savedWidth = Number(localStorage.getItem(SIDEBAR_WIDTH_KEY));
			if (Number.isFinite(savedWidth)) {
				sidebarWidth = clampSidebarWidth(savedWidth);
			}
		} catch {}

		const desktopQuery = window.matchMedia('(min-width: 640px)');
		const updateDesktop = () => {
			isDesktop = desktopQuery.matches;
		};
		updateDesktop();
		desktopQuery.addEventListener('change', updateDesktop);
		return () => {
			cancelHover();
			desktopQuery.removeEventListener('change', updateDesktop);
		};
	});
</script>

{#snippet heading(text: string)}
	<h3 class="text-[12px] font-semibold text-slate-500 dark:text-slate-400">{text}</h3>
{/snippet}

{#if effectiveSidebarCollapsed && isDesktop}
	<button
		type="button"
		onclick={toggleSidebar}
		title="Show sessions"
		aria-label="Show sessions"
		aria-expanded={false}
		class="absolute left-4 top-4 z-30 hidden items-center gap-2 rounded-lg border border-slate-200 bg-white/95 px-3 py-1.5 text-sm font-semibold text-slate-700 shadow-md backdrop-blur-sm transition-colors hover:border-blue-200 hover:bg-blue-50 hover:text-slate-900 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-blue-500 dark:border-slate-700 dark:bg-slate-900/95 dark:text-slate-200 dark:hover:border-blue-900 dark:hover:bg-blue-950/80 dark:hover:text-slate-100 sm:inline-flex"
	>
		<Inbox class="h-4 w-4 text-[#2563eb] dark:text-blue-300" />
		<span>Sessions</span>
		<span
			class="rounded-full bg-blue-50 px-2 py-0.5 text-xs font-medium text-[#2563eb] dark:bg-blue-950/60 dark:text-blue-300"
		>
			{activeSessionCount} active
		</span>
		<ChevronRight class="h-4 w-4 text-slate-400 dark:text-slate-500" />
	</button>
{/if}

<div
	class="relative flex shrink-0 flex-col min-h-0 overflow-hidden border-slate-200 bg-white dark:border-slate-800 dark:bg-slate-950
		{showMobileDetail ? 'hidden sm:flex' : 'flex w-full'}
		{effectiveSidebarCollapsed
		? 'sm:w-0 sm:border-0'
		: 'w-full sm:w-[var(--sidebar-width)] sm:border-r'}
		{!isResizing && !effectiveSidebarCollapsed
		? 'transition-[width,border-color] duration-300 ease-in-out'
		: ''}"
	style={sidebarStyle}
	aria-hidden={effectiveSidebarCollapsed || (!isDesktop && showMobileDetail)}
>
	<div class="min-w-0 border-b border-slate-200 px-4 pb-3.5 pt-4 dark:border-slate-800 sm:px-4">
		<div class="flex items-center justify-between gap-2">
			<div class="flex min-w-0 items-center gap-2">
				<h2 class="text-[15px] font-semibold tracking-tight text-slate-900 dark:text-slate-100">
					Sessions
				</h2>
				<span
					class="rounded-full bg-blue-50 px-2 py-0.5 text-[11px] font-medium text-[#2563eb] dark:bg-blue-950/60 dark:text-blue-300"
				>
					{activeSessionCount} active
				</span>
			</div>
			<button
				type="button"
				onclick={toggleSidebar}
				title="Hide sessions"
				aria-label="Hide sessions"
				aria-expanded={true}
				class="hidden shrink-0 rounded p-1 text-slate-400 transition-colors hover:bg-slate-100 hover:text-slate-600 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-blue-500 dark:hover:bg-slate-800 dark:hover:text-slate-300 sm:block"
			>
				<ChevronLeft class="h-4 w-4" />
			</button>
		</div>
		<nav class="mt-1 flex gap-4 text-[13px]" aria-label="Overview">
			{#each [{ href: '/portal/brief', label: 'Daily brief', Icon: Newspaper }, { href: '/portal/history', label: 'History', Icon: History }] as { href, label, Icon } (href)}
				<a
					{href}
					aria-current={$page.url.pathname === href ? 'page' : undefined}
					class="inline-flex items-center gap-1.5 text-[#2563eb] hover:underline dark:text-blue-300"
				>
					<Icon class="h-3.5 w-3.5" />
					{label}
				</a>
			{/each}
		</nav>

		<div class="mt-3.5 flex items-center gap-2">
			<div class="relative min-w-0 flex-1" bind:this={filterMenuEl}>
				<button
					type="button"
					onclick={() => (filterMenuOpen = !filterMenuOpen)}
					aria-haspopup="listbox"
					aria-expanded={filterMenuOpen}
					class="inline-flex w-full min-w-0 items-center justify-between gap-2 rounded-lg border border-slate-200 bg-white px-3 py-1.5 text-[13px] font-medium text-slate-700 transition-colors hover:border-slate-300 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-blue-500 dark:border-slate-700 dark:bg-slate-900 dark:text-slate-200 dark:hover:border-slate-600"
				>
					<span class="truncate">{activeFilterLabel}</span>
					<ChevronDown
						class="h-4 w-4 shrink-0 text-slate-400 transition-transform dark:text-slate-500 {filterMenuOpen
							? 'rotate-180'
							: ''}"
					/>
				</button>
				{#if filterMenuOpen}
					<div
						role="listbox"
						aria-label="Filter sessions"
						class="absolute left-0 right-0 top-[calc(100%+4px)] z-30 overflow-hidden rounded-lg border border-slate-200 bg-white py-1 shadow-lg dark:border-slate-700 dark:bg-slate-900"
					>
						{#each FILTER_OPTIONS as filter (filter.id)}
							<button
								type="button"
								role="option"
								aria-selected={activeFilter === filter.id}
								onclick={() => selectFilter(filter.id)}
								class="flex w-full items-center justify-between gap-2 px-3 py-1.5 text-left text-[13px] transition-colors {activeFilter ===
								filter.id
									? 'bg-blue-50 font-medium text-[#2563eb] dark:bg-blue-950/50 dark:text-blue-300'
									: 'text-slate-700 hover:bg-slate-50 dark:text-slate-300 dark:hover:bg-slate-800'}"
							>
								<span class="flex min-w-0 items-center gap-2">
									{#if filter.icon === 'mail'}
										<Mail class="h-3.5 w-3.5 shrink-0" aria-hidden="true" />
									{/if}
									<span class="truncate">{filter.label}</span>
								</span>
								{#if activeFilter === filter.id}
									<Check class="h-3.5 w-3.5 shrink-0" aria-hidden="true" />
								{/if}
							</button>
						{/each}
					</div>
				{/if}
			</div>
			{#if availableSessions.length > 0 && !selectionMode}
				<button
					type="button"
					onclick={enterSelectionMode}
					class="shrink-0 whitespace-nowrap border-l border-slate-200 pl-2.5 text-[13px] font-medium text-slate-600 transition-colors hover:text-slate-900 dark:border-slate-700 dark:text-slate-300 dark:hover:text-slate-100"
				>
					Select
				</button>
			{/if}
		</div>

		{#if availableSessions.length > 0 && selectionMode}
			<div class="mt-3 flex min-h-[28px] flex-wrap items-center justify-between gap-2">
				<div class="flex min-w-0 items-center gap-2 text-[13px]">
					<span class="shrink-0 whitespace-nowrap font-medium text-slate-700 dark:text-slate-200">
						{selectedIds.size} selected
					</span>
					<button
						type="button"
						onclick={toggleSelectAll}
						class="shrink-0 whitespace-nowrap text-[#2563eb] transition-colors hover:text-blue-700 dark:text-blue-300 dark:hover:text-blue-200"
					>
						{allFilteredSelected ? 'Clear' : 'Select all'}
					</button>
				</div>
				<div class="flex shrink-0 items-center gap-1.5">
					<button
						type="button"
						onclick={archiveSelected}
						disabled={selectedIds.size === 0}
						class="inline-flex shrink-0 items-center gap-1 whitespace-nowrap rounded-md px-2 py-1 text-[13px] font-medium text-slate-600 transition-colors hover:bg-slate-100 disabled:cursor-not-allowed disabled:opacity-40 dark:text-slate-300 dark:hover:bg-slate-800"
					>
						{#if activeFilter === 'archived'}
							<ArchiveRestore class="h-3.5 w-3.5" />
							Unarchive
						{:else}
							<Archive class="h-3.5 w-3.5" />
							Archive
						{/if}
					</button>
					<button
						type="button"
						onclick={confirmDeleteSelected}
						disabled={selectedIds.size === 0}
						class="inline-flex shrink-0 items-center gap-1 whitespace-nowrap rounded-md px-2 py-1 text-[13px] font-medium text-red-600 transition-colors hover:bg-red-50 disabled:cursor-not-allowed disabled:opacity-40 dark:text-red-300 dark:hover:bg-red-950/40"
					>
						<Trash2 class="h-3.5 w-3.5" />
						Delete
					</button>
					<button
						type="button"
						onclick={exitSelectionMode}
						class="shrink-0 rounded-md px-2 py-1 text-[13px] font-medium text-slate-600 transition-colors hover:bg-slate-100 dark:text-slate-300 dark:hover:bg-slate-800"
					>
						Cancel
					</button>
				</div>
			</div>
			{#if approvableCount}
				<button
					type="button"
					onclick={reviewSelected}
					disabled={!$e2eeConfig.publicKeyJwk && Boolean($e2eePrivateKey)}
					class="mt-2 w-full rounded-lg bg-blue-600 px-3 py-2 text-sm font-semibold text-white hover:bg-blue-700 disabled:opacity-50"
				>
					Review and approve {approvableCount}
				</button>
			{/if}
			{#if needsSetup}
				<p class="mt-1 text-xs text-slate-500 dark:text-slate-400">
					Add your sending or payment credentials in <a class="underline" href="/portal/account"
						>Account</a
					> to approve the rest.
				</p>
			{/if}
		{/if}
	</div>

	<div bind:this={sessionScrollEl} class="min-w-0 flex-1 overflow-y-auto px-3 py-2.5 sm:px-3">
		{#if filteredSessions.length === 0}
			<div class="px-1 py-6">
				<p class="text-sm font-medium text-slate-700 dark:text-slate-200">{emptyState.title}</p>
				<p class="mt-1 text-sm text-slate-500 dark:text-slate-400">
					{emptyState.description}
				</p>
			</div>
		{:else}
			{#if sectioned && !selectionMode}
				<RuleMatches
					{sessions}
					{encryptedRules}
					emailSummaries={cloudflareEmailConfigured ? emailDraftSummaries : {}}
					spendSummaries={stripeConfigured ? spendRequestSummaries : {}}
					titles={decryptedSessions}
				/>
			{/if}
			{#if sectioned}
				<div class="flex items-center gap-2 px-1 pb-2">
					{#if needsCount}
						{@render heading('Needs you')}
						<span
							class="rounded-full bg-amber-100 px-1.5 text-[11px] font-semibold text-amber-800 dark:bg-amber-950 dark:text-amber-300"
							>{needsCount}</span
						>
					{:else}
						<CircleCheck class="h-4 w-4 text-emerald-600 dark:text-emerald-400" />
						<p class="text-[13px] text-slate-600 dark:text-slate-300">Nothing needs you</p>
					{/if}
				</div>
			{/if}
			<ul class="space-y-1.5">
				{#each orderedSessions as session, index (session.id)}
					{#if sectioned && index === needsCount}
						<li class="px-1 pb-0.5 {needsCount ? 'pt-3' : ''}">
							{@render heading('Everything else')}
						</li>
					{/if}
					{@const earlier = arrangement.earlier.get(session.id)}
					{@const isCurrent = activeSessionId === session.id}
					{@const isPending =
						activeSessionId !== session.id &&
						(pendingSessionId ?? navigatingToSessionId) === session.id}
					{@const meta = sessionMeta(session)}
					{@const title = meta.title}
					{@const emailDraft = emailDraftSummaries[session.id]}
					{@const spendRequest = spendRequestSummaries[session.id]}
					{@const summary = displaySessionCardSummary(session, emailDraft)}
					{@const agentName = emailDraft || spendRequest ? null : meta.agentName}
					{@const iconKind = sessionIconKind(session, emailDraft, spendRequest)}
					{@const isSelected = selectedIds.has(session.id)}
					<li data-session-id={session.id}>
						<div
							class="group relative rounded-[10px] border transition-colors {selectionMode &&
							isSelected
								? 'border-[#2563eb]/60 bg-[#eff6ff] dark:border-blue-400/50 dark:bg-blue-950/40'
								: (pendingSessionId ?? navigatingToSessionId ?? activeSessionId) === session.id
									? 'border-[#2563eb]/35 bg-[#eff6ff] dark:border-blue-400/40 dark:bg-blue-950/40'
									: 'border-slate-200 bg-white hover:border-slate-300 hover:bg-slate-50/80 dark:border-slate-800 dark:bg-slate-900 dark:hover:border-slate-700 dark:hover:bg-slate-800/60'}"
						>
							<a
								href="/portal/{session.id}"
								draggable="false"
								data-sveltekit-preload-data="off"
								onpointerenter={(event) => hoverSession(session.id, event)}
								onpointerleave={cancelHover}
								onfocus={() => preloadSession(session.id)}
								aria-current={isCurrent ? 'page' : undefined}
								aria-busy={isPending}
								onpointerdown={(event) => startSessionPointer(session.id, event)}
								onpointermove={moveSessionPointer}
								onpointerup={moveSessionPointer}
								onpointercancel={cancelSessionPointer}
								onclick={(event) => handleSessionClick(session.id, event)}
								class="flex select-none items-start gap-3 px-3 py-2.5 pr-10 text-left [-webkit-user-drag:none]"
							>
								{#if selectionMode}
									<span
										class="mt-0.5 flex h-8 w-8 shrink-0 items-center justify-center"
										aria-hidden="true"
									>
										<span
											class="flex h-5 w-5 items-center justify-center rounded-[6px] border-2 transition-colors {isSelected
												? 'border-[#2563eb] bg-[#2563eb] text-white dark:border-blue-400 dark:bg-blue-500'
												: 'border-slate-300 bg-white dark:border-slate-600 dark:bg-slate-900'}"
										>
											{#if isSelected}
												<Check class="h-3.5 w-3.5" />
											{/if}
										</span>
									</span>
								{:else}
									<span
										class="mt-0.5 flex h-8 w-8 shrink-0 items-center justify-center rounded-[8px] {iconContainerClass(
											iconKind
										)}"
										aria-hidden="true"
									>
										{#if iconKind === 'server'}
											<Server class="h-4 w-4" />
										{:else if iconKind === 'warning'}
											<TriangleAlert class="h-4 w-4" />
										{:else if iconKind === 'document'}
											<FileText class="h-4 w-4" />
										{:else if iconKind === 'chart'}
											<BarChart3 class="h-4 w-4" />
										{:else if iconKind === 'email'}
											<Mail class="h-4 w-4" />
										{:else if iconKind === 'question'}
											<CircleHelp class="h-4 w-4" />
										{:else if iconKind === 'payment'}
											<CreditCard class="h-4 w-4" />
										{:else}
											<Inbox class="h-4 w-4" />
										{/if}
									</span>
								{/if}

								<span class="min-w-0 flex-1">
									<span
										class="block truncate text-[14px] font-semibold leading-5 text-slate-900 dark:text-slate-100"
										{title}
									>
										{title}
									</span>
									{#if agentName}
										<span
											class="mt-0.5 block truncate text-[12px] text-slate-500 dark:text-slate-400"
											>{agentName}</span
										>
									{/if}
									{#if meta.summaryPending}
										<span class="mt-0.5 block h-10 space-y-2 pt-1.5" aria-hidden="true">
											<span class="block h-2.5 rounded bg-slate-100 dark:bg-slate-800"></span>
											<span class="block h-2.5 w-2/3 rounded bg-slate-100 dark:bg-slate-800"></span>
										</span>
									{:else if meta.recipient}
										<span
											class="mt-0.5 block truncate text-[13px] leading-5 text-slate-600 dark:text-slate-300"
											title={meta.recipient}
										>
											<span class="text-slate-400 dark:text-slate-500">To</span>
											{meta.recipient}
										</span>
										{#if summary}
											<span
												class="block truncate text-[13px] leading-5 text-slate-500 dark:text-slate-400"
												>{summary}</span
											>
										{/if}
									{:else if summary}
										<span
											class="mt-0.5 line-clamp-2 break-words text-[13px] leading-5 text-slate-600 dark:text-slate-300"
											>{summary}</span
										>
									{/if}
									<span
										class="mt-1.5 inline-flex min-w-0 flex-wrap items-center pr-14 text-[12px] text-slate-500 dark:text-slate-400"
									>
										{#each sessionMetadataParts(session, emailDraft, spendRequest) as part, index (index)}
											{#if index > 0}
												<span
													class="shrink-0 px-1 text-[10px] leading-none text-slate-300 dark:text-slate-600"
													aria-hidden="true">·</span
												>
											{/if}
											{#if part.kind === 'email-draft'}
												<span class="inline-flex shrink-0 items-center">
													<span>Email</span>
													<span
														class="px-1 text-[10px] leading-none text-slate-300 dark:text-slate-600"
														aria-hidden="true">·</span
													>
													<span class={emailDraftStatusClass(part.status)}
														>{emailDraftStatusLabel(part.status)}</span
													>
												</span>
											{:else if part.kind === 'spend-request'}
												<span class="inline-flex shrink-0 items-center">
													<span>Payment</span>
													<span
														class="px-1 text-[10px] leading-none text-slate-300 dark:text-slate-600"
														aria-hidden="true">·</span
													>
													<span class={spendRequestStatusClass(part.status)}
														>{spendRequestStatusLabel(part.status)}</span
													>
												</span>
											{:else if part.kind === 'problem'}
												<span class="shrink-0 font-medium text-orange-600 dark:text-orange-400"
													>Problem</span
												>
											{:else if part.kind === 'question'}
												<span
													class="shrink-0 {part.status === 'pending'
														? 'font-medium text-amber-600 dark:text-amber-400'
														: ''}"
													>{part.status === 'pending'
														? 'Needs your answer'
														: part.status === 'answered'
															? 'Answered'
															: part.status === 'withdrawn'
																? 'Withdrawn'
																: 'Expired'}</span
												>
											{:else}
												<span
													class="shrink-0 {part.unread
														? 'font-medium text-[#2563eb] dark:text-blue-300'
														: ''}">{part.text}</span
												>
											{/if}
										{/each}
									</span>
								</span>
							</a>

							{#if !session.is_read}
								<span
									class="absolute right-4 top-1/2 h-2 w-2 -translate-y-1/2 rounded-full bg-[#2563eb] dark:bg-blue-400"
									aria-hidden="true"
								></span>
							{/if}

							{#if !selectionMode}
								<div
									class="absolute bottom-2 right-2 flex shrink-0 items-center gap-0.5 transition-opacity sm:opacity-0 sm:group-hover:opacity-100"
								>
									{#if isPending}
										<span
											class="inline-flex h-7 w-7 items-center justify-center rounded-md bg-white/90 text-[#2563eb] shadow-sm dark:bg-slate-900/90 dark:text-blue-300"
											aria-label="Loading session"
										>
											<LoaderCircle class="h-3.5 w-3.5 animate-spin" />
										</span>
									{:else}
										<button
											type="button"
											class="rounded-md p-1.5 text-slate-400 transition-colors hover:bg-blue-50 hover:text-[#2563eb] disabled:opacity-50 dark:text-slate-500 dark:hover:bg-blue-950/40 dark:hover:text-blue-300"
											title={session.is_read ? 'Mark as unread' : 'Mark as read'}
											aria-label={session.is_read ? 'Mark as unread' : 'Mark as read'}
											disabled={markingReadSessionId === session.id}
											onclick={(event) => setSessionReadState(session.id, !session.is_read, event)}
										>
											{#if session.is_read}
												<Mail class="h-3.5 w-3.5" />
											{:else}
												<MailOpen class="h-3.5 w-3.5" />
											{/if}
										</button>
										<button
											type="button"
											class="rounded-md p-1.5 text-slate-400 transition-colors hover:bg-slate-100 hover:text-slate-700 dark:text-slate-500 dark:hover:bg-slate-800 dark:hover:text-slate-200"
											title={session.is_archived ? 'Unarchive session' : 'Archive session'}
											aria-label={session.is_archived ? 'Unarchive session' : 'Archive session'}
											onclick={(event) =>
												archiveSessionRow(session.id, !session.is_archived, event)}
										>
											{#if session.is_archived}
												<ArchiveRestore class="h-3.5 w-3.5" />
											{:else}
												<Archive class="h-3.5 w-3.5" />
											{/if}
										</button>
										<button
											type="button"
											class="rounded-md p-1.5 text-slate-400 transition-colors hover:bg-red-50 hover:text-red-600 dark:text-slate-500 dark:hover:bg-red-950/40 dark:hover:text-red-300"
											title="Delete session"
											aria-label="Delete session"
											onclick={(event) => confirmDeleteSession(session.id, event)}
										>
											<Trash2 class="h-3.5 w-3.5" />
										</button>
									{/if}
								</div>
							{/if}
						</div>
						{#if earlier}
							<button
								type="button"
								onclick={() => toggleJob(earlier.key)}
								aria-expanded={earlier.expanded}
								class="mt-0.5 flex w-full items-center gap-1 rounded-md px-3 py-1 text-left text-[12px] text-slate-500 transition-colors hover:text-slate-800 dark:text-slate-400 dark:hover:text-slate-200"
							>
								<ChevronRight
									class="h-3.5 w-3.5 transition-transform {earlier.expanded ? 'rotate-90' : ''}"
								/>
								{earlier.count} earlier{earlier.unread ? ` · ${earlier.unread} unread` : ''}
							</button>
						{/if}
					</li>
				{/each}
			</ul>
		{/if}
	</div>

	{#if SIDEBAR_ARCHIVE_FILTER_ENABLED}
		<div
			class="border-t border-slate-200 bg-white px-4 py-2.5 dark:border-slate-800 dark:bg-slate-950 sm:px-4"
		>
			<button
				type="button"
				onclick={() => {
					activeFilter = 'archived';
				}}
				class="flex w-full items-center justify-between gap-2 text-[13px] text-slate-600 transition-colors hover:text-slate-900 dark:text-slate-400 dark:hover:text-slate-200"
			>
				<span class="flex items-center gap-2">
					<Archive class="h-4 w-4 text-slate-400 dark:text-slate-500" />
					View archived sessions
				</span>
				<ChevronRight class="h-4 w-4 text-slate-400 dark:text-slate-500" />
			</button>
		</div>
	{/if}

	{#if !effectiveSidebarCollapsed}
		<button
			type="button"
			class="absolute inset-y-0 -right-1 z-10 hidden w-2 touch-none cursor-col-resize group sm:block"
			aria-label="Resize sidebar"
			onpointerdown={startSidebarResize}
		>
			<span
				class="absolute inset-y-0 left-1/2 w-px -translate-x-1/2 bg-slate-200 transition-colors group-hover:bg-[#2563eb]/50 group-active:bg-[#2563eb] dark:bg-slate-800 dark:group-hover:bg-blue-400/50 dark:group-active:bg-blue-400"
			></span>
		</button>
	{/if}
</div>

<AlertDialog.Root
	bind:open={deleteDialogOpen}
	onOpenChange={(open) => {
		if (!open) deleteTargetIds = [];
	}}
>
	<AlertDialog.Content>
		<AlertDialog.Header>
			<AlertDialog.Title>
				{deleteTargetIds.length > 1
					? `Delete ${deleteTargetIds.length} sessions?`
					: 'Delete session?'}
			</AlertDialog.Title>
			<AlertDialog.Description>
				{deleteTargetIds.length > 1
					? 'This removes the selected sessions and all their artifacts. This cannot be undone.'
					: 'This removes the session and all artifacts. This cannot be undone.'}
			</AlertDialog.Description>
		</AlertDialog.Header>
		<AlertDialog.Footer>
			<AlertDialog.Cancel>Cancel</AlertDialog.Cancel>
			<AlertDialog.Action on:click={doDeleteSessions}>
				{deleteTargetIds.length > 1 ? `Delete ${deleteTargetIds.length}` : 'Delete'}
			</AlertDialog.Action>
		</AlertDialog.Footer>
	</AlertDialog.Content>
</AlertDialog.Root>

{#if batch}
	<BulkApproval targets={batch.targets} skipped={batch.skipped} onclose={finishBatch} />
{/if}
