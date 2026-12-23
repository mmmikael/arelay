<script lang="ts">
	import { invalidate } from '$app/navigation';
	import Button from '$lib/components/ui/button/button.svelte';
	import Input from '$lib/components/ui/input/input.svelte';
	import { decryptRules, normalizeAddress, type ApprovalRule } from '$lib/approval-rules';
	import { encryptString } from '$lib/e2ee';
	import { e2eeConfig, e2eePrivateKey } from '$lib/e2ee-store';
	import { parseRecipientInput } from '$lib/email-draft-review-actions';
	import { ENSURE_E2EE_UNLOCK_KEY, type EnsureE2eeUnlock } from '$lib/portal-context';
	import type { JsonObject } from '$lib/server/db';
	import { formatSpendAmount } from '$lib/spend-request-status';
	import ListChecks from '@lucide/svelte/icons/list-checks';
	import { getContext } from 'svelte';

	let {
		encryptedRules,
		version,
		agents,
		included,
		kinds
	}: {
		encryptedRules: JsonObject | null;
		version: string | null;
		agents: { id: string; name: string }[];
		/** False on the hosted free plan. */
		included: boolean;
		kinds: ApprovalRule['kind'][];
	} = $props();

	const ensureUnlocked = getContext<EnsureE2eeUnlock>(ENSURE_E2EE_UNLOCK_KEY);
	const selectClass =
		'h-9 w-full rounded-lg border border-slate-200 bg-white px-2.5 text-sm text-slate-900 dark:border-slate-700 dark:bg-slate-950 dark:text-slate-100';

	let rules = $state.raw<ApprovalRule[]>([]);
	let adding = $state(false);
	let saving = $state(false);
	let error = $state('');

	let kind = $state<ApprovalRule['kind']>('spend');
	let agentTokenId = $state('');
	let payee = $state('');
	let currency = $state('USD');
	let maxAmount = $state('');
	let dailyMax = $state('');
	let recipients = $state('');

	$effect(() => {
		const key = $e2eePrivateKey;
		if (!key) {
			rules = [];
			return;
		}
		let cancelled = false;
		decryptRules(encryptedRules, key)
			.then((list) => {
				if (!cancelled) rules = list;
			})
			.catch(() => {
				if (!cancelled) error = 'Could not read your rules.';
			});
		return () => {
			cancelled = true;
		};
	});

	const agentName = (id: string | null) =>
		id === null
			? 'any agent'
			: (agents.find((agent) => agent.id === id)?.name ?? 'a revoked agent');

	const describe = (rule: ApprovalRule) =>
		rule.kind === 'spend'
			? `Up to ${formatSpendAmount(rule.maxAmountMinor, rule.currency)} to ${rule.payee}, and at most ${formatSpendAmount(rule.dailyMaxMinor, rule.currency)} in 24 hours`
			: `Email only to ${rule.recipients.join(', ')}`;

	function toMinor(value: string): number {
		const number = Number(value);
		return Number.isFinite(number) ? Math.round(number * 100) : 0;
	}

	function readForm(): ApprovalRule {
		const base = { id: crypto.randomUUID(), agentTokenId: agentTokenId || null };
		if (kind === 'email') {
			const list = [...new Set(parseRecipientInput(recipients).map(normalizeAddress))];
			if (!list.length || list.some((address) => !/^[^\s@<>]+@[^\s@<>]+$/.test(address))) {
				throw new Error('Enter full email addresses, separated by commas.');
			}
			return { ...base, kind, recipients: list };
		}
		const [maxAmountMinor, dailyMaxMinor] = [toMinor(maxAmount), toMinor(dailyMax)];
		if (!payee.trim()) throw new Error('Enter the payee as your agent writes it.');
		if (!/^[a-z]{3}$/i.test(currency.trim())) {
			throw new Error('Enter a three-letter currency, such as USD.');
		}
		if (maxAmountMinor <= 0) throw new Error('Enter the most for one payment.');
		if (dailyMaxMinor < maxAmountMinor) {
			throw new Error('The 24-hour limit must be at least the limit for one payment.');
		}
		return {
			...base,
			kind,
			payee: payee.trim(),
			currency: currency.trim().toLowerCase(),
			maxAmountMinor,
			dailyMaxMinor
		};
	}

	async function save(next: ApprovalRule[]) {
		const publicKey = $e2eeConfig.publicKeyJwk;
		if (!publicKey) throw new Error('Reload the page and try again.');
		const res = await fetch('/api/account/rules', {
			method: 'PUT',
			headers: { 'content-type': 'application/json' },
			body: JSON.stringify({
				encrypted_rules: await encryptString(JSON.stringify({ v: 1, rules: next }), publicKey),
				version
			})
		});
		if (!res.ok) {
			const result = await res.json().catch(() => null);
			throw new Error(result?.error || 'Could not save your rules.');
		}
		await invalidate('account:approvals');
	}

	async function change(next: () => ApprovalRule[]) {
		saving = true;
		error = '';
		try {
			await save(next());
			adding = false;
			payee = maxAmount = dailyMax = recipients = '';
		} catch (err) {
			error = err instanceof Error ? err.message : 'Could not save your rules.';
		} finally {
			saving = false;
		}
	}

	async function startAdding() {
		if (!$e2eePrivateKey && !(await ensureUnlocked())) return;
		error = '';
		kind = kinds[0];
		adding = true;
	}
</script>

<section
	id="rules"
	class="mt-4 rounded-2xl border border-slate-200 bg-white p-4 shadow-sm dark:border-slate-800 dark:bg-slate-900 sm:p-5"
>
	<div class="flex items-start gap-3">
		<span
			class="inline-flex h-9 w-9 shrink-0 items-center justify-center rounded-full bg-slate-100 text-slate-600 dark:bg-slate-800 dark:text-slate-300"
		>
			<ListChecks class="h-4 w-4" />
		</span>
		<div class="min-w-0 flex-1">
			<h2 class="text-sm font-semibold text-slate-900 dark:text-slate-100">Approval rules</h2>
			<p class="mt-1 text-xs text-slate-500 dark:text-slate-400">
				Requests that match a rule are grouped, so you can approve them in one step. Nothing is
				approved without you. Rules are encrypted and checked in your browser.
			</p>

			{#if !included}
				<p class="mt-3 text-sm text-slate-600 dark:text-slate-300">
					Rules are part of <a class="underline underline-offset-2" href="/pricing">Pro</a>.
				</p>
			{:else}
				{#if !$e2eePrivateKey && encryptedRules}
					<Button class="mt-3" variant="outline" size="sm" onclick={() => ensureUnlocked()}
						>Unlock to see your rules</Button
					>
				{/if}
				{#if rules.length}
					<ul class="mt-3 space-y-2">
						{#each rules as rule (rule.id)}
							<li
								class="flex items-start justify-between gap-3 rounded-xl bg-slate-50 p-3 text-sm dark:bg-slate-950"
							>
								<span class="min-w-0 break-words text-slate-900 dark:text-slate-100">
									{describe(rule)}
									<span class="block text-xs text-slate-500 dark:text-slate-400"
										>From {agentName(rule.agentTokenId)}</span
									>
								</span>
								<Button
									variant="outline"
									size="sm"
									disabled={saving}
									onclick={() => change(() => rules.filter(({ id }) => id !== rule.id))}
									>Remove</Button
								>
							</li>
						{/each}
					</ul>
				{/if}

				{#if adding}
					<form
						class="mt-3 grid gap-3 text-xs font-medium text-slate-700 dark:text-slate-300 sm:grid-cols-2"
						onsubmit={(event) => {
							event.preventDefault();
							void change(() => [...rules, readForm()]);
						}}
					>
						<label class="grid gap-1.5">
							Type
							<select class={selectClass} bind:value={kind}>
								{#each kinds as option (option)}
									<option value={option}>{option === 'spend' ? 'Payment' : 'Email'}</option>
								{/each}
							</select>
						</label>
						<label class="grid gap-1.5">
							Agent
							<select class={selectClass} bind:value={agentTokenId}>
								<option value="">Any agent</option>
								{#each agents as agent (agent.id)}
									<option value={agent.id}>{agent.name}</option>
								{/each}
							</select>
						</label>
						{#if kind === 'spend'}
							<label class="grid gap-1.5">
								Payee, exactly as the agent writes it
								<Input class="h-9" bind:value={payee} />
							</label>
							<label class="grid gap-1.5">
								Currency
								<Input class="h-9" bind:value={currency} maxlength={3} />
							</label>
							<label class="grid gap-1.5">
								Most for one payment
								<Input class="h-9" inputmode="decimal" bind:value={maxAmount} />
							</label>
							<label class="grid gap-1.5">
								Most in 24 hours
								<Input class="h-9" inputmode="decimal" bind:value={dailyMax} />
							</label>
						{:else}
							<label class="grid gap-1.5 sm:col-span-2">
								Only to these addresses, separated by commas
								<Input class="h-9" bind:value={recipients} />
							</label>
						{/if}
						<div class="flex gap-2 sm:col-span-2">
							<Button size="sm" type="submit" disabled={saving}
								>{saving ? 'Saving…' : 'Save rule'}</Button
							>
							<Button size="sm" variant="outline" onclick={() => (adding = false)} disabled={saving}
								>Cancel</Button
							>
						</div>
					</form>
				{:else}
					<Button class="mt-3" variant="outline" size="sm" onclick={startAdding}>Add rule</Button>
				{/if}
			{/if}
			{#if error}
				<p class="mt-2 text-sm text-red-600 dark:text-red-400" role="alert">{error}</p>
			{/if}
		</div>
	</div>
</section>
