<script lang="ts">
	import DailyBrief from '$lib/components/portal/DailyBrief.svelte';
	import { needsYouTitlePrefix } from '$lib/portal/sidebar-filter';
	import type { PageData } from './$types';

	let { data }: { data: PageData } = $props();
</script>

<svelte:head>
	<title>{needsYouTitlePrefix(data.sessions)}Daily brief — Agent Relay</title>
</svelte:head>

<DailyBrief sessions={data.sessions} />
