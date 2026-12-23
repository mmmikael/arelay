<script lang="ts">
	import { decryptRules, RuleChecker, type ApprovalRule } from '$lib/approval-rules';
	import {
		loadSpend,
		prepareEmail,
		processItems,
		toAction,
		type PreparedItem,
		type SpendList
	} from '$lib/bulk-approval';
	import { e2eePrivateKey } from '$lib/e2ee-store';
	import type { JsonObject } from '$lib/server/db';
	import ListChecks from '@lucide/svelte/icons/list-checks';
	import BulkApproval from './BulkApproval.svelte';

	type Session = { id: string; is_archived?: boolean; agent_token_id?: string | null };
	type Summaries = Record<string, { status: string; updated_at?: string | Date } | undefined>;
	type Target = { id: string; title: string; kind: 'email' | 'spend' };

	let {
		sessions,
		encryptedRules,
		emailSummaries,
		spendSummaries,
		titles
	}: {
		sessions: Session[];
		encryptedRules: JsonObject | null;
		emailSummaries: Summaries;
		spendSummaries: Summaries;
		titles: Record<string, { title: string } | undefined>;
	} = $props();

	let matches = $state.raw<Pick<Target, 'id' | 'kind'>[]>([]);
	let dialog = $state.raw<{ targets: Target[]; check: (item: PreparedItem) => boolean } | null>(
		null
	);
	let error = $state('');

	/** Oldest first, so daily totals go to what has waited longest. */
	const pending = $derived(
		sessions
			.filter((session) => !session.is_archived)
			.flatMap(({ id }) => {
				const kind = (['email', 'spend'] as const).find(
					(name) => (name === 'email' ? emailSummaries : spendSummaries)[id]?.status === 'pending'
				);
				return kind ? [{ id, kind }] : [];
			})
			.reverse()
	);
	/** Changes when something arrives, is edited or is decided, but not on every poll. */
	const pendingKey = $derived(
		pending
			.map(({ id, kind }) => {
				const summary = (kind === 'email' ? emailSummaries : spendSummaries)[id];
				return `${id}:${new Date(summary?.updated_at ?? 0).getTime()}`;
			})
			.join()
	);
	const rulesKey = $derived(JSON.stringify(encryptedRules));

	const agentOf = (id: string) => sessions.find((row) => row.id === id)?.agent_token_id ?? null;

	async function findMatches(
		rules: ApprovalRule[],
		items: typeof pending,
		key: CryptoKey,
		signal: AbortSignal
	): Promise<typeof pending> {
		const wanted = items.filter(({ kind }) => rules.some((rule) => rule.kind === kind));
		if (!wanted.length) return [];
		const spend: SpendList = wanted.some(({ kind }) => kind === 'spend')
			? await loadSpend(key, signal)
			: { open: [], recent: [] };
		const prepared = new Map<string, PreparedItem>(spend.open.map((item) => [item.id, item]));
		await processItems(
			wanted.filter(({ kind }) => kind === 'email'),
			async ({ id }) => {
				prepared.set(id, await prepareEmail(id, key, signal));
			},
			// An email with missing fields matches nothing.
			() => undefined,
			signal
		);
		const checker = new RuleChecker(rules, spend.recent);
		return wanted.filter(({ id }) => {
			const item = prepared.get(id);
			return item && !item.retry && checker.claim(toAction(item, agentOf(id)));
		});
	}

	$effect(() => {
		void pendingKey;
		void rulesKey;
		const key = $e2eePrivateKey;
		if (!key || !encryptedRules || !pendingKey) {
			matches = [];
			return;
		}
		const controller = new AbortController();
		void decryptRules(encryptedRules, key)
			.then((rules) => findMatches(rules, pending, key, controller.signal))
			.then((found) => {
				if (!controller.signal.aborted) matches = found;
			})
			.catch((err) => {
				if (controller.signal.aborted) return;
				console.error('[rules] could not check pending items:', err);
				matches = [];
			});
		return () => controller.abort();
	});

	async function review() {
		const key = $e2eePrivateKey;
		if (!key) return;
		error = '';
		try {
			// Read rules and totals again: another device may have approved something since.
			const [rules, spend] = await Promise.all([
				decryptRules(encryptedRules, key),
				matches.some(({ kind }) => kind === 'spend') ? loadSpend(key) : null
			]);
			const checker = new RuleChecker(rules, spend?.recent ?? []);
			dialog = {
				targets: matches.map((match) => ({
					...match,
					title: titles[match.id]?.title ?? (match.kind === 'email' ? 'Email draft' : 'Payment')
				})),
				check: (item) => !item.retry && checker.claim(toAction(item, agentOf(item.id)))
			};
		} catch {
			error = 'Could not check your rules. Try again.';
		}
	}
</script>

{#if matches.length}
	<div
		class="mb-3 flex items-center justify-between gap-2 rounded-[10px] border border-blue-200 bg-blue-50 px-3 py-2 dark:border-blue-900 dark:bg-blue-950/40"
	>
		<p class="flex items-center gap-2 text-[13px] text-slate-700 dark:text-slate-200">
			<ListChecks class="h-4 w-4 shrink-0 text-[#2563eb] dark:text-blue-300" />
			{matches.length}
			{matches.length === 1 ? 'matches' : 'match'} your rules
		</p>
		<button
			type="button"
			onclick={review}
			class="shrink-0 text-[13px] font-semibold text-[#2563eb] hover:underline dark:text-blue-300"
			>Approve all…</button
		>
	</div>
	{#if error}<p class="mb-2 px-1 text-xs text-red-600 dark:text-red-400" role="alert">
			{error}
		</p>{/if}
{/if}

{#if dialog}
	<BulkApproval targets={dialog.targets} check={dialog.check} onclose={() => (dialog = null)} />
{/if}
