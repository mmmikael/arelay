<script lang="ts">
	import { invalidate } from '$app/navigation';
	import type { NotificationPreferences } from '$lib/server/notifications/db';
	import Bell from '@lucide/svelte/icons/bell';
	import { pushState, turnOffPush, turnOnPush, type PushState } from '$lib/push';
	import { onMount } from 'svelte';

	let {
		preferences,
		email,
		pushPublicKey
	}: {
		preferences: NotificationPreferences;
		email: string;
		pushPublicKey: string | null;
	} = $props();

	let draft = $derived({ ...preferences });
	let saving = $state(false);
	let status = $state('');
	let error = $state('');
	let browserTimeZone = $state('');
	let push = $state<PushState>('unsupported');

	onMount(() => {
		browserTimeZone = Intl.DateTimeFormat().resolvedOptions().timeZone;
		if (pushPublicKey) void pushState().then((state) => (push = state));
	});

	const hourLabel = (hour: number) => `${String(hour).padStart(2, '0')}:00`;

	async function togglePush(on: boolean) {
		if (!pushPublicKey) return;
		saving = true;
		status = '';
		error = '';
		try {
			if (on) await turnOnPush(pushPublicKey);
			else await turnOffPush();
			status = 'Saved';
		} catch (err) {
			error = err instanceof Error ? err.message : 'Could not change push notifications';
		} finally {
			push = await pushState();
			saving = false;
		}
	}

	async function save(change: Partial<NotificationPreferences>) {
		draft = { ...draft, ...change, timeZone: browserTimeZone || draft.timeZone };
		saving = true;
		status = '';
		error = '';
		try {
			const res = await fetch('/api/account/notifications', {
				method: 'PUT',
				headers: { 'Content-Type': 'application/json' },
				body: JSON.stringify(draft)
			});
			const result = await res.json();
			if (!res.ok) throw new Error(result.error || 'Could not save');
			status = 'Saved';
		} catch (err) {
			error = err instanceof Error ? err.message : 'Could not save';
		} finally {
			// Also after a failure: shows what is really stored.
			await invalidate('account:notifications');
			saving = false;
		}
	}
</script>

<section
	id="notifications"
	class="mt-4 rounded-2xl border border-slate-200 bg-white p-4 shadow-sm dark:border-slate-800 dark:bg-slate-900 sm:p-5"
>
	<div class="flex items-start gap-3">
		<span
			class="inline-flex h-9 w-9 shrink-0 items-center justify-center rounded-full bg-slate-100 text-slate-600 dark:bg-slate-800 dark:text-slate-300"
		>
			<Bell class="h-4 w-4" />
		</span>
		<div class="min-w-0 flex-1">
			<div class="flex items-center justify-between gap-2">
				<h2 class="text-sm font-semibold text-slate-900 dark:text-slate-100">Notifications</h2>
				<span class="text-xs text-slate-500 dark:text-slate-400" role="status">{status}</span>
			</div>
			<p class="mt-1 text-xs text-slate-500 dark:text-slate-400">
				Sent to {email}. Notifications show counts only, never titles or content.
			</p>

			<label class="mt-3 flex items-start gap-2.5 text-sm text-slate-700 dark:text-slate-200">
				<input
					type="checkbox"
					class="mt-0.5 h-4 w-4"
					checked={draft.approvalEmails}
					disabled={saving}
					onchange={(event) => save({ approvalEmails: event.currentTarget.checked })}
				/>
				<span>
					Email me when an agent needs me
					<span class="block text-xs text-slate-500 dark:text-slate-400">
						After 2 minutes if it is still waiting, and at most every 15 minutes.
					</span>
				</span>
			</label>

			<div class="mt-3 flex flex-wrap items-center gap-2.5 text-sm">
				<label class="flex items-center gap-2.5 text-slate-700 dark:text-slate-200">
					<input
						type="checkbox"
						class="h-4 w-4"
						checked={draft.dailyEmail}
						disabled={saving}
						onchange={(event) => save({ dailyEmail: event.currentTarget.checked })}
					/>
					Email me a daily count
				</label>
				{#if draft.dailyEmail}
					<select
						aria-label="Time of the daily email"
						class="h-8 rounded-lg border border-slate-200 bg-white px-2 text-sm dark:border-slate-700 dark:bg-slate-950"
						value={draft.dailyHour}
						disabled={saving}
						onchange={(event) => save({ dailyHour: Number(event.currentTarget.value) })}
					>
						{#each Array.from({ length: 24 }, (_, hour) => hour) as hour (hour)}
							<option value={hour}>{hourLabel(hour)}</option>
						{/each}
					</select>
					<span class="text-xs text-slate-500 dark:text-slate-400">{draft.timeZone}</span>
				{/if}
			</div>

			{#if pushPublicKey}
				<label class="mt-3 flex items-start gap-2.5 text-sm text-slate-700 dark:text-slate-200">
					<input
						type="checkbox"
						class="mt-0.5 h-4 w-4"
						checked={push === 'on'}
						disabled={saving || push === 'unsupported' || push === 'blocked'}
						onchange={(event) => togglePush(event.currentTarget.checked)}
					/>
					<span>
						Notify me on this device
						<span class="block text-xs text-slate-500 dark:text-slate-400">
							{#if push === 'blocked'}
								Blocked in this browser. Allow notifications for this site in its settings first.
							{:else if push === 'unsupported'}
								Not available in this browser. On iPhone and iPad, add Agent Relay to the Home
								Screen and open it from there.
							{:else}
								A push notification with a count, never titles or content. Set it up once on each
								device.
							{/if}
						</span>
					</span>
				</label>
			{/if}
			<label class="mt-3 flex items-start gap-2.5 text-sm text-slate-700 dark:text-slate-200">
				<input
					type="checkbox"
					class="mt-0.5 h-4 w-4"
					checked={draft.productUpdates}
					disabled={saving}
					onchange={(event) => save({ productUpdates: event.currentTarget.checked })}
				/>
				<span>
					Email me product updates
					<span class="block text-xs text-slate-500 dark:text-slate-400">
						Occasional news about Agent Relay.
					</span>
				</span>
			</label>
			{#if error}<p class="mt-2 text-sm text-red-600 dark:text-red-400">{error}</p>{/if}
		</div>
	</div>
</section>
