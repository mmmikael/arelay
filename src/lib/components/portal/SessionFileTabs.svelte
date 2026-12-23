<script lang="ts">
	import { formatBytes, type PreviewKind } from '$lib/artifacts';
	import { fileIcon } from '$lib/portal/file-icon';
	import ChevronDown from '@lucide/svelte/icons/chevron-down';
	import ChevronLeft from '@lucide/svelte/icons/chevron-left';
	import ChevronRight from '@lucide/svelte/icons/chevron-right';

	type SessionFile = { id: string; filename: string; kind: PreviewKind; sizeBytes: number };

	let {
		files,
		selectedId,
		panelId,
		onSelect
	}: {
		files: SessionFile[];
		selectedId: string | null;
		panelId: string;
		onSelect: (id: string) => void;
	} = $props();

	// Tabs stay readable up to this many; the list always helps beyond it.
	const MAX_TABS_WITHOUT_LIST = 4;

	let strip = $state<HTMLElement>();
	let stripWidth = $state(0);
	let tabsOverflow = $state(false);
	let listOpen = $state(false);

	const selectedIndex = $derived(files.findIndex((file) => file.id === selectedId));
	const showList = $derived(files.length > MAX_TABS_WITHOUT_LIST || tabsOverflow);

	$effect(() => {
		if (!strip || !files.length || !stripWidth) return;
		tabsOverflow = strip.scrollWidth > strip.clientWidth;
	});

	$effect(() => {
		if (!strip || !selectedId) return;
		strip.querySelector('[aria-selected="true"]')?.scrollIntoView({
			block: 'nearest',
			inline: 'nearest'
		});
	});

	function step(offset: number) {
		onSelect(files[(selectedIndex + offset + files.length) % files.length].id);
	}

	function handleTabKeydown(event: KeyboardEvent) {
		const target = {
			ArrowLeft: (selectedIndex - 1 + files.length) % files.length,
			ArrowRight: (selectedIndex + 1) % files.length,
			Home: 0,
			End: files.length - 1
		}[event.key];
		if (target === undefined) return;
		event.preventDefault();
		onSelect(files[target].id);
		strip?.querySelectorAll<HTMLElement>('[role="tab"]')[target]?.focus();
	}

	function selectFromList(id: string) {
		listOpen = false;
		onSelect(id);
	}
</script>

<svelte:window
	onkeydowncapture={(event) => {
		if (event.key !== 'Escape' || !listOpen) return;
		event.stopPropagation();
		listOpen = false;
	}}
/>

<div
	class="relative shrink-0 border-b border-slate-200 bg-white dark:border-slate-800 dark:bg-slate-950"
>
	<div class="hidden items-stretch pl-2 pr-3 sm:flex">
		<div
			bind:this={strip}
			bind:clientWidth={stripWidth}
			role="tablist"
			tabindex="-1"
			aria-label="Files"
			class="flex min-w-0 flex-1 overflow-x-auto [scrollbar-width:none]"
			onkeydown={handleTabKeydown}
		>
			{#each files as file (file.id)}
				{@const icon = fileIcon(file.kind)}
				{@const selected = file.id === selectedId}
				<button
					type="button"
					role="tab"
					aria-selected={selected}
					aria-controls={panelId}
					tabindex={selected ? 0 : -1}
					title={file.filename}
					class="flex max-w-56 shrink-0 items-center gap-2 border-b-2 px-3 py-2.5 text-sm transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-blue-500 {selected
						? 'border-blue-600 font-medium text-slate-900 dark:border-blue-400 dark:text-slate-100'
						: 'border-transparent text-slate-600 hover:bg-slate-50 dark:text-slate-400 dark:hover:bg-slate-900'}"
					onclick={() => onSelect(file.id)}
				>
					<icon.icon class="h-4 w-4 shrink-0 {icon.color}" aria-hidden="true" />
					<span class="truncate">{file.filename}</span>
				</button>
			{/each}
		</div>
		{#if showList}
			<button
				type="button"
				aria-expanded={listOpen}
				class="flex shrink-0 items-center gap-1 pl-3 text-sm text-slate-600 hover:text-slate-900 dark:text-slate-400 dark:hover:text-slate-100"
				onclick={() => (listOpen = !listOpen)}
			>
				All {files.length}
				<ChevronDown class="h-4 w-4" aria-hidden="true" />
			</button>
		{/if}
	</div>

	<div class="flex items-center text-slate-700 dark:text-slate-300 sm:hidden">
		<button
			type="button"
			aria-label="Previous file"
			class="flex h-11 w-11 shrink-0 items-center justify-center"
			onclick={() => step(-1)}
		>
			<ChevronLeft class="h-5 w-5" aria-hidden="true" />
		</button>
		<button
			type="button"
			aria-expanded={listOpen}
			class="flex h-11 min-w-0 flex-1 items-center justify-center gap-1.5 text-sm"
			onclick={() => (listOpen = !listOpen)}
		>
			<span class="truncate font-medium">{files[selectedIndex]?.filename ?? 'Files'}</span>
			<span class="shrink-0 text-slate-500 dark:text-slate-400">
				{selectedIndex + 1} of {files.length}
			</span>
			<ChevronDown class="h-4 w-4 shrink-0" aria-hidden="true" />
		</button>
		<button
			type="button"
			aria-label="Next file"
			class="flex h-11 w-11 shrink-0 items-center justify-center"
			onclick={() => step(1)}
		>
			<ChevronRight class="h-5 w-5" aria-hidden="true" />
		</button>
	</div>

	{#if listOpen}
		<!-- Covers the preview frame too, which would otherwise swallow the click. -->
		<button
			type="button"
			tabindex="-1"
			aria-label="Close file list"
			class="fixed inset-0 z-20 cursor-default"
			onclick={() => (listOpen = false)}
		></button>
		<ul
			aria-label="All files"
			class="absolute inset-x-0 top-full z-30 max-h-[60dvh] overflow-y-auto border-b border-slate-200 bg-white p-1.5 shadow-lg dark:border-slate-700 dark:bg-slate-900 sm:left-auto sm:right-3 sm:mt-1 sm:w-96 sm:max-w-[calc(100%-1.5rem)] sm:rounded-lg sm:border"
		>
			{#each files as file (file.id)}
				{@const icon = fileIcon(file.kind)}
				{@const selected = file.id === selectedId}
				<li>
					<button
						type="button"
						aria-current={selected}
						class="flex w-full items-start gap-2.5 rounded-md px-2.5 py-2 text-left text-sm text-slate-800 dark:text-slate-200 {selected
							? 'bg-blue-50 dark:bg-blue-950/60'
							: 'hover:bg-slate-100 dark:hover:bg-slate-800'}"
						onclick={() => selectFromList(file.id)}
					>
						<icon.icon class="mt-0.5 h-4 w-4 shrink-0 {icon.color}" aria-hidden="true" />
						<span class="min-w-0 flex-1 break-words">{file.filename}</span>
						<span class="shrink-0 text-xs leading-5 text-slate-500 dark:text-slate-400">
							{formatBytes(file.sizeBytes)}
						</span>
					</button>
				</li>
			{/each}
		</ul>
	{/if}
</div>
