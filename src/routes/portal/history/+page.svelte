<script lang="ts">
	import { hasProFeatures } from '$lib/billing/plans';
	import ApprovalHistory from '$lib/components/portal/ApprovalHistory.svelte';
	import { needsYouTitlePrefix } from '$lib/portal/sidebar-filter';
	import type { PageData } from './$types';

	let { data }: { data: PageData } = $props();
</script>

<svelte:head>
	<title>{needsYouTitlePrefix(data.sessions)}Approval history — Agent Relay</title>
</svelte:head>

{#if data.currentUser}
	<ApprovalHistory userId={data.currentUser.id} canExport={hasProFeatures(data.billing)} />
{/if}
