<script lang="ts">
	import { formatBytes } from '$lib/artifacts';
	import type { SessionActivityLine } from '$lib/session-activity';

	let {
		title,
		summary,
		updatedAt,
		file,
		activity
	}: {
		title: string;
		summary: string | null;
		updatedAt: string | Date;
		file: { filename: string; contentType: string; sizeBytes: number } | null;
		activity: SessionActivityLine[];
	} = $props();
</script>

{#snippet label(text: string)}
	<h3 class="text-xs font-medium text-slate-500 dark:text-slate-400">{text}</h3>
{/snippet}

<aside
	aria-label="Session info"
	class="absolute inset-0 z-10 space-y-5 overflow-y-auto border-slate-200 bg-white p-5 text-sm text-slate-800 dark:border-slate-800 dark:bg-slate-900 dark:text-slate-200 sm:left-auto sm:w-80 sm:border-l lg:static lg:shrink-0"
>
	<h2 class="break-words text-base font-semibold text-slate-900 dark:text-slate-100">{title}</h2>
	{#if summary}
		<section class="space-y-1">
			{@render label('Summary')}
			<p class="whitespace-pre-wrap break-words">{summary}</p>
		</section>
	{/if}
	<section class="space-y-1">
		{@render label('Updated')}
		<p>{new Date(updatedAt).toLocaleString()}</p>
	</section>
	{#if file}
		<section class="space-y-1">
			{@render label('This file')}
			<p class="break-words">{file.filename}</p>
			<p class="break-words text-slate-500 dark:text-slate-400">
				{formatBytes(file.sizeBytes)} · {file.contentType}
			</p>
		</section>
	{/if}
	<section class="space-y-1">
		{@render label('Activity')}
		<ul class="space-y-1.5">
			{#each activity as line (line.key)}
				<li class="break-words">
					{line.label}
					<span class="text-slate-500 dark:text-slate-400">· {line.detail}</span>
				</li>
			{/each}
		</ul>
	</section>
</aside>
