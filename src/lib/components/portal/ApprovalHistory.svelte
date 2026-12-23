<script lang="ts">
	import Button from '$lib/components/ui/button/button.svelte';
	import { fetchHistory, toCsv, toJson, type HistoryEntry } from '$lib/approval-history';
	import { e2eePrivateKey } from '$lib/e2ee-store';
	import { ENSURE_E2EE_UNLOCK_KEY, type EnsureE2eeUnlock } from '$lib/portal-context';
	import { formatActivityTimestamp } from '$lib/session-activity';
	import { formatSpendAmount } from '$lib/spend-request-status';
	import ArrowLeft from '@lucide/svelte/icons/arrow-left';
	import Fingerprint from '@lucide/svelte/icons/fingerprint';
	import TriangleAlert from '@lucide/svelte/icons/triangle-alert';
	import { getContext } from 'svelte';

	let {
		userId,
		canExport
	}: {
		userId: string;
		/** False on the hosted free plan. */
		canExport: boolean;
	} = $props();

	const ensureUnlocked = getContext<EnsureE2eeUnlock>(ENSURE_E2EE_UNLOCK_KEY);

	let entries = $state.raw<HistoryEntry[]>([]);
	let next = $state<string | null>(null);
	let loaded = $state(false);
	let busy = $state(false);
	let error = $state('');

	async function load(cursor: string | null) {
		const key = $e2eePrivateKey;
		if (!key) return;
		busy = true;
		error = '';
		try {
			const page = await fetchHistory(cursor, key, userId);
			if ($e2eePrivateKey !== key) return;
			entries = cursor ? [...entries, ...page.entries] : page.entries;
			next = page.next;
			loaded = true;
		} catch (err) {
			error = err instanceof Error ? err.message : 'Could not load your history.';
		} finally {
			busy = false;
		}
	}

	$effect(() => {
		if ($e2eePrivateKey) {
			void load(null);
		} else {
			entries = [];
			next = null;
			loaded = false;
		}
	});

	async function download(format: 'csv' | 'json') {
		while (next && !error) await load(next);
		if (error || !$e2eePrivateKey) return;
		const content = format === 'csv' ? toCsv(entries) : toJson(entries);
		const type = format === 'csv' ? 'text/csv' : 'application/json';
		const url = URL.createObjectURL(new Blob([content], { type: `${type};charset=utf-8` }));
		const link = document.createElement('a');
		link.href = url;
		link.download = `approval-history-${new Date().toISOString().slice(0, 10)}.${format}`;
		link.click();
		setTimeout(() => URL.revokeObjectURL(url), 10_000);
	}

	const DECISIONS: Record<string, string> = {
		sent: 'Sent',
		paid: 'Paid',
		approved: 'Approved, result unknown',
		failed: 'Approved, but failed',
		rejected: 'Rejected',
		answered: 'Answered'
	};

	function describe(entry: HistoryEntry): string {
		if (entry.kind === 'spend' && entry.payee) {
			return `${formatSpendAmount(entry.amountMinor ?? 0, entry.currency ?? '')} to ${entry.payee}`;
		}
		return entry.subject ?? entry.title ?? 'Could not decrypt';
	}

	function detail(entry: HistoryEntry): string | null {
		if (entry.kind === 'email' && entry.to) {
			const copies = [...(entry.cc ?? []), ...(entry.bcc ?? [])];
			return `To ${[...entry.to, ...copies].join(', ')}`;
		}
		return entry.kind === 'spend' ? (entry.description ?? null) : null;
	}
</script>

<div
	class="sticky top-0 z-20 flex h-14 items-center gap-2 border-b border-slate-100 bg-white px-2 dark:border-slate-800 dark:bg-slate-950 sm:hidden"
>
	<a
		href="/portal"
		class="inline-flex h-12 w-12 shrink-0 items-center justify-center rounded-full text-slate-700 hover:bg-slate-100 dark:text-slate-200 dark:hover:bg-slate-800"
		aria-label="Back to sessions"
	>
		<ArrowLeft class="h-5 w-5" />
	</a>
	<p class="text-sm font-semibold text-slate-900 dark:text-slate-100">Approval history</p>
</div>

<div class="mx-auto max-w-2xl px-4 py-5 sm:p-0">
	<div class="flex flex-wrap items-center justify-between gap-3">
		<h1 class="hidden text-xl font-semibold text-slate-900 dark:text-slate-100 sm:block">
			Approval history
		</h1>
		{#if canExport && entries.length}
			<div class="flex gap-2">
				<Button variant="outline" size="sm" disabled={busy} onclick={() => download('csv')}
					>Export CSV</Button
				>
				<Button variant="outline" size="sm" disabled={busy} onclick={() => download('json')}
					>Export JSON</Button
				>
			</div>
		{/if}
	</div>
	<p class="mt-1 text-sm text-slate-500 dark:text-slate-400">
		What you approved, rejected and answered. Deleting a session also removes it from here.
		{#if !canExport}
			Export is part of <a class="underline underline-offset-2" href="/pricing">Pro</a>.
		{/if}
	</p>

	{#if !$e2eePrivateKey}
		<Button class="mt-6" variant="outline" size="sm" onclick={() => ensureUnlocked()}
			>Unlock to see your history</Button
		>
	{:else if loaded && !entries.length}
		<p class="mt-6 text-sm text-slate-600 dark:text-slate-300">No decisions yet.</p>
	{/if}

	{#if entries.length}
		<ul class="mt-6 space-y-2">
			{#each entries as entry (entry.sessionId)}
				<li>
					<a
						href={`/portal/${entry.sessionId}`}
						class="block rounded-xl border border-slate-200 bg-white p-3 hover:border-slate-300 dark:border-slate-800 dark:bg-slate-900 dark:hover:border-slate-700"
					>
						<span class="flex items-baseline justify-between gap-3">
							<span
								class="min-w-0 break-words text-sm font-medium text-slate-900 dark:text-slate-100"
								>{describe(entry)}</span
							>
							<time
								datetime={entry.date}
								class="shrink-0 text-xs text-slate-500 dark:text-slate-400"
								>{formatActivityTimestamp(entry.date)}</time
							>
						</span>
						{#if detail(entry)}
							<span class="mt-0.5 block break-words text-sm text-slate-600 dark:text-slate-300"
								>{detail(entry)}</span
							>
						{/if}
						{#if entry.answer}
							<span
								class="mt-0.5 block whitespace-pre-line break-words text-sm text-slate-600 dark:text-slate-300"
								>You: {entry.answer}</span
							>
						{/if}
						<span
							class="mt-1.5 flex flex-wrap items-center gap-x-3 gap-y-1 text-xs text-slate-500 dark:text-slate-400"
						>
							<span>{DECISIONS[entry.decision] ?? entry.decision}</span>
							{#if entry.agent}<span>{entry.agent}</span>{/if}
							{#if entry.signature?.matches}
								<span class="inline-flex items-center gap-1 text-emerald-700 dark:text-emerald-400">
									<Fingerprint class="h-3.5 w-3.5" /> Signed with your passkey
								</span>
							{:else if entry.signature}
								<span class="inline-flex items-center gap-1 text-red-600 dark:text-red-400">
									<TriangleAlert class="h-3.5 w-3.5" /> Signature does not match
								</span>
							{/if}
						</span>
					</a>
				</li>
			{/each}
		</ul>
	{/if}

	{#if next}
		<Button class="mt-4" variant="outline" size="sm" disabled={busy} onclick={() => load(next)}
			>{busy ? 'Loading…' : 'Show more'}</Button
		>
	{/if}
	{#if error}
		<p class="mt-4 text-sm text-red-600 dark:text-red-400" role="alert">{error}</p>
	{/if}
</div>
