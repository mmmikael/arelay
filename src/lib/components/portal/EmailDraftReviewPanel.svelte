<script lang="ts">
	import { beforeNavigate, invalidate } from '$app/navigation';
	import { navigating } from '$app/stores';
	import { onDestroy, onMount, untrack } from 'svelte';
	import { registerDraftEditor, queueDraftSave } from '$lib/email-draft-save-queue';
	import { encryptString } from '$lib/e2ee';
	import { e2eeConfig, e2eePrivateKey } from '$lib/e2ee-store';
	import { editEmailFrame } from '$lib/email-body-edit';
	import { emailDraftAgentFields, emailDraftDisplayFields } from '$lib/email-draft-decrypt';
	import {
		agentFieldsToBundle,
		bundleMatchesAgent,
		bundlesEqual,
		mergeEmailDraftBundle,
		type EmailDraftBundle
	} from '$lib/email-draft-bundle';
	import {
		buildApproveRequestInit,
		buildEditableBundle,
		buildSentEmailBundle,
		persistEmailDraftReview,
		plainTextForSend,
		reviewPayloadNeeded
	} from '$lib/email-draft-review-actions';
	import { looksLikePlainTextBody, toEmailPreviewHtmlDocument } from '$lib/preview-doc';
	import { emailHtmlHasBlockedInteractivity } from '$lib/preview-sanitize';
	import HtmlArtifactPreview from '$lib/components/portal/HtmlArtifactPreview.svelte';
	import HtmlPreviewOpenInTabButton from '$lib/components/portal/HtmlPreviewOpenInTabButton.svelte';
	import Button from '$lib/components/ui/button/button.svelte';
	import CircleAlert from '@lucide/svelte/icons/circle-alert';
	import CircleCheck from '@lucide/svelte/icons/circle-check';
	import CircleX from '@lucide/svelte/icons/circle-x';
	import LockKeyhole from '@lucide/svelte/icons/lock-keyhole';
	import Pencil from '@lucide/svelte/icons/pencil';
	import Send from '@lucide/svelte/icons/send';
	import X from '@lucide/svelte/icons/x';
	import * as AlertDialog from '$lib/components/ui/alert-dialog';
	import type { DecryptedEmailDraftFields } from '$lib/email-draft-decrypt';
	import type { EmailDraftRecord } from '$plugins/email-review-relay/server';

	const REVIEW_AUTOSAVE_MS = 800;
	// 16px on phones, so focusing a field does not zoom the page.
	const FIELD_CLASS =
		'h-10 w-full min-w-0 border-0 bg-transparent px-1.5 text-base text-slate-900 focus:bg-slate-50 dark:focus:bg-slate-900 placeholder:text-slate-400 focus:outline-none dark:text-slate-100 dark:placeholder:text-slate-500 sm:text-sm';
	const LINK_CLASS =
		'font-medium text-blue-600 underline-offset-2 hover:underline disabled:opacity-50 dark:text-blue-300';

	type Props = {
		emailDraft: EmailDraftRecord;
		activeEmailDraft: DecryptedEmailDraftFields | null;
		emailDraftNeedsUnlock: boolean;
		cloudflareEmailConfigured: boolean;
		sessionId: string;
		darkMode: boolean;
		e2eeConfigured: boolean;
		onUnlock?: () => Promise<boolean>;
	};

	let {
		emailDraft,
		activeEmailDraft,
		emailDraftNeedsUnlock,
		cloudflareEmailConfigured,
		sessionId,
		darkMode,
		e2eeConfigured,
		onUnlock
	}: Props = $props();

	// The parent keys this panel by session. Keep async actions bound to
	// that identity even if the route changes while encryption is running.
	const draftSessionId = untrack(() => sessionId);
	let disposed = false;
	beforeNavigate(({ to }) => {
		if (to?.params?.sessionId === draftSessionId || !reviewSaveTimer) return;
		clearTimeout(reviewSaveTimer);
		reviewSaveTimer = undefined;
		void persistReview();
	});
	onDestroy(() => {
		stopFrameEdit();
		disposed = true;
		clearTimeout(reviewSaveTimer);
	});

	let emailActionBusy = $state(false);
	let emailActionError = $state('');
	let approveDialogOpen = $state(false);
	let editableTo = $state('');
	let editableCc = $state('');
	let editableBcc = $state('');
	let editableFromEmail = $state('');
	let editableFromName = $state('');
	let editableSubject = $state('');
	let editableHtml = $state('');
	let showCc = $state(false);
	let showBcc = $state(false);
	let editing = $state(false);
	let bodyView = $state<'visual' | 'code'>('visual');
	// What the message frame was loaded with. Typing in the frame changes only
	// `editableHtml`; reloading the frame on each key would lose the cursor.
	let frameHtml = $state('');
	let frameVersion = $state(0);
	let discardedEdits = $state.raw<EmailDraftBundle | null>(null);
	let messageFrame: HTMLIFrameElement | undefined;
	let endFrameEdit: (() => void) | undefined;
	let loadedDraftKey = $state('');
	let loadedReviewKey = $state('');
	let reviewSaveStatus = $state<'idle' | 'saving' | 'saved' | 'error'>('idle');
	let reviewSaveError = $state('');
	let reviewSaveTimer: ReturnType<typeof setTimeout> | undefined;
	let lastPersistedReview = $state<EmailDraftBundle | null>(null);

	const canEditDraft = $derived(
		Boolean(activeEmailDraft?.html) &&
			!emailDraftNeedsUnlock &&
			(emailDraft.status === 'pending' || emailDraft.status === 'failed')
	);

	const agentBundle = $derived(
		activeEmailDraft ? agentFieldsToBundle(emailDraftAgentFields(activeEmailDraft)) : null
	);

	const editableBundle = $derived(
		buildEditableBundle({
			to: editableTo,
			cc: editableCc,
			bcc: editableBcc,
			from_email: editableFromEmail,
			from_name: editableFromName.trim() ? editableFromName.trim() : null,
			subject: editableSubject,
			html: editableHtml
		})
	);

	const draftWasEdited = $derived(
		Boolean(agentBundle) && !bundleMatchesAgent(editableBundle, agentBundle!)
	);

	const bodyIsPlainText = $derived(
		Boolean(editableHtml.trim()) && looksLikePlainTextBody(editableHtml)
	);

	function applyBundle(bundle: EmailDraftBundle) {
		editableTo = bundle.to;
		editableCc = bundle.cc.join(', ');
		editableBcc = bundle.bcc.join(', ');
		editableFromEmail = bundle.from_email;
		editableFromName = bundle.from_name ?? '';
		editableSubject = bundle.subject;
		editableHtml = bundle.html;
		frameHtml = bundle.html;
		// The frame may hold typed text even when its source is the same.
		frameVersion = untrack(() => frameVersion) + 1;
		showCc = bundle.cc.length > 0;
		showBcc = bundle.bcc.length > 0;
	}

	function stopFrameEdit() {
		endFrameEdit?.();
		endFrameEdit = undefined;
	}

	function startFrameEdit() {
		stopFrameEdit();
		if (!messageFrame || !editing || bodyView !== 'visual' || bodyIsPlainText) return;
		// The frame reloaded mid-edit (theme change, images allowed): bring it up to date first.
		if (frameHtml !== editableHtml) {
			frameHtml = editableHtml;
			return;
		}
		endFrameEdit = editEmailFrame(messageFrame, editableHtml, (html) => {
			editableHtml = html;
			scheduleReviewSave();
		});
	}

	function handleFrameLoad(frame: HTMLIFrameElement) {
		// The replaced document's edits were already reported.
		endFrameEdit = undefined;
		messageFrame = frame;
		startFrameEdit();
	}

	function reviewOverlayKey(review: DecryptedEmailDraftFields['review']): string {
		return review ? JSON.stringify(review) : '';
	}

	$effect(() => {
		const draftKey = `${draftSessionId}:${emailDraft.id}:${emailDraft.status}:${new Date(emailDraft.updated_at).getTime()}`;

		if (!activeEmailDraft) {
			loadedDraftKey = '';
			loadedReviewKey = '';
			editableTo = '';
			editableCc = '';
			editableBcc = '';
			editableFromEmail = '';
			editableFromName = '';
			editableSubject = '';
			editableHtml = '';
			showCc = false;
			showBcc = false;
			frameHtml = '';
			editing = false;
			bodyView = 'visual';
			discardedEdits = null;
			endFrameEdit = undefined;
			reviewSaveStatus = 'idle';
			reviewSaveError = '';
			lastPersistedReview = null;
			return;
		}

		const reviewKey = reviewOverlayKey(activeEmailDraft.review);
		if (draftKey === loadedDraftKey && reviewKey === loadedReviewKey) {
			return;
		}

		// A poll may return an earlier save while the next edit is still
		// debouncing. Keep the editor and its timer intact for this draft.
		const preserveEdits =
			loadedDraftKey &&
			canEditDraft &&
			(editing || reviewSaveTimer || reviewSaveStatus === 'saving' || reviewSaveStatus === 'error');

		loadedDraftKey = draftKey;
		loadedReviewKey = reviewKey;

		if (preserveEdits) {
			const agent = emailDraftAgentFields(activeEmailDraft);
			if (activeEmailDraft.review) {
				const reviewBundle = mergeEmailDraftBundle(agent, activeEmailDraft.review);
				lastPersistedReview = bundleMatchesAgent(reviewBundle, agent) ? null : reviewBundle;
			} else {
				lastPersistedReview = null;
			}
			return;
		}

		const display = emailDraftDisplayFields(activeEmailDraft, emailDraft.status);
		applyBundle(display);

		const agent = emailDraftAgentFields(activeEmailDraft);
		if (activeEmailDraft.review) {
			const reviewBundle = mergeEmailDraftBundle(agent, activeEmailDraft.review);
			lastPersistedReview = bundleMatchesAgent(reviewBundle, agent) ? null : reviewBundle;
		} else {
			lastPersistedReview = null;
		}

		editing = false;
		bodyView = 'visual';
		reviewSaveStatus = 'idle';
		reviewSaveError = '';
	});

	function scheduleReviewSave() {
		if (!canEditDraft || !activeEmailDraft) return;
		if (reviewSaveTimer) clearTimeout(reviewSaveTimer);
		reviewSaveTimer = setTimeout(() => {
			reviewSaveTimer = undefined;
			void persistReview();
		}, REVIEW_AUTOSAVE_MS);
	}

	function handleDraftInput() {
		discardedEdits = null;
		scheduleReviewSave();
	}

	function removeCc() {
		editableCc = '';
		showCc = false;
		scheduleReviewSave();
	}

	function removeBcc() {
		editableBcc = '';
		showBcc = false;
		scheduleReviewSave();
	}

	function reviewPayloadForSave(): EmailDraftBundle | null {
		if (!agentBundle) return null;
		return reviewPayloadNeeded(agentBundle, editableBundle, bundleMatchesAgent);
	}

	onMount(() =>
		registerDraftEditor(draftSessionId, () => {
			if (emailActionBusy) throw new Error('Another action is already in progress.');
			if (!reviewSaveTimer && reviewSaveStatus !== 'error') return;
			clearTimeout(reviewSaveTimer);
			reviewSaveTimer = undefined;
			return persistReview();
		})
	);

	async function persistReview(): Promise<boolean> {
		if (!canEditDraft || !activeEmailDraft || !agentBundle) return false;

		const payload = reviewPayloadForSave();
		return queueDraftSave(draftSessionId, () => saveReview(payload));
	}

	async function saveReview(payload: EmailDraftBundle | null): Promise<boolean> {
		const unchanged =
			payload === null
				? lastPersistedReview === null
				: lastPersistedReview !== null && bundlesEqual(payload, lastPersistedReview);
		if (unchanged) return true;

		const publicKeyJwk = $e2eeConfig.publicKeyJwk;
		if (!publicKeyJwk) {
			reviewSaveStatus = 'error';
			reviewSaveError = 'Encryption is not configured.';
			return false;
		}

		reviewSaveStatus = 'saving';
		reviewSaveError = '';

		try {
			await persistEmailDraftReview({
				sessionId: draftSessionId,
				payload,
				publicKeyJwk,
				encryptString
			});

			lastPersistedReview = payload;
			reviewSaveStatus = 'saved';
			// The inbox poll picks up the saved version. Reloading now can
			// cancel navigation or replace edits made during this request.
			return true;
		} catch (err) {
			reviewSaveStatus = 'error';
			reviewSaveError = err instanceof Error ? err.message : 'Could not save draft';
			return false;
		}
	}

	const emailPreviewDoc = $derived(
		frameHtml.trim() ? toEmailPreviewHtmlDocument(frameHtml, darkMode) : ''
	);

	const emailPreviewHasRestrictedContent = $derived(
		frameHtml.trim() ? emailHtmlHasBlockedInteractivity(frameHtml) : false
	);

	$effect(() => {
		if (!canEditDraft && editing) stopEditing();
	});

	const canApprove = $derived(
		(emailDraft.status === 'pending' || emailDraft.status === 'failed') &&
			!emailDraftNeedsUnlock &&
			cloudflareEmailConfigured
	);

	const formattedFrom = $derived(
		editableBundle.from_name
			? `${editableBundle.from_name} <${editableBundle.from_email}>`
			: editableBundle.from_email
	);

	const recipientRows = $derived(
		[
			{ label: 'From', value: formattedFrom },
			{ label: 'To', value: editableBundle.to },
			{ label: 'Cc', value: editableBundle.cc.join(', ') },
			{ label: 'Bcc', value: editableBundle.bcc.join(', ') }
		].filter((row) => row.value)
	);

	const awaitingDecision = $derived(
		emailDraft.status === 'pending' || emailDraft.status === 'failed'
	);

	const errorMessage = $derived(
		emailActionError ||
			(emailDraft.status === 'failed'
				? `Not sent: ${emailDraft.send_error ?? 'the email provider gave no reason'}`
				: '')
	);

	const editStatus = $derived.by(() => {
		if (reviewSaveStatus === 'error') return `Edits not saved: ${reviewSaveError}`;
		if (reviewSaveStatus === 'saving') return 'Saving…';
		if (draftWasEdited) return reviewSaveStatus === 'saved' ? 'Edited, saved' : 'Edited';
		if (editing) return 'Edits save by themselves';
		return emailDraft.status === 'pending' ? 'Nothing is sent until you approve' : '';
	});

	function formatWhen(value: Date | string | null): string {
		return value
			? new Date(value).toLocaleString(undefined, { dateStyle: 'medium', timeStyle: 'short' })
			: '';
	}

	function startEditing() {
		if (!canEditDraft) return;
		editing = true;
		bodyView = 'visual';
		startFrameEdit();
	}

	function stopEditing() {
		stopFrameEdit();
		editing = false;
		bodyView = 'visual';
		// Reload the frame, so it shows the cleaned-up version that is sent.
		frameHtml = editableHtml;
	}

	function showBody(view: 'visual' | 'code') {
		stopFrameEdit();
		bodyView = view;
		frameHtml = editableHtml;
		// Coming back from the code view creates a new frame, which starts editing on load.
		if (view === 'code') messageFrame = undefined;
	}

	function restoreOriginal() {
		if (!agentBundle) return;
		stopFrameEdit();
		const edits = editableBundle;
		applyBundle(agentBundle);
		discardedEdits = edits;
		scheduleReviewSave();
	}

	function bringBackEdits() {
		if (!discardedEdits) return;
		stopFrameEdit();
		applyBundle(discardedEdits);
		discardedEdits = null;
		scheduleReviewSave();
	}

	async function approveEmailDraft() {
		if (!activeEmailDraft || emailActionBusy || !canApprove) {
			return;
		}
		emailActionBusy = true;
		emailActionError = '';
		try {
			if (reviewSaveTimer) {
				clearTimeout(reviewSaveTimer);
				reviewSaveTimer = undefined;
			}
			if (draftWasEdited) {
				const saved = await persistReview();
				if (!saved && reviewSaveStatus === 'error') {
					throw new Error(reviewSaveError || 'Could not save draft edits before sending');
				}
			}

			if (disposed) return;
			const sentBundle = buildSentEmailBundle(editableBundle, editableHtml);
			const init = await buildApproveRequestInit({
				sentBundle,
				plainText: plainTextForSend(activeEmailDraft, editableHtml),
				encryptionVersion: emailDraft.encryption_version,
				publicKeyJwk: $e2eeConfig.publicKeyJwk,
				encryptString
			});
			const res = await fetch(`/api/sessions/${draftSessionId}/email/approve`, init);
			const result = await res.json();
			// A failed send also changes the draft's status.
			if (!disposed && !$navigating)
				await Promise.all([invalidate('inbox:session'), invalidate('inbox:sessions')]);
			if (!res.ok) throw new Error(result.error || 'Could not approve email');
		} catch (err) {
			emailActionError = `Not sent: ${err instanceof Error ? err.message : 'something went wrong'}`;
		} finally {
			emailActionBusy = false;
			approveDialogOpen = false;
		}
	}

	async function rejectEmailDraft() {
		if (emailActionBusy || emailDraft.status !== 'pending') return;
		emailActionBusy = true;
		emailActionError = '';
		try {
			const res = await fetch(`/api/sessions/${draftSessionId}/email/reject`, { method: 'POST' });
			const result = await res.json();
			if (!res.ok) throw new Error(result.error || 'Could not reject email');
			if (!disposed && !$navigating)
				await Promise.all([invalidate('inbox:session'), invalidate('inbox:sessions')]);
		} catch (err) {
			emailActionError = err instanceof Error ? err.message : 'Could not reject email';
		} finally {
			emailActionBusy = false;
		}
	}

	function handleApproveClick() {
		if (!canApprove || emailActionBusy) return;
		stopFrameEdit();
		const missing = [
			!editableTo.trim() && 'To',
			!editableFromEmail.trim() && 'From',
			!editableSubject.trim() && 'Subject',
			!editableHtml.trim() && 'the message'
		].filter(Boolean);
		if (missing.length) {
			emailActionError = `Fill in ${missing.join(', ')} before sending.`;
			startEditing();
			return;
		}
		emailActionError = '';
		approveDialogOpen = true;
	}

	// Editing pauses while the confirmation is open; resume if it is cancelled.
	$effect(() => {
		if (!approveDialogOpen && !emailActionBusy) untrack(startFrameEdit);
	});
</script>

{#snippet fieldLabel(id: string, text: string)}
	<label for={id} class="w-14 shrink-0 text-sm text-slate-500 dark:text-slate-400">{text}</label>
{/snippet}

{#snippet clearButton(label: string, onclick: () => void)}
	<Button
		variant="ghost"
		size="icon"
		class="h-8 w-8 shrink-0"
		disabled={emailActionBusy}
		title={label}
		aria-label={label}
		{onclick}
	>
		<X class="h-4 w-4" />
	</Button>
{/snippet}

{#if !activeEmailDraft}
	<div class="show-late flex h-full flex-col items-center justify-center gap-3 p-6 text-center">
		{#if $e2eePrivateKey}
			<p role="alert" class="text-sm text-red-600 dark:text-red-400">
				Could not decrypt this email. Ask the agent to send it again.
			</p>
		{:else}
			<LockKeyhole class="h-8 w-8 text-slate-400 dark:text-slate-500" aria-hidden="true" />
			<p class="text-sm text-slate-600 dark:text-slate-300">This email is locked.</p>
			{#if e2eeConfigured && onUnlock}
				<Button size="sm" onclick={() => onUnlock?.()}>Unlock to read</Button>
			{/if}
		{/if}
	</div>
{:else}
	<div class="flex h-full flex-col">
		<!-- Scrolls only when the fields leave too little room for the message. -->
		<div class="flex min-h-0 flex-1 flex-col overflow-y-auto">
			{#if emailDraft.status === 'sent' || emailDraft.status === 'approved'}
				<p
					class="flex shrink-0 items-center gap-2 bg-emerald-50 px-4 py-2.5 text-sm text-emerald-800 dark:bg-emerald-950/40 dark:text-emerald-300 sm:px-6"
				>
					<CircleCheck class="h-4 w-4 shrink-0" aria-hidden="true" />
					{emailDraft.status === 'sent'
						? `Sent ${formatWhen(emailDraft.sent_at)}`
						: 'Approved, delivery not confirmed yet'}
				</p>
			{:else if emailDraft.status === 'rejected'}
				<p
					class="flex shrink-0 items-center gap-2 bg-slate-100 px-4 py-2.5 text-sm text-slate-700 dark:bg-slate-900 dark:text-slate-300 sm:px-6"
				>
					<CircleX class="h-4 w-4 shrink-0" aria-hidden="true" />
					Rejected {formatWhen(emailDraft.reviewed_at)}. Nothing was sent.
				</p>
			{/if}
			{#if errorMessage}
				<p
					role="alert"
					class="flex shrink-0 items-start gap-2 bg-red-50 px-4 py-2.5 text-sm text-red-700 [overflow-wrap:anywhere] dark:bg-red-950/40 dark:text-red-300 sm:px-6"
				>
					<CircleAlert class="mt-0.5 h-4 w-4 shrink-0" aria-hidden="true" />
					{errorMessage}
				</p>
			{/if}

			{#if editing}
				<div
					class="shrink-0 divide-y divide-slate-200 border-b border-slate-200 px-4 dark:divide-slate-800 dark:border-slate-800 sm:px-6"
				>
					<div class="flex items-center gap-2">
						{@render fieldLabel('draft-from-email', 'From')}
						<div class="flex min-w-0 flex-1 flex-col sm:flex-row sm:gap-3">
							<input
								id="draft-from-email"
								type="email"
								bind:value={editableFromEmail}
								oninput={handleDraftInput}
								disabled={emailActionBusy}
								placeholder="email@yourdomain.com"
								class={FIELD_CLASS}
							/>
							<input
								type="text"
								aria-label="Sender name"
								bind:value={editableFromName}
								oninput={handleDraftInput}
								disabled={emailActionBusy}
								placeholder="Sender name (optional)"
								class={FIELD_CLASS}
							/>
						</div>
					</div>
					<div class="flex items-center gap-2">
						{@render fieldLabel('draft-to', 'To')}
						<input
							id="draft-to"
							type="email"
							bind:value={editableTo}
							oninput={handleDraftInput}
							disabled={emailActionBusy}
							class={FIELD_CLASS}
						/>
						{#if !showCc}
							<Button
								variant="ghost"
								size="sm"
								disabled={emailActionBusy}
								aria-label="Add Cc"
								onclick={() => (showCc = true)}>Cc</Button
							>
						{/if}
						{#if !showBcc}
							<Button
								variant="ghost"
								size="sm"
								disabled={emailActionBusy}
								aria-label="Add Bcc"
								onclick={() => (showBcc = true)}>Bcc</Button
							>
						{/if}
					</div>
					{#if showCc}
						<div class="flex items-center gap-2">
							{@render fieldLabel('draft-cc', 'Cc')}
							<input
								id="draft-cc"
								type="text"
								bind:value={editableCc}
								oninput={handleDraftInput}
								disabled={emailActionBusy}
								placeholder="Separate addresses with commas"
								class={FIELD_CLASS}
							/>
							{@render clearButton('Remove Cc', removeCc)}
						</div>
					{/if}
					{#if showBcc}
						<div class="flex items-center gap-2">
							{@render fieldLabel('draft-bcc', 'Bcc')}
							<input
								id="draft-bcc"
								type="text"
								bind:value={editableBcc}
								oninput={handleDraftInput}
								disabled={emailActionBusy}
								placeholder="Separate addresses with commas"
								class={FIELD_CLASS}
							/>
							{@render clearButton('Remove Bcc', removeBcc)}
						</div>
					{/if}
					<div class="flex items-center gap-2">
						{@render fieldLabel('draft-subject', 'Subject')}
						<input
							id="draft-subject"
							type="text"
							bind:value={editableSubject}
							oninput={handleDraftInput}
							disabled={emailActionBusy}
							class="{FIELD_CLASS} font-semibold"
						/>
					</div>
				</div>
				{#if !bodyIsPlainText}
					<div
						class="flex shrink-0 items-center justify-between gap-3 border-b border-slate-200 bg-slate-50 px-4 py-1.5 dark:border-slate-800 dark:bg-slate-900 sm:px-6"
					>
						<p class="text-xs text-slate-500 dark:text-slate-400">
							{bodyView === 'visual'
								? 'Click in the message to edit it'
								: 'Editing the HTML source'}
						</p>
						<div class="flex gap-1" role="group" aria-label="Message editor">
							{#each [{ id: 'visual', label: 'Visual' }, { id: 'code', label: 'HTML' }] as const as view (view.id)}
								<button
									type="button"
									aria-pressed={bodyView === view.id}
									disabled={emailActionBusy}
									onclick={() => showBody(view.id)}
									class="rounded-md px-2.5 py-1 text-xs font-medium {bodyView === view.id
										? 'bg-white text-slate-900 shadow-sm dark:bg-slate-700 dark:text-slate-100'
										: 'text-slate-500 hover:text-slate-900 dark:text-slate-400 dark:hover:text-slate-100'}"
								>
									{view.label}
								</button>
							{/each}
						</div>
					</div>
				{/if}
			{:else}
				<div
					class="flex shrink-0 items-start gap-2 border-b border-slate-200 px-4 py-4 dark:border-slate-800 sm:px-6"
				>
					<div class="min-w-0 flex-1 space-y-2">
						<h2
							class="text-lg font-semibold leading-snug text-slate-900 [overflow-wrap:anywhere] dark:text-slate-100 sm:text-xl"
						>
							{editableSubject || 'No subject'}
						</h2>
						{@render recipients()}
					</div>
					<HtmlPreviewOpenInTabButton sourceHtml={editableHtml} />
				</div>
			{/if}

			{#if editing && (bodyIsPlainText || bodyView === 'code' || !frameHtml.trim())}
				<textarea
					bind:value={editableHtml}
					oninput={handleDraftInput}
					disabled={emailActionBusy}
					spellcheck={bodyIsPlainText}
					aria-label={bodyIsPlainText ? 'Message' : 'Message HTML'}
					class="block min-h-[20rem] w-full flex-1 resize-none border-0 bg-transparent px-4 py-4 font-mono text-sm leading-normal text-slate-900 focus:outline-none dark:text-slate-100 sm:px-6"
				></textarea>
			{:else if emailPreviewDoc}
				{#key frameVersion}
					<HtmlArtifactPreview
						sourceHtml={frameHtml}
						previewDoc={emailPreviewDoc}
						title={editing ? 'Message, editable' : editableSubject || 'Email message'}
						restrictedContentOverride={emailPreviewHasRestrictedContent}
						hideNotice={!emailPreviewHasRestrictedContent || editing}
						onFrameLoad={handleFrameLoad}
						class="min-h-[20rem] w-full flex-1"
					/>
				{/key}
			{:else}
				<p class="p-6 text-sm text-slate-500 dark:text-slate-400">This email has no message.</p>
			{/if}
		</div>

		{#if awaitingDecision}
			<div
				class="shrink-0 space-y-2 border-t border-slate-200 bg-white px-4 py-3 pb-[max(0.75rem,env(safe-area-inset-bottom))] dark:border-slate-800 dark:bg-slate-950 sm:px-6"
			>
				{#if !cloudflareEmailConfigured}
					<p class="text-sm text-amber-700 dark:text-amber-300">
						To send emails, first
						<a href="/portal/account" class="font-medium underline underline-offset-2"
							>add your Cloudflare API credentials</a
						>.
					</p>
				{/if}
				<div class="flex flex-wrap items-center justify-between gap-x-4 gap-y-2">
					<p
						role="status"
						class="flex min-h-5 items-center gap-2 text-xs {reviewSaveStatus === 'error'
							? 'text-red-600 dark:text-red-400'
							: 'text-slate-500 dark:text-slate-400'}"
					>
						{editStatus}
						{#if draftWasEdited}
							<button
								type="button"
								class={LINK_CLASS}
								onclick={restoreOriginal}
								disabled={emailActionBusy}>Restore original</button
							>
						{:else if discardedEdits}
							<button
								type="button"
								class={LINK_CLASS}
								onclick={bringBackEdits}
								disabled={emailActionBusy}>Bring back my edits</button
							>
						{/if}
					</p>
					<div class="flex w-full items-center gap-2 sm:w-auto">
						{#if editing}
							<Button
								variant="outline"
								class="flex-1 sm:flex-none"
								disabled={emailActionBusy}
								onclick={stopEditing}>Done</Button
							>
						{:else}
							{#if emailDraft.status === 'pending'}
								<Button
									variant="ghost"
									class="px-3 sm:px-5"
									disabled={emailActionBusy}
									onclick={rejectEmailDraft}
								>
									Reject
								</Button>
							{/if}
							<Button
								variant="outline"
								class="px-3 sm:px-5"
								disabled={emailActionBusy || !canEditDraft}
								onclick={startEditing}
							>
								<Pencil class="mr-2 h-4 w-4" aria-hidden="true" />Edit
							</Button>
						{/if}
						<Button
							class="flex-1 px-3 sm:flex-none sm:px-5"
							disabled={emailActionBusy || !canApprove}
							onclick={handleApproveClick}
						>
							<Send class="mr-2 h-4 w-4" aria-hidden="true" />
							{emailActionBusy
								? 'Working…'
								: emailDraft.status === 'failed'
									? 'Try again'
									: 'Approve and send'}
						</Button>
					</div>
				</div>
			</div>
		{/if}
	</div>
{/if}

{#snippet recipients()}
	<dl class="grid grid-cols-[3rem_minmax(0,1fr)] gap-y-0.5 text-left text-sm">
		{#each recipientRows as row (row.label)}
			<dt class="text-slate-500 dark:text-slate-400">{row.label}</dt>
			<dd class="text-slate-800 [overflow-wrap:anywhere] dark:text-slate-200">{row.value}</dd>
		{/each}
	</dl>
{/snippet}

<AlertDialog.Root bind:open={approveDialogOpen}>
	<AlertDialog.Content>
		<AlertDialog.Header>
			<AlertDialog.Title>Send this email?</AlertDialog.Title>
			<AlertDialog.Description>
				It goes out right away and can’t be taken back.{draftWasEdited
					? ' Your edits are included.'
					: ''}
			</AlertDialog.Description>
		</AlertDialog.Header>
		<div class="space-y-2 rounded-lg border border-slate-200 p-3 dark:border-slate-700">
			<p
				class="text-left text-sm font-semibold text-slate-900 [overflow-wrap:anywhere] dark:text-slate-100"
			>
				{editableSubject}
			</p>
			{@render recipients()}
		</div>
		<AlertDialog.Footer>
			<AlertDialog.Cancel disabled={emailActionBusy}>Cancel</AlertDialog.Cancel>
			<AlertDialog.Action on:click={approveEmailDraft} disabled={emailActionBusy}>
				{emailActionBusy ? 'Sending…' : 'Send email'}
			</AlertDialog.Action>
		</AlertDialog.Footer>
	</AlertDialog.Content>
</AlertDialog.Root>
