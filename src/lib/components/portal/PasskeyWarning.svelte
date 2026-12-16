<script lang="ts">
	let { passkeys }: { passkeys: { backedUp: boolean; deviceType: string | null }[] } = $props();
</script>

{#if passkeys.length === 1 && !passkeys[0].backedUp}
	<p
		class="mt-3 rounded-lg bg-amber-50 p-3 text-sm text-amber-900 dark:bg-amber-950/40 dark:text-amber-200"
	>
		{passkeys[0].deviceType === 'singleDevice'
			? 'Your only passkey is tied to one device.'
			: 'Your only passkey has no confirmed backup.'}
		Losing it would permanently lock you out. Add a backup in Account → Passkeys.
	</p>
{/if}
