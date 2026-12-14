<script lang="ts">
	import { invalidate } from '$app/navigation';
	import { onMount, untrack } from 'svelte';
	import { e2eeConfig, e2eePrivateKey } from '$lib/e2ee-store';
	import {
		prepareEmail,
		processDrafts,
		sendPreparedEmail,
		type PreparedEmail
	} from '$lib/bulk-email-approval';
	import { toEmailPreviewHtmlDocument } from '$lib/preview-doc';
	import { emailHtmlHasBlockedInteractivity } from '$lib/preview-sanitize';
	import HtmlArtifactPreview from './HtmlArtifactPreview.svelte';
	import Button from '$lib/components/ui/button/button.svelte';

	type Row = {
		id: string;
		title: string;
		email?: PreparedEmail;
		error?: string;
		sent?: boolean;
		sending?: boolean;
	};

	let {
		targets,
		skipped,
		onclose
	}: {
		targets: { id: string; title: string }[];
		skipped: number;
		onclose: (sent: string[]) => void;
	} = $props();

	// Freeze the selection while polls update the sidebar.
	let rows = $state<Row[]>(untrack(() => targets.map((target) => ({ ...target }))));
	let dialog: HTMLDialogElement;
	let phase = $state<'loading' | 'review' | 'sending' | 'done'>('loading');
	let expanded = $state<string | null>(null);
	let refreshError = $state('');
	const controller = new AbortController();
	const ready = $derived(rows.filter((row) => row.email && !row.sent && !row.error));
	const sent = $derived(rows.filter((row) => row.sent));
	const errors = $derived(rows.filter((row) => row.error));
	const setError = (row: Row, message: string) => {
		row.error = message;
		row.sending = false;
	};

	onMount(() => {
		dialog.showModal();
		const key = $e2eePrivateKey;
		void processDrafts(
			rows,
			async (row) => {
				if (!key) throw new Error('Unlock encryption to review this draft.');
				row.email = await prepareEmail(row.id, key, controller.signal);
			},
			setError,
			controller.signal
		).then(() => {
			phase = 'review';
		});
		return () => controller.abort();
	});

	function close() {
		if (phase === 'sending') return;
		controller.abort();
		dialog.close();
		onclose(sent.map((row) => row.id));
	}

	async function approve() {
		const publicKey = $e2eeConfig.publicKeyJwk;
		if (phase !== 'review' || !ready.length || !publicKey || !$e2eePrivateKey) return;
		phase = 'sending';
		expanded = null;
		await processDrafts(
			ready,
			async (row) => {
				if (!row.email) return;
				row.sending = true;
				await sendPreparedEmail(row.email, publicKey);
				row.sent = true;
				row.sending = false;
			},
			setError
		);
		try {
			await Promise.all([invalidate('inbox:sessions'), invalidate('inbox:session')]);
		} catch {
			refreshError = 'Refresh the inbox to see the latest delivery status.';
		} finally {
			phase = 'done';
		}
	}
</script>

<dialog
	bind:this={dialog}
	aria-labelledby="bulk-email-title"
	oncancel={(event) => {
		event.preventDefault();
		close();
	}}
	class="m-auto w-[calc(100%-2rem)] max-w-xl rounded-2xl bg-white text-slate-900 shadow-xl backdrop:bg-slate-950/50 dark:bg-slate-900 dark:text-slate-100"
>
	<div class="flex max-h-[85dvh] flex-col">
		<header class="px-5 pt-5 pb-3">
			<h2 id="bulk-email-title" class="text-lg font-semibold">
				{phase === 'done' ? 'Delivery results' : 'Review email drafts'}
			</h2>
			<p class="mt-1 text-sm text-slate-600 dark:text-slate-300" role="status">
				{#if phase === 'loading'}
					Opening drafts… {ready.length + errors.length} of {rows.length}
				{:else if phase === 'review'}
					Each approved draft sends a separate email. {errors.length
						? `${errors.length} unavailable.`
						: ''}
				{:else if phase === 'sending'}
					Sending… {sent.length} sent
				{:else}
					{sent.length} sent · {errors.length} unsuccessful or unconfirmed
				{/if}
				{#if skipped}{skipped} other selected {skipped === 1 ? 'session' : 'sessions'} excluded.{/if}
			</p>
		</header>
		<ul
			class="min-h-0 divide-y divide-slate-200 overflow-y-auto border-y border-slate-200 dark:divide-slate-700 dark:border-slate-700"
		>
			{#each rows as row (row.id)}
				<li class="space-y-1 px-5 py-3 text-sm [overflow-wrap:anywhere]">
					<div class="flex items-start justify-between gap-2">
						<strong>{row.email?.bundle.subject ?? row.title}</strong>
						{#if row.sent}
							<span class="text-emerald-700 dark:text-emerald-400">Sent</span>
						{:else if row.sending}
							<span>Sending…</span>
						{:else if row.email?.retry && !row.error}
							<span class="shrink-0 text-amber-700 dark:text-amber-400">Retry</span>
						{/if}
					</div>
					{#if row.email}
						{@const bundle = row.email.bundle}
						<div class="text-slate-600 dark:text-slate-300">
							<p>To: {bundle.to}</p>
							{#if bundle.cc.length}<p>Cc: {bundle.cc.join(', ')}</p>{/if}
							{#if bundle.bcc.length}<p>Bcc: {bundle.bcc.join(', ')}</p>{/if}
							<p>From: {bundle.from_name ?? ''} {bundle.from_email}</p>
						</div>
						{#if phase === 'review'}
							<button
								type="button"
								class="font-medium text-blue-600 hover:underline dark:text-blue-300"
								aria-expanded={expanded === row.id}
								onclick={() => (expanded = expanded === row.id ? null : row.id)}
							>
								{expanded === row.id ? 'Hide preview' : 'Preview email'}
							</button>
							{#if expanded === row.id}
								<HtmlArtifactPreview
									sourceHtml={bundle.html}
									previewDoc={toEmailPreviewHtmlDocument(bundle.html)}
									title={bundle.subject}
									restrictedContentOverride={emailHtmlHasBlockedInteractivity(bundle.html)}
									class="h-64"
								/>
							{/if}
						{/if}
					{/if}
					{#if row.error}<p class="text-red-600 dark:text-red-300">{row.error}</p>{/if}
				</li>
			{/each}
		</ul>
		<footer class="flex flex-wrap items-center justify-end gap-2 p-4">
			{#if refreshError}<p class="w-full text-sm">{refreshError}</p>{/if}
			<Button variant="outline" onclick={close} disabled={phase === 'sending'}
				>{phase === 'done' ? 'Done' : 'Cancel'}</Button
			>
			{#if phase === 'review' && ready.length}
				<Button onclick={approve} disabled={!$e2eePrivateKey || !$e2eeConfig.publicKeyJwk}>
					Approve and send {ready.length}
				</Button>
			{/if}
		</footer>
	</div>
</dialog>
