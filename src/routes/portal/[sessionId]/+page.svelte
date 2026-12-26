<script lang="ts">
	import { needsYouTitlePrefix } from '$lib/portal/sidebar-filter';
	import { goto } from '$app/navigation';
	import { navigating, page } from '$app/state';
	import { fetchAndDecryptArtifactBytes } from '$lib/artifact-bytes';
	import { previewKindFor } from '$lib/artifacts';
	import ArtifactDocument from '$lib/components/portal/ArtifactDocument.svelte';
	import EmailDraftReviewPanel from '$lib/components/portal/EmailDraftReviewPanel.svelte';
	import HtmlPreviewOpenInTabButton from '$lib/components/portal/HtmlPreviewOpenInTabButton.svelte';
	import WithdrawnNote from '$lib/components/portal/WithdrawnNote.svelte';
	import ReplyPanel from '$lib/components/portal/ReplyPanel.svelte';
	import SessionFileTabs from '$lib/components/portal/SessionFileTabs.svelte';
	import SessionInfoPanel from '$lib/components/portal/SessionInfoPanel.svelte';
	import SpendRequestReviewPanel from '$lib/components/portal/SpendRequestReviewPanel.svelte';
	import Button from '$lib/components/ui/button/button.svelte';
	import { e2eeConfig, e2eePrivateKey } from '$lib/e2ee-store';
	import type { DecryptedEmailDraftFields } from '$lib/email-draft-decrypt';
	import { ENSURE_E2EE_UNLOCK_KEY, type EnsureE2eeUnlock } from '$lib/portal-context';
	import {
		emailDraftForActiveSession,
		emptySessionDetailViewState,
		sessionDetailViewFromCache
	} from '$lib/portal/session-detail-view-state';
	import { isPlaceholderSummary } from '$lib/portal/delivery-excerpt';
	import { initialFileId, openDocument } from '$lib/portal/session-files';
	import { buildSessionActivityLines } from '$lib/session-activity';
	import { getSessionDetailCache, sessionDetailCacheKey } from '$lib/session-detail-cache';
	import { loadSessionMetadata, warmArtifactBytes } from '$lib/session-prefetch';
	import ArrowLeft from '@lucide/svelte/icons/arrow-left';
	import Download from '@lucide/svelte/icons/download';
	import Info from '@lucide/svelte/icons/info';
	import LockKeyhole from '@lucide/svelte/icons/lock-keyhole';
	import Maximize2 from '@lucide/svelte/icons/maximize-2';
	import Minimize2 from '@lucide/svelte/icons/minimize-2';
	import { getContext, onMount, untrack } from 'svelte';
	import type { PageData } from './$types';

	const INFO_OPEN_KEY = 'arelay.session-info-open';
	const FILE_PANEL_ID = 'session-file-panel';

	let { data }: { data: PageData } = $props();

	const ensureE2eeUnlocked = getContext<EnsureE2eeUnlock>(ENSURE_E2EE_UNLOCK_KEY);
	const navigatingToSessionId = $derived(navigating.to?.params?.sessionId);
	const isSwitchingSession = $derived(
		Boolean(navigatingToSessionId && navigatingToSessionId !== data.session.id)
	);

	let darkMode = $state(false);
	let decryptedSession = $state<{ title: string; summary: string | null } | null>(null);
	let decryptedArtifacts = $state<Record<string, { filename: string; contentType: string }>>({});
	// The session whose title and file names have been decrypted, as far as possible.
	let readySessionId = $state<string | null>(null);
	// Keep the record and its plaintext together across a background refresh.
	let displayedDraft = $state.raw<PageData['emailDraft']>(null);
	let decryptingDraft = $state(false);
	let decryptedEmailDraft = $state<DecryptedEmailDraftFields | null>(null);
	// The session id `decryptedEmailDraft` was produced for. `data` updates
	// synchronously on navigation but the decrypt effect lags, so without this
	// the review panel can briefly receive a previous session's draft and latch
	// onto it. See emailDraftForActiveSession for the full rationale.
	let decryptedEmailDraftSessionId = $state<string | null>(null);

	const activeEmailDraft = $derived(
		emailDraftForActiveSession(decryptedEmailDraft, decryptedEmailDraftSessionId, data.session.id)
	);

	const emailDraftNeedsUnlock = $derived(Boolean(data.emailDraft && !activeEmailDraft));

	const files = $derived(
		data.artifacts.map((artifact) => {
			const meta = decryptedArtifacts[artifact.id];
			return {
				id: artifact.id,
				artifact,
				readable: Boolean(meta),
				filename: meta?.filename ?? 'Encrypted file',
				contentType: meta?.contentType ?? 'application/octet-stream',
				kind: meta ? previewKindFor(meta.filename, meta.contentType) : ('none' as const),
				sizeBytes: artifact.size_bytes
			};
		})
	);

	let chosenFileId = $state<string | null>(null);
	let openFileIds = $state.raw<string[]>([]);
	let htmlSources = $state.raw<Record<string, string>>({});
	let expanded = $state(false);
	let infoOpen = $state(false);

	const isReview = $derived(Boolean(data.emailDraft || data.spendRequest));
	const isQuestion = $derived(data.session.delivery_type === 'question');
	const canReply = $derived(!isReview && Boolean(data.session.encrypted_reply_key));
	const requestedFileId = $derived(
		chosenFileId ?? page.state.fileId ?? page.url.searchParams.get('file')
	);
	const selectedFile = $derived.by(() => {
		if (isReview || !$e2eePrivateKey || readySessionId !== data.session.id) return null;
		const id = initialFileId(files, requestedFileId);
		return files.find((file) => file.id === id) ?? null;
	});
	const openFiles = $derived(
		files.filter(
			(file) => file.readable && (file.id === selectedFile?.id || openFileIds.includes(file.id))
		)
	);

	$effect(() => {
		const id = selectedFile?.id;
		if (id)
			openFileIds = openDocument(
				untrack(() => openFileIds),
				id
			);
	});

	let lastSessionId: string | null = null;
	$effect.pre(() => {
		const sessionId = data.session.id;
		if (lastSessionId !== null && lastSessionId !== sessionId) {
			chosenFileId = null;
			openFileIds = [];
			htmlSources = {};
			if (!isWideScreen()) infoOpen = false;
		}
		lastSessionId = sessionId;
	});

	function selectFile(id: string) {
		chosenFileId = id;
		const url = new URL(page.url.href);
		url.searchParams.set('file', id);
		// Shallow, so switching files makes no request. Back leaves the session instead of
		// stepping through its files, and returning to it restores the file from the state.
		void goto(url, { shallow: true, replace: true, state: { fileId: id } });
	}

	// Below this width the info panel covers the document, so it always starts closed there.
	function isWideScreen(): boolean {
		return window.matchMedia('(min-width: 1024px)').matches;
	}

	function toggleInfo() {
		infoOpen = !infoOpen;
		if (isWideScreen()) localStorage.setItem(INFO_OPEN_KEY, infoOpen ? '1' : '0');
	}

	function handleKeydown(event: KeyboardEvent) {
		if (event.key !== 'Escape') return;
		if (expanded) expanded = false;
		else if (infoOpen && !isWideScreen()) infoOpen = false;
	}

	$effect(() => {
		const privateKey = $e2eePrivateKey;
		const emailDraft = data.emailDraft;
		const sessionId = data.session.id;
		const sessionUpdatedAt = data.session.updated_at;
		const cacheKey = sessionDetailCacheKey(sessionUpdatedAt, emailDraft?.updated_at ?? null);

		if (!privateKey) {
			decryptingDraft = false;
			displayedDraft = null;
			const locked = emptySessionDetailViewState();
			decryptedSession = locked.session;
			decryptedArtifacts = locked.artifacts;
			decryptedEmailDraft = locked.emailDraft;
			decryptedEmailDraftSessionId = sessionId;
			readySessionId = null;
			return;
		}

		const cached = getSessionDetailCache(sessionId, cacheKey);
		const view = sessionDetailViewFromCache(Boolean(emailDraft), cached);
		decryptingDraft = Boolean(emailDraft && !view.emailDraft);
		// A refresh of the open session keeps what is on screen until the new version is decrypted.
		if (view.session || untrack(() => readySessionId) !== sessionId) {
			decryptedSession = view.session;
			decryptedArtifacts = view.artifacts;
		}
		if (!emailDraft || view.emailDraft) {
			displayedDraft = emailDraft;
			decryptedEmailDraft = view.emailDraft;
			decryptedEmailDraftSessionId = sessionId;
		}

		let cancelled = false;
		void loadSessionMetadata(data, privateKey).then((detail) => {
			if (cancelled) return;
			decryptingDraft = false;
			if (!detail) return;
			decryptedSession = detail.session;
			decryptedArtifacts = detail.artifacts;
			readySessionId = sessionId;
			displayedDraft = emailDraft;
			decryptedEmailDraft = detail.emailDraft ?? null;
			decryptedEmailDraftSessionId = sessionId;
		});
		void warmArtifactBytes(data.artifacts, privateKey, () => cancelled);
		return () => {
			cancelled = true;
		};
	});

	const sessionTitle = $derived(decryptedSession?.title ?? 'Encrypted delivery');
	const sessionSummary = $derived.by(() => {
		const summary = decryptedSession?.summary ?? null;
		return isPlaceholderSummary(summary) ? null : summary;
	});

	const activityLines = $derived(
		buildSessionActivityLines({
			sessionCreatedAt: data.session.created_at,
			artifacts: files,
			emailDraftCreatedAt: data.emailDraft?.created_at ?? null
		})
	);

	onMount(() => {
		const updateTheme = () => {
			darkMode = document.documentElement.classList.contains('dark');
		};
		updateTheme();
		infoOpen = isWideScreen() && localStorage.getItem(INFO_OPEN_KEY) === '1';

		const observer = new MutationObserver(updateTheme);
		observer.observe(document.documentElement, { attributes: true, attributeFilter: ['class'] });

		return () => observer.disconnect();
	});

	function unreadableFileMessage(artifact: PageData['artifacts'][number]): string {
		return artifact.encrypted_filename && artifact.encrypted_content_type
			? 'Could not decrypt this file. The agent may have used an incompatible encryption implementation. Ask it to resend with scripts/e2ee-agent-upload.mjs.'
			: 'This file’s encrypted details are incomplete. Ask the agent to resend it using the reference upload script.';
	}

	async function downloadFile(file: (typeof files)[number]) {
		const privateKey = $e2eePrivateKey;
		if (!privateKey) return;
		try {
			const plaintext = await fetchAndDecryptArtifactBytes(file.artifact, privateKey);
			const url = URL.createObjectURL(
				new Blob([plaintext as Uint8Array<ArrayBuffer>], { type: file.contentType })
			);
			const link = document.createElement('a');
			link.href = url;
			link.download = file.filename;
			document.body.appendChild(link);
			link.click();
			link.remove();
			URL.revokeObjectURL(url);
		} catch (err) {
			alert(err instanceof Error ? err.message : 'Could not decrypt file');
		}
	}
</script>

<svelte:head>
	<title>{needsYouTitlePrefix(data.sessions)}{sessionTitle} — Agent Relay</title>
</svelte:head>

<svelte:window onkeydown={handleKeydown} />

<!-- Fills the pane edge to edge, cancelling its padding. -->
<div
	class="flex flex-col bg-white transition-opacity duration-150 dark:bg-slate-950 {expanded
		? 'fixed inset-0 z-[100]'
		: 'h-full sm:-m-6 sm:h-[calc(100%+3rem)]'}"
	class:opacity-50={isSwitchingSession}
	inert={isSwitchingSession}
	aria-busy={isSwitchingSession}
>
	<div
		class="flex h-14 shrink-0 items-center gap-1 border-b border-slate-200 px-2 dark:border-slate-800 sm:pl-5 sm:pr-3"
	>
		<a
			href="/portal"
			class="inline-flex h-11 w-11 shrink-0 items-center justify-center rounded-full text-slate-700 hover:bg-slate-100 dark:text-slate-200 dark:hover:bg-slate-800 sm:hidden"
			aria-label="Back to sessions"
		>
			<ArrowLeft class="h-5 w-5" />
		</a>
		<div class="min-w-0 flex-1">
			<h1
				class="truncate text-sm font-semibold text-slate-900 dark:text-slate-100 sm:text-base"
				title={sessionTitle}
			>
				{#if data.emailDraft}
					{data.emailDraft.status === 'sent' ? 'Sent email' : 'Email draft'}
				{:else if isQuestion}
					Question
				{:else}
					{sessionTitle}
				{/if}
			</h1>
			{#if files.length === 1 && selectedFile}
				<p class="truncate text-xs text-slate-500 dark:text-slate-400">{selectedFile.filename}</p>
			{/if}
		</div>
		{#if selectedFile?.readable}
			{@const file = selectedFile}
			{#if htmlSources[file.id]}
				<HtmlPreviewOpenInTabButton sourceHtml={htmlSources[file.id]} />
			{/if}
			<Button
				variant="ghost"
				size="icon"
				title="Download {file.filename}"
				aria-label="Download {file.filename}"
				onclick={() => downloadFile(file)}
			>
				<Download class="h-4 w-4" />
			</Button>
			<Button
				variant="ghost"
				size="icon"
				class="hidden sm:inline-flex"
				title={expanded ? 'Exit full screen' : 'Full screen'}
				aria-label={expanded ? 'Exit full screen' : 'Full screen'}
				onclick={() => (expanded = !expanded)}
			>
				{#if expanded}<Minimize2 class="h-4 w-4" />{:else}<Maximize2 class="h-4 w-4" />{/if}
			</Button>
		{/if}
		<Button
			variant="ghost"
			size="icon"
			class={infoOpen ? 'bg-slate-100 dark:bg-slate-800' : ''}
			title="Session info"
			aria-label="Session info"
			aria-expanded={infoOpen}
			onclick={toggleInfo}
		>
			<Info class="h-4 w-4" />
		</Button>
	</div>

	{#if data.session.withdrawn_at}
		<WithdrawnNote
			withdrawnAt={data.session.withdrawn_at}
			reason={data.session.encrypted_withdraw_reason}
		/>
	{/if}

	{#if data.session.replaces_session_id || data.replacementId}
		<p
			class="shrink-0 border-b border-slate-200 bg-slate-50 px-4 py-2 text-sm text-slate-600 dark:border-slate-800 dark:bg-slate-900 dark:text-slate-300 sm:px-6"
		>
			{#if data.replacementId}
				A corrected version arrived.
				<a class="font-medium underline underline-offset-2" href="/portal/{data.replacementId}"
					>Open it</a
				>
			{:else}
				This corrects
				<a
					class="font-medium underline underline-offset-2"
					href="/portal/{data.session.replaces_session_id}">an earlier request</a
				>.
			{/if}
		</p>
	{/if}

	{#if isQuestion}
		<div
			class="overflow-y-auto {files.length
				? 'max-h-[60%] shrink-0 border-b border-slate-200 dark:border-slate-800'
				: 'flex-1'}"
		>
			{@render replyPanel()}
		</div>
	{/if}

	{#if selectedFile && files.length > 1}
		<SessionFileTabs
			{files}
			selectedId={selectedFile.id}
			panelId={FILE_PANEL_ID}
			onSelect={selectFile}
		/>
	{/if}

	<div class="relative flex min-h-0 {isQuestion && !files.length && !infoOpen ? '' : 'flex-1'}">
		{#if isReview}
			{#key data.session.id}
				<div
					class="min-w-0 flex-1 overflow-y-auto {data.emailDraft
						? ''
						: 'bg-slate-50 dark:bg-slate-950 sm:p-6'}"
				>
					{#if data.emailDraft && decryptingDraft && !activeEmailDraft}
						<p role="status" class="p-4 text-sm text-slate-500 dark:text-slate-400">
							Opening draft…
						</p>
					{:else if data.emailDraft}
						<EmailDraftReviewPanel
							emailDraft={activeEmailDraft && displayedDraft ? displayedDraft : data.emailDraft}
							{activeEmailDraft}
							{emailDraftNeedsUnlock}
							cloudflareEmailConfigured={data.cloudflareEmail.configured}
							sessionId={data.session.id}
							{darkMode}
							e2eeConfigured={$e2eeConfig.configured}
							encryptedReplyKey={data.session.encrypted_reply_key}
							reply={data.reply}
							onUnlock={ensureE2eeUnlocked}
						/>
					{:else if data.spendRequest}
						<SpendRequestReviewPanel
							spendRequest={data.spendRequest}
							stripeConfigured={data.stripeCredentials.configured}
							stripeTestMode={data.stripeCredentials?.testMode ?? false}
							sessionId={data.session.id}
							e2eeConfigured={$e2eeConfig.configured}
							encryptedReplyKey={data.session.encrypted_reply_key}
							reply={data.reply}
							onUnlock={ensureE2eeUnlocked}
						/>
					{/if}
				</div>
			{/key}
		{:else}
			<div
				id={FILE_PANEL_ID}
				role={files.length > 1 ? 'tabpanel' : undefined}
				aria-label={files.length > 1 ? selectedFile?.filename : undefined}
				class="relative min-w-0 flex-1"
			>
				{#if files.length === 0 && isQuestion}
					<!-- The question is above. -->
				{:else if files.length === 0}
					<p class="p-6 text-sm text-slate-500 dark:text-slate-400">
						No files in this session yet.
					</p>
				{:else if !$e2eePrivateKey}
					<div class="show-late flex h-full flex-col items-center justify-center gap-3 p-6">
						<LockKeyhole class="h-8 w-8 text-slate-400 dark:text-slate-500" aria-hidden="true" />
						<p class="text-sm text-slate-600 dark:text-slate-300">This delivery is locked.</p>
						<Button size="sm" onclick={ensureE2eeUnlocked}>Unlock to read</Button>
					</div>
				{:else if !selectedFile}
					<p
						role="status"
						class="show-late flex h-full items-center justify-center text-sm text-slate-500 dark:text-slate-400"
					>
						Opening…
					</p>
				{:else if !selectedFile.readable}
					<p
						role="alert"
						class="flex h-full items-center justify-center p-6 text-center text-sm text-red-600 dark:text-red-400"
					>
						{unreadableFileMessage(selectedFile.artifact)}
					</p>
				{/if}
				{#if $e2eePrivateKey}
					{#each openFiles as file (file.id)}
						<!-- Hidden, not removed: the frame keeps its scroll position. -->
						<div class="absolute inset-0 {file.id === selectedFile?.id ? '' : 'invisible'}">
							<ArtifactDocument
								artifact={file.artifact}
								filename={file.filename}
								contentType={file.contentType}
								kind={file.kind}
								privateKey={$e2eePrivateKey}
								{darkMode}
								hideNotice={expanded}
								onDownload={() => downloadFile(file)}
								onHtmlLoaded={(html) => (htmlSources = { ...htmlSources, [file.id]: html })}
							/>
						</div>
					{/each}
				{/if}
			</div>
		{/if}

		{#if infoOpen}
			<SessionInfoPanel
				title={sessionTitle}
				summary={sessionSummary}
				updatedAt={data.session.updated_at}
				file={selectedFile}
				activity={activityLines}
			/>
		{/if}
	</div>

	{#if canReply && !isQuestion && $e2eePrivateKey}
		<div
			class="max-h-[50%] shrink-0 overflow-y-auto border-t border-slate-200 dark:border-slate-800"
		>
			{@render replyPanel()}
		</div>
	{/if}
</div>

{#snippet replyPanel()}
	{#if data.session.encrypted_reply_key}
		{#key data.session.id}
			<ReplyPanel
				sessionId={data.session.id}
				question={isQuestion ? (decryptedSession?.title ?? null) : null}
				context={isQuestion ? sessionSummary : null}
				encryptedQuestion={data.session.encrypted_question}
				encryptedReplyKey={data.session.encrypted_reply_key}
				expiresAt={data.session.expires_at}
				withdrawnAt={data.session.withdrawn_at}
				reply={data.reply}
				onUnlock={ensureE2eeUnlocked}
			/>
		{/key}
	{/if}
{/snippet}
