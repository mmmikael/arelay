<script lang="ts">
	import { invalidate } from '$app/navigation';
	import { page } from '$app/stores';
	import type { ApprovalProof } from '$lib/approval-proof';
	import { signApprovals } from '$lib/sign-approvals';
	import { onMount, untrack } from 'svelte';
	import { e2eeConfig, e2eePrivateKey } from '$lib/e2ee-store';
	import {
		assertPayable,
		describeItem,
		loadSpend,
		prepareEmail,
		processItems,
		sendPreparedEmail,
		sendPreparedSpend,
		type PreparedItem
	} from '$lib/bulk-approval';
	import { formatSpendAmount } from '$lib/spend-request-status';
	import { toEmailPreviewHtmlDocument } from '$lib/preview-doc';
	import { emailHtmlHasBlockedInteractivity } from '$lib/preview-sanitize';
	import HtmlArtifactPreview from './HtmlArtifactPreview.svelte';
	import Button from '$lib/components/ui/button/button.svelte';

	type Target = { id: string; title: string; kind: 'email' | 'spend' };
	type Row = Target & {
		item?: PreparedItem;
		error?: string;
		sent?: boolean;
		sending?: boolean;
	};

	let {
		targets,
		skipped = 0,
		check,
		onclose
	}: {
		targets: Target[];
		skipped?: number;
		/** Makes sure an item still matches the rules after it was read again. */
		check?: (item: PreparedItem) => boolean;
		onclose: (sent: string[]) => void;
	} = $props();

	// Freeze the selection while polls update the sidebar.
	let rows = $state<Row[]>(untrack(() => targets.map((target) => ({ ...target }))));
	let dialog: HTMLDialogElement;
	let phase = $state<'loading' | 'review' | 'sending' | 'done'>('loading');
	let expanded = $state<string | null>(null);
	let refreshError = $state('');
	let signError = $state('');
	const controller = new AbortController();
	const ready = $derived(rows.filter((row) => row.item && !row.sent && !row.error));
	const sent = $derived(rows.filter((row) => row.sent));
	const errors = $derived(rows.filter((row) => row.error));
	/** One amount per currency: they cannot be added up. */
	const summary = $derived.by(() => {
		const emails = ready.filter((row) => row.kind === 'email').length;
		const totals = new Map<string, number>();
		for (const { item } of ready) {
			if (item?.kind !== 'spend') continue;
			totals.set(item.currency, (totals.get(item.currency) ?? 0) + item.amountMinor);
		}
		const parts = [...totals].map(([currency, amount]) => formatSpendAmount(amount, currency));
		return [
			emails ? `Sends ${emails} ${emails === 1 ? 'email' : 'emails'}.` : '',
			parts.length ? `Pays ${parts.join(' + ')} in total.` : ''
		].join(' ');
	});
	function rowTitle({ item, title }: Row): string {
		if (!item) return title;
		return item.kind === 'email'
			? item.bundle.subject
			: `${formatSpendAmount(item.amountMinor, item.currency)} to ${item.payee}`;
	}
	const setError = (row: Row, message: string) => {
		row.error = message;
		row.sending = false;
	};

	onMount(() => {
		dialog.showModal();
		const key = $e2eePrivateKey;
		const spend =
			key && rows.some(({ kind }) => kind === 'spend') ? loadSpend(key, controller.signal) : null;
		// Each row reports the failure; this only keeps it from counting as unhandled.
		spend?.catch(() => undefined);
		void processItems(
			rows,
			async (row) => {
				if (!key) throw new Error('Unlock encryption to review this.');
				const item =
					row.kind === 'email'
						? await prepareEmail(row.id, key, controller.signal)
						: assertPayable((await spend!).open.find(({ id }) => id === row.id));
				if (check && !check(item)) throw new Error('No longer matches your rules.');
				row.item = item;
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
		const approving = ready;
		const signs =
			$page.data.approvals?.signEmails || approving.some(({ kind }) => kind === 'spend');
		phase = 'sending';
		expanded = null;
		signError = '';
		const proofs = new Map<string, ApprovalProof>();
		if (signs) {
			try {
				const actions = await Promise.all(approving.map(({ item }) => describeItem(item!)));
				const signed = await signApprovals(actions, publicKey);
				approving.forEach(({ id }, index) => proofs.set(id, signed[index]));
			} catch (err) {
				signError = err instanceof Error ? err.message : 'Could not confirm with your passkey.';
				phase = 'review';
				return;
			}
		}
		await processItems(
			approving,
			async (row) => {
				if (!row.item) return;
				row.sending = true;
				if (row.item.kind === 'email')
					await sendPreparedEmail(row.item, publicKey, proofs.get(row.id));
				else await sendPreparedSpend(row.item, publicKey, proofs.get(row.id)!);
				row.sent = true;
				row.sending = false;
			},
			setError
		);
		// Reviewed here, so it is not new anymore. Failing to say so changes nothing else.
		await fetch('/api/sessions/read', {
			method: 'POST',
			headers: { 'content-type': 'application/json' },
			body: JSON.stringify({ ids: sent.map(({ id }) => id) })
		}).catch(() => undefined);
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
	aria-labelledby="bulk-title"
	oncancel={(event) => {
		event.preventDefault();
		close();
	}}
	class="m-auto w-[calc(100%-2rem)] max-w-xl rounded-2xl bg-white text-slate-900 shadow-xl backdrop:bg-slate-950/50 dark:bg-slate-900 dark:text-slate-100"
>
	<div class="flex max-h-[85dvh] flex-col">
		<header class="px-5 pt-5 pb-3">
			<h2 id="bulk-title" class="text-lg font-semibold">
				{phase === 'done' ? 'Results' : 'Review and approve'}
			</h2>
			<p class="mt-1 text-sm text-slate-600 dark:text-slate-300" role="status">
				{#if phase === 'loading'}
					Opening… {ready.length + errors.length} of {rows.length}
				{:else if phase === 'review'}
					{summary}
					{errors.length ? `${errors.length} unavailable.` : ''}
				{:else if phase === 'sending'}
					Working… {sent.length} done
				{:else}
					{sent.length} done · {errors.length} unsuccessful or unconfirmed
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
						<strong>{rowTitle(row)}</strong>
						{#if row.sent}
							<span class="text-emerald-700 dark:text-emerald-400"
								>{row.kind === 'email' ? 'Sent' : 'Paid'}</span
							>
						{:else if row.sending}
							<span>{row.kind === 'email' ? 'Sending…' : 'Paying…'}</span>
						{:else if row.item?.retry && !row.error}
							<span class="shrink-0 text-amber-700 dark:text-amber-400">Retry</span>
						{/if}
					</div>
					{#if row.item?.kind === 'spend'}
						<p class="text-slate-600 dark:text-slate-300">{row.item.description}</p>
					{:else if row.item}
						{@const bundle = row.item.bundle}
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
			{#if signError}
				<p class="w-full text-sm text-red-600 dark:text-red-300" role="alert">{signError}</p>
			{/if}
			{#if refreshError}<p class="w-full text-sm">{refreshError}</p>{/if}
			<Button variant="outline" onclick={close} disabled={phase === 'sending'}
				>{phase === 'done' ? 'Done' : 'Cancel'}</Button
			>
			{#if phase === 'review' && ready.length}
				<Button onclick={approve} disabled={!$e2eePrivateKey || !$e2eeConfig.publicKeyJwk}>
					Approve {ready.length}
				</Button>
			{/if}
		</footer>
	</div>
</dialog>
