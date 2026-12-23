<script lang="ts">
	import { e2eePrivateKey } from '$lib/e2ee-store';
	import type { JsonObject } from '$lib/server/db';
	import { decryptReply } from '$lib/session-reply';

	/** The note sent with a rejection. */
	let { copy }: { copy: JsonObject } = $props();
	let text = $state('');

	$effect(() => {
		const privateKey = $e2eePrivateKey;
		text = '';
		if (!privateKey) return;
		let cancelled = false;
		decryptReply(copy, privateKey).then(
			(reply) => {
				if (!cancelled) text = reply.text ?? '';
			},
			(err) => console.error('[e2ee] note decrypt failed:', err)
		);
		return () => {
			cancelled = true;
		};
	});
</script>

{#if text}
	<p
		class="shrink-0 whitespace-pre-wrap bg-slate-100 px-4 pb-2.5 text-sm text-slate-700 [overflow-wrap:anywhere] dark:bg-slate-900 dark:text-slate-300 sm:px-6"
	>
		<span class="font-medium">Your note:</span>
		{text}
	</p>
{/if}
