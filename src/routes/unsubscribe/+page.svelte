<script lang="ts">
	import Logo from '$lib/components/Logo.svelte';
	import Button from '$lib/components/ui/button/button.svelte';
	import type { ActionData, PageData } from './$types';

	let { data, form }: { data: PageData; form: ActionData } = $props();
	const name = $derived(
		data.kind === 'updates'
			? 'product updates'
			: data.kind === 'daily'
				? 'daily emails'
				: 'emails when an agent needs you'
	);
	const stillSent = $derived(
		data.kind === 'updates'
			? 'This only stops news about Agent Relay. Your notification settings stay as they are.'
			: 'Your deliveries still arrive in Agent Relay.'
	);
</script>

<svelte:head>
	<title>Email settings — Agent Relay</title>
	<meta name="robots" content="noindex, nofollow" />
</svelte:head>

<main
	class="flex min-h-screen items-center justify-center bg-slate-50 px-4 text-slate-900 dark:bg-slate-950 dark:text-slate-100"
>
	<div
		class="w-full max-w-md rounded-2xl border border-slate-200 bg-white p-6 shadow-sm dark:border-slate-800 dark:bg-slate-900"
	>
		<div class="flex items-center gap-2 font-semibold"><Logo class="h-6 w-6" /> Agent Relay</div>
		{#if form?.done}
			<h1 class="mt-5 text-lg font-semibold">You will not get these emails anymore</h1>
			<p class="mt-2 text-sm text-slate-600 dark:text-slate-300">
				{stillSent} Turn these emails back on under Account in
				<a class="underline" href="/portal/account">Agent Relay</a>.
			</p>
		{:else if data.kind}
			<h1 class="mt-5 text-lg font-semibold">Stop {name}?</h1>
			<p class="mt-2 text-sm text-slate-600 dark:text-slate-300">
				{stillSent}
			</p>
			<form method="POST" class="mt-5"><Button type="submit">Stop these emails</Button></form>
		{:else}
			<h1 class="mt-5 text-lg font-semibold">This link does not work</h1>
			<p class="mt-2 text-sm text-slate-600 dark:text-slate-300">
				Change your email settings under Account in
				<a class="underline" href="/portal/account">Agent Relay</a>.
			</p>
		{/if}
	</div>
</main>
