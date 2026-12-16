<script lang="ts">
	import { invalidate } from '$app/navigation';
	import {
		startAuthentication,
		startRegistration,
		type PublicKeyCredentialCreationOptionsJSON
	} from '@simplewebauthn/browser';
	import Button from '$lib/components/ui/button/button.svelte';

	let options = $state.raw<PublicKeyCredentialCreationOptionsJSON | null>(null);
	let busy = $state(false);
	let error = $state('');
	let notice = $state('');

	async function post(step: 'reauth' | 'options' | 'verify', body?: unknown) {
		const response = await fetch('/api/auth/passkeys/register/' + step, {
			method: 'POST',
			headers: { 'Content-Type': 'application/json' },
			body: JSON.stringify(body ?? {})
		});
		const result = await response.json();
		if (!response.ok) throw new Error(result.error || 'Could not add passkey.');
		return result;
	}

	async function addPasskey() {
		if (busy) return;
		busy = true;
		error = '';
		notice = '';
		try {
			if (!options) {
				const assertion = await startAuthentication({ optionsJSON: await post('reauth') });
				options = await post('options', assertion);
				return;
			}

			const registration = await startRegistration({ optionsJSON: options });
			await post('verify', registration);
			options = null;
			notice = 'Passkey added. You can now use it to sign in.';
			await invalidate('account:passkeys');
		} catch (err) {
			options = null;
			if (notice) {
				error = 'Reload the page to see your new passkey.';
			} else if (err instanceof Error && err.name === 'InvalidStateError') {
				error =
					'This provider already has a passkey for your account. Choose a different provider or security key.';
			} else {
				error = err instanceof Error ? err.message : 'Could not add passkey.';
			}
		} finally {
			busy = false;
		}
	}
</script>

<div class="mt-3 space-y-2 text-xs text-slate-600 dark:text-slate-300">
	<p aria-live="polite">
		{options
			? 'Choose a different password manager or security key to store your backup.'
			: 'To add a backup, first verify an existing passkey.'}
	</p>
	<div class="flex flex-wrap gap-2">
		<Button variant="outline" size="sm" onclick={addPasskey} disabled={busy}>
			{busy ? 'Waiting for passkey…' : options ? 'Create backup passkey' : 'Add passkey'}
		</Button>
		{#if options}
			<Button variant="ghost" size="sm" onclick={() => (options = null)} disabled={busy}
				>Cancel</Button
			>
		{/if}
	</div>
	{#if notice}<p role="status" class="text-emerald-700 dark:text-emerald-300">{notice}</p>{/if}
	{#if error}<p role="alert" class="text-red-700 dark:text-red-300">{error}</p>{/if}
</div>
