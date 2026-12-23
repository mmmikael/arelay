<script lang="ts">
	import { hasProFeatures } from '$lib/billing/plans';
	import DailyBrief from '$lib/components/portal/DailyBrief.svelte';
	import { needsYouTitlePrefix } from '$lib/portal/sidebar-filter';
	import type { PageData } from './$types';

	let { data }: { data: PageData } = $props();
</script>

<svelte:head>
	<title>{needsYouTitlePrefix(data.sessions)}Daily brief — Agent Relay</title>
</svelte:head>

<DailyBrief sessions={data.sessions} includesUpdates={hasProFeatures(data.billing)} />
