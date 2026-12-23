<script lang="ts">
	import { invalidate } from '$app/navigation';
	import { startAuthentication } from '@simplewebauthn/browser';
	import Button from '$lib/components/ui/button/button.svelte';
	import { unlockPrivateKey } from '$lib/e2ee';
	import { loadE2eeConfigState } from '$lib/e2ee-config-client';
	import { clearE2eePasskeyHint } from '$lib/e2ee-passkey-hint';
	import { e2eeConfig } from '$lib/e2ee-store';

	let { passkeyId, label }: { passkeyId: string; label: string } = $props();

	let confirming = $state(false);
	let busy = $state(false);
	let error = $state('');
	let recoveryKey = $state('');

	// Removing this passkey leaves the recovery key as the only way to read deliveries.
	const unlocksDeliveries = $derived(
		$e2eeConfig.passkeyCredentialId === passkeyId ||
			$e2eeConfig.passkeyEncryptedPrivateKey?.credentialId === passkeyId
	);

	function close() {
		confirming = false;
		error = '';
		recoveryKey = '';
	}

	async function request(url: string, method: string, body: unknown = {}) {
		const response = await fetch(url, {
			method,
			headers: { 'Content-Type': 'application/json' },
			body: JSON.stringify(body)
		});
		if (response.status === 204) return null;
		const result = await response.json();
		if (!response.ok) throw new Error(result.error || 'Could not remove passkey.');
		return result;
	}

	async function remove() {
		if (busy) return;
		busy = true;
		error = '';
		try {
			if (unlocksDeliveries) {
				if (!$e2eeConfig.encryptedPrivateKey) throw new Error('Reload the page and try again.');
				await unlockPrivateKey($e2eeConfig.encryptedPrivateKey, recoveryKey).catch(() => {
					throw new Error('That recovery key does not unlock your deliveries.');
				});
			}
			const optionsJSON = await request('/api/auth/passkeys/register/reauth', 'POST');
			optionsJSON.allowCredentials = optionsJSON.allowCredentials?.filter(
				(credential: { id: string }) => credential.id !== passkeyId
			);
			const assertion = await startAuthentication({ optionsJSON });
			await request(`/api/account/passkeys/${encodeURIComponent(passkeyId)}`, 'DELETE', assertion);
			if (unlocksDeliveries) {
				clearE2eePasskeyHint();
				await loadE2eeConfigState();
			}
			close();
			await invalidate('account:passkeys');
		} catch (err) {
			error = err instanceof Error ? err.message : 'Could not remove passkey.';
		} finally {
			busy = false;
		}
	}
</script>

{#if !confirming}
	<button
		type="button"
		class="mt-2 text-xs font-medium text-red-700 hover:underline dark:text-red-300"
		aria-label={`Remove ${label}`}
		onclick={() => (confirming = true)}
	>
		Remove
	</button>
{:else}
	<div class="mt-3 space-y-2 text-xs text-slate-600 dark:text-slate-300">
		<p>
			This passkey will stop working, and devices signed in with it will be signed out. Confirm with
			a passkey you are keeping.
		</p>
		{#if unlocksDeliveries}
			<p class="text-amber-800 dark:text-amber-200">
				This passkey also unlocks your deliveries. Once it is removed, only your recovery key can.
				Enter the recovery key to confirm you have it.
			</p>
			<input
				bind:value={recoveryKey}
				type="password"
				autocomplete="off"
				aria-label="Recovery key"
				placeholder="Recovery key"
				class="w-full rounded-lg border border-slate-200 bg-white px-3 py-2 font-mono text-sm dark:border-slate-700 dark:bg-slate-900"
			/>
		{/if}
		<div class="flex flex-wrap gap-2">
			<Button
				variant="destructive"
				size="sm"
				onclick={remove}
				disabled={busy || (unlocksDeliveries && !recoveryKey.trim())}
			>
				{busy ? 'Waiting for passkey…' : 'Remove passkey'}
			</Button>
			<Button variant="ghost" size="sm" onclick={close} disabled={busy}>Cancel</Button>
		</div>
		{#if error}<p role="alert" class="text-red-700 dark:text-red-300">{error}</p>{/if}
	</div>
{/if}
