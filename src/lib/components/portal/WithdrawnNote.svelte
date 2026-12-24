<script lang="ts">
	import { decryptString, type EncryptedEnvelope } from '$lib/e2ee';
	import { e2eePrivateKey } from '$lib/e2ee-store';
	import type { JsonObject } from '$lib/server/db';
	import Undo2 from '@lucide/svelte/icons/undo-2';

	/** Shown on a request its agent took back. */
	let { withdrawnAt, reason }: { withdrawnAt: string | Date; reason: JsonObject | null } = $props();
	let text = $state('');

	$effect(() => {
		const privateKey = $e2eePrivateKey;
		text = '';
		if (!privateKey || !reason) return;
		let cancelled = false;
		decryptString(reason as unknown as EncryptedEnvelope, privateKey).then(
			(value) => {
				if (!cancelled) text = value;
			},
			(err) => console.error('[e2ee] withdrawal reason decrypt failed:', err)
		);
		return () => {
			cancelled = true;
		};
	});
</script>

<div
	class="flex shrink-0 items-start gap-2 border-b border-slate-200 bg-slate-100 px-4 py-2.5 text-sm text-slate-700 dark:border-slate-800 dark:bg-slate-900 dark:text-slate-300 sm:px-6"
>
	<Undo2 class="mt-0.5 h-4 w-4 shrink-0" aria-hidden="true" />
	<div class="max-h-32 min-w-0 overflow-y-auto [overflow-wrap:anywhere]">
		<p>
			Withdrawn by the agent {new Date(withdrawnAt).toLocaleString(undefined, {
				dateStyle: 'medium',
				timeStyle: 'short'
			})}. Nothing to decide.
		</p>
		{#if text}<p class="mt-1 whitespace-pre-wrap">
				<span class="font-medium">The agent's reason:</span>
				{text}
			</p>{/if}
	</div>
</div>
