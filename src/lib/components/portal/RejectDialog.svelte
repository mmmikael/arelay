<script lang="ts">
	import * as AlertDialog from '$lib/components/ui/alert-dialog';
	import Button from '$lib/components/ui/button/button.svelte';
	import { e2eeConfig, e2eePrivateKey } from '$lib/e2ee-store';
	import type { JsonObject } from '$lib/server/db';
	import { encryptReply, MAX_REPLY_CHARS } from '$lib/session-reply';

	/** Rejects an email or payment, with an optional note the agent can act on. */
	let {
		open = $bindable(false),
		url,
		encryptedReplyKey,
		description,
		onRejected
	}: {
		open?: boolean;
		url: string;
		/** Null when the agent cannot receive a note. */
		encryptedReplyKey: JsonObject | null;
		description: string;
		onRejected: () => Promise<void>;
	} = $props();

	let note = $state('');
	let busy = $state(false);
	let error = $state('');

	async function reject() {
		if (busy) return;
		busy = true;
		error = '';
		try {
			const text = note.trim();
			let body: string | undefined;
			if (text && encryptedReplyKey) {
				if (!$e2eePrivateKey || !$e2eeConfig.publicKeyJwk) {
					throw new Error('Unlock your deliveries to send a note.');
				}
				body = JSON.stringify(
					await encryptReply({
						reply: { text },
						encryptedReplyKey,
						privateKey: $e2eePrivateKey,
						publicKeyJwk: $e2eeConfig.publicKeyJwk
					})
				);
			}
			const res = await fetch(url, {
				method: 'POST',
				headers: { 'Content-Type': 'application/json' },
				body
			});
			const result = await res.json();
			if (!res.ok) throw new Error(result.error || 'Could not reject it');
			await onRejected();
			open = false;
			note = '';
		} catch (err) {
			error = err instanceof Error ? err.message : 'Could not reject it';
		} finally {
			busy = false;
		}
	}
</script>

<AlertDialog.Root bind:open>
	<AlertDialog.Content>
		<AlertDialog.Header>
			<AlertDialog.Title>Reject this?</AlertDialog.Title>
			<AlertDialog.Description>{description}</AlertDialog.Description>
		</AlertDialog.Header>
		{#if encryptedReplyKey && $e2eePrivateKey}
			<label class="grid gap-1.5 text-left text-sm text-slate-700 dark:text-slate-300">
				What should the agent change? (optional)
				<textarea
					bind:value={note}
					disabled={busy}
					maxlength={MAX_REPLY_CHARS}
					rows="3"
					class="w-full resize-y rounded-lg border border-slate-300 bg-white p-2.5 text-base text-slate-900 dark:border-slate-700 dark:bg-slate-900 dark:text-slate-100 sm:text-sm"
				></textarea>
			</label>
		{/if}
		{#if error}<p role="alert" class="text-sm text-red-600 dark:text-red-400">{error}</p>{/if}
		<AlertDialog.Footer>
			<AlertDialog.Cancel disabled={busy}>Cancel</AlertDialog.Cancel>
			<Button disabled={busy} onclick={reject}>
				{busy ? 'Rejecting…' : 'Reject'}
			</Button>
		</AlertDialog.Footer>
	</AlertDialog.Content>
</AlertDialog.Root>
