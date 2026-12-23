<script lang="ts">
	import { invalidate } from '$app/navigation';
	import Button from '$lib/components/ui/button/button.svelte';
	import { e2eePrivateKey } from '$lib/e2ee-store';
	import {
		BRIEF_CONTEXT_KEY,
		ENSURE_E2EE_UNLOCK_KEY,
		type BriefContext,
		type EnsureE2eeUnlock
	} from '$lib/portal-context';
	import { buildBrief, type BriefSession } from '$lib/portal/brief';
	import { formatActivityTimestamp } from '$lib/session-activity';
	import ArrowLeft from '@lucide/svelte/icons/arrow-left';
	import CircleCheck from '@lucide/svelte/icons/circle-check';
	import { getContext } from 'svelte';

	type Session = BriefSession & { updated_at: string | Date };
	type Group = ReturnType<typeof buildBrief<Session>>['updates'][number];

	let {
		sessions,
		includesUpdates
	}: {
		sessions: Session[];
		/** False on the hosted free plan: only what needs the user. */
		includesUpdates: boolean;
	} = $props();

	const MAX_TITLES = 5;
	const MARK_READ_CHUNK = 1000;

	const context = getContext<BriefContext>(BRIEF_CONTEXT_KEY);
	const ensureUnlocked = getContext<EnsureE2eeUnlock>(ENSURE_E2EE_UNLOCK_KEY);

	const brief = $derived(buildBrief(sessions));
	const updateCount = $derived(
		brief.updates.reduce((count, group) => count + group.sessions.length, 0)
	);
	const showsSummary = (group: Group) => group.recurring || group.sessions.length === 1;

	// Emails and deliveries without a summary show the opening of their content.
	$effect(() => {
		context.setBriefIds([
			...brief.decisions.map(({ id }) => id),
			...brief.problems.map(({ id }) => id),
			...(includesUpdates ? brief.updates : [])
				.filter(showsSummary)
				.map((group) => group.sessions[0].id)
		]);
		return () => context.setBriefIds([]);
	});

	const title = (session: Session) => context.metas[session.id]?.title ?? 'Encrypted delivery';
	const summary = (session: Session) => context.metas[session.id]?.summary ?? null;

	let marking = $state(false);
	let error = $state('');

	async function markAllRead() {
		const ids = brief.updates.flatMap((group) => group.sessions.map(({ id }) => id));
		marking = true;
		error = '';
		try {
			for (let start = 0; start < ids.length; start += MARK_READ_CHUNK) {
				const res = await fetch('/api/sessions/read', {
					method: 'POST',
					headers: { 'content-type': 'application/json' },
					body: JSON.stringify({ ids: ids.slice(start, start + MARK_READ_CHUNK) })
				});
				if (!res.ok) throw new Error();
			}
		} catch {
			error = 'Could not mark everything as read. Try again.';
		} finally {
			await invalidate('inbox:sessions');
			marking = false;
		}
	}
</script>

{#snippet card(session: Session)}
	{@const text = summary(session)}
	<li>
		<a
			href="/portal/{session.id}"
			class="block rounded-xl border border-slate-200 bg-white px-4 py-3 transition-colors hover:border-slate-300 dark:border-slate-800 dark:bg-slate-900 dark:hover:border-slate-700"
		>
			<span class="flex items-baseline justify-between gap-3">
				<span class="min-w-0 truncate text-sm font-semibold text-slate-900 dark:text-slate-100"
					>{title(session)}</span
				>
				<span class="shrink-0 text-xs text-slate-500 dark:text-slate-400"
					>{formatActivityTimestamp(session.updated_at)}</span
				>
			</span>
			{#if text}
				<span class="mt-1 line-clamp-2 text-sm text-slate-600 dark:text-slate-300">{text}</span>
			{/if}
		</a>
	</li>
{/snippet}

{#snippet section(heading: string, items: Session[])}
	{#if items.length}
		<section class="mt-6">
			<h2 class="text-sm font-semibold text-slate-900 dark:text-slate-100">
				{heading}
				<span class="font-normal text-slate-500 dark:text-slate-400">{items.length}</span>
			</h2>
			<ul class="mt-2 space-y-2">
				{#each items as session (session.id)}{@render card(session)}{/each}
			</ul>
		</section>
	{/if}
{/snippet}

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
	<p class="text-sm font-semibold text-slate-900 dark:text-slate-100">Daily brief</p>
</div>

<div class="mx-auto max-w-2xl px-4 py-5 sm:p-0">
	<h1 class="hidden text-xl font-semibold text-slate-900 dark:text-slate-100 sm:block">
		Daily brief
	</h1>

	{#if !$e2eePrivateKey}
		<div
			class="mt-4 flex flex-wrap items-center justify-between gap-3 rounded-xl border border-slate-200 bg-white p-4 dark:border-slate-800 dark:bg-slate-900"
		>
			<p class="text-sm text-slate-600 dark:text-slate-300">Unlock to read titles and summaries.</p>
			<Button size="sm" onclick={() => ensureUnlocked()}>Unlock</Button>
		</div>
	{/if}

	{#if !brief.decisions.length && !brief.problems.length}
		<p class="mt-4 flex items-center gap-2 text-sm text-slate-600 dark:text-slate-300">
			<CircleCheck class="h-4 w-4 text-emerald-600 dark:text-emerald-400" />
			Nothing needs you
		</p>
	{/if}
	{@render section('Waiting for your decision', brief.decisions)}
	{@render section('Problems', brief.problems)}

	{#if !includesUpdates}
		<p class="mt-6 text-sm text-slate-500 dark:text-slate-400">
			With <a class="underline underline-offset-2" href="/pricing">Pro</a>, this page also sums up
			what is new from each agent and recurring job.
		</p>
	{:else if updateCount}
		<section class="mt-6">
			<div class="flex items-center justify-between gap-3">
				<h2 class="text-sm font-semibold text-slate-900 dark:text-slate-100">
					New since you last looked
					<span class="font-normal text-slate-500 dark:text-slate-400">{updateCount}</span>
				</h2>
				<Button variant="outline" size="sm" onclick={markAllRead} disabled={marking}>
					{marking ? 'Marking…' : 'Mark all as read'}
				</Button>
			</div>
			<ul class="mt-2 space-y-2">
				{#each brief.updates as group (group.key)}
					{@const [latest] = group.sessions}
					<li
						class="rounded-xl border border-slate-200 bg-white px-4 py-3 dark:border-slate-800 dark:bg-slate-900"
					>
						<p class="text-xs text-slate-500 dark:text-slate-400">
							{group.agentName ?? 'Your agents'} · {group.sessions.length} new
						</p>
						{#if showsSummary(group)}
							{@const text = summary(latest)}
							<a
								href="/portal/{latest.id}"
								class="mt-1 block truncate text-sm font-semibold text-slate-900 hover:underline dark:text-slate-100"
								>{title(latest)}</a
							>
							{#if text}
								<p class="mt-1 line-clamp-2 text-sm text-slate-600 dark:text-slate-300">{text}</p>
							{/if}
						{:else}
							<ul class="mt-1 space-y-1">
								{#each group.sessions.slice(0, MAX_TITLES) as session (session.id)}
									<li>
										<a
											href="/portal/{session.id}"
											class="block truncate text-sm font-medium text-slate-900 hover:underline dark:text-slate-100"
											>{title(session)}</a
										>
									</li>
								{/each}
							</ul>
							{#if group.sessions.length > MAX_TITLES}
								<p class="mt-1 text-sm text-slate-500 dark:text-slate-400">
									and {group.sessions.length - MAX_TITLES} more
								</p>
							{/if}
						{/if}
					</li>
				{/each}
			</ul>
		</section>
	{:else}
		<p class="mt-4 text-sm text-slate-500 dark:text-slate-400">You have read everything else.</p>
	{/if}
	{#if error}
		<p class="mt-3 text-sm text-red-600 dark:text-red-400" role="alert">{error}</p>
	{/if}
</div>
