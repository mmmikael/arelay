<script lang="ts">
	import Logo from '$lib/components/Logo.svelte';
	import ThemeToggle from '$lib/components/ThemeToggle.svelte';
	import { markNewsSeen } from '$lib/whats-new';
	import { onMount } from 'svelte';

	const images = import.meta.glob<string>('$lib/assets/whats-new/*.webp', {
		eager: true,
		query: '?url',
		import: 'default'
	});
	const image = (name: string) => images[`/src/lib/assets/whats-new/${name}.webp`];

	type Size = [width: number, height: number];
	const changes: Array<{
		id: string;
		title: string;
		text: string;
		more?: string;
		link?: { href: string; label: string };
		alt: string;
		wide: Size;
		phone: Size;
	}> = [
		{
			id: 'question',
			title: 'Your agents can ask you questions',
			text: 'When an agent cannot continue without you, it asks in your inbox. Pick a suggested answer or write your own, on your computer or your phone. Only the agent that asked can read your reply.',
			more: 'If your agent is already connected, restart it to get this.',
			link: { href: '/getting-started', label: 'Connect an agent' },
			alt: 'A question from an agent, "Deploy the new checkout today?", with two suggested answers and a box to write your own.',
			wide: [760, 312],
			phone: [390, 430]
		},
		{
			id: 'needs-you',
			title: 'See what needs you first',
			text: 'Questions, approvals and problems are now at the top of your inbox. The daily brief shows them on one page, so the rest can wait.',
			link: { href: '/portal/brief', label: 'Open your daily brief' },
			alt: 'The inbox with three items under "Needs you": a failed backup, an email to approve and a question.',
			wide: [1000, 600],
			phone: [390, 600]
		},
		{
			id: 'notifications',
			title: 'Hear about it when an agent is waiting',
			text: 'You get an email when an agent needs you. You can also turn on notifications on your phone or computer. They only say how many items are waiting, never what is in them.',
			more: 'On an iPhone, add Agent Relay to your Home Screen first.',
			link: { href: '/portal/account#notifications', label: 'Choose your notifications' },
			alt: 'The notification settings: email when an agent needs you, a daily count, and notifications on this device.',
			wide: [664, 258],
			phone: [358, 298]
		},
		{
			id: 'reject',
			title: 'Say what to change when you reject something',
			text: 'Add a note when you reject an email or a payment. Your agent can read it and send you a corrected version.',
			alt: 'Rejecting an email with the note "The price is $800, not $900."',
			wide: [448, 286],
			phone: [358, 330]
		},
		{
			id: 'unlocked',
			title: 'Unlock less often',
			text: 'Your deliveries now stay unlocked in your browser for 12 hours, so refreshing the page does not ask for your passkey again. You can change the time in your account, or lock at once with the lock icon.',
			link: { href: '/portal/account', label: 'Open your account' },
			alt: 'The "Stay unlocked" setting, set to 12 hours.',
			wide: [664, 164],
			phone: [358, 188]
		}
	];

	onMount(markNewsSeen);
</script>

<svelte:head>
	<title>What's new — Agent Relay</title>
	<meta
		name="description"
		content="New in Agent Relay: agents can ask you questions, the inbox shows what needs you first, and you get a notification when an agent is waiting."
	/>
	<meta property="og:title" content="What's new — Agent Relay" />
	<meta name="twitter:title" content="What's new — Agent Relay" />
</svelte:head>

{#snippet picture(change: (typeof changes)[number], mode: 'light' | 'dark')}
	<picture class={mode === 'light' ? 'dark:hidden' : 'hidden dark:block'}>
		<source
			media="(max-width: 639px)"
			srcset={image(`${change.id}-phone-${mode}`)}
			width={change.phone[0]}
			height={change.phone[1]}
		/>
		<img
			src={image(`${change.id}-${mode}`)}
			alt={change.alt}
			width={change.wide[0]}
			height={change.wide[1]}
			loading="lazy"
			class="mx-auto h-auto max-w-full rounded-xl border border-slate-200 shadow-sm dark:border-slate-800"
		/>
	</picture>
{/snippet}

<main class="mx-auto min-h-screen w-full max-w-3xl px-5 py-10 sm:px-8 sm:py-14">
	<header class="flex items-center justify-between gap-3">
		<a href="/" class="inline-flex items-center gap-3 text-slate-900 dark:text-slate-100">
			<Logo class="h-10 w-10" />
			<span class="text-xl font-bold">Agent Relay</span>
		</a>
		<div class="flex items-center gap-3">
			<a
				href="/portal"
				class="whitespace-nowrap text-sm font-semibold text-blue-600 hover:underline dark:text-blue-300"
				>Open inbox</a
			>
			<ThemeToggle />
		</div>
	</header>

	<div class="mt-10">
		<p class="text-sm font-semibold text-blue-600 dark:text-blue-300">December 2026</p>
		<h1 class="mt-2 text-3xl font-semibold text-slate-950 sm:text-4xl dark:text-white">
			What's new
		</h1>
		<p class="mt-3 text-base text-slate-500 dark:text-slate-400">
			Five changes you will notice in your inbox.
		</p>
	</div>

	{#each changes as change (change.id)}
		<section id={change.id} class="mt-14">
			<h2 class="text-xl font-semibold text-slate-950 sm:text-2xl dark:text-white">
				{change.title}
			</h2>
			<p class="mt-2 text-base leading-7 text-slate-600 dark:text-slate-300">{change.text}</p>
			{#if change.more}
				<p class="mt-2 text-sm text-slate-500 dark:text-slate-400">{change.more}</p>
			{/if}
			<div class="mt-5">
				{@render picture(change, 'light')}
				{@render picture(change, 'dark')}
			</div>
			{#if change.link}
				<a
					href={change.link.href}
					class="mt-4 inline-block text-sm font-semibold text-blue-600 hover:underline dark:text-blue-300"
					>{change.link.label} →</a
				>
			{/if}
		</section>
	{/each}

	<section class="mt-14 rounded-2xl bg-slate-100 p-6 dark:bg-slate-900">
		<h2 class="text-base font-semibold text-slate-950 dark:text-white">Also new</h2>
		<ul class="mt-3 list-disc space-y-2 pl-5 text-sm leading-6 text-slate-600 dark:text-slate-300">
			<li>Agents can take back a request you have not decided on yet.</li>
			<li>Approve several emails or payments in one step.</li>
			<li>See everything you approved, rejected and answered under History.</li>
			<li>Payments need your passkey, and you can ask for it on emails too.</li>
		</ul>
		<a
			href="https://github.com/mmmikael/arelay/blob/main/CHANGELOG.md"
			class="mt-4 inline-block text-sm font-semibold text-blue-600 hover:underline dark:text-blue-300"
			>See every change →</a
		>
	</section>

	<nav
		aria-label="Site"
		class="mt-12 flex flex-wrap gap-5 border-t border-slate-200 pt-6 text-sm dark:border-slate-800"
	>
		<a href="/" class="font-semibold text-blue-600 hover:underline dark:text-blue-300">Home</a>
		<a href="/getting-started" class="text-slate-600 hover:underline dark:text-slate-300">
			Getting started
		</a>
		<a href="/pricing" class="text-slate-600 hover:underline dark:text-slate-300">Pricing</a>
		<a href="/security" class="text-slate-600 hover:underline dark:text-slate-300">Security</a>
	</nav>
</main>
