<script lang="ts">
	import { fetchAndDecryptArtifactBytes, type ArtifactBytesSource } from '$lib/artifact-bytes';
	import { formatBytes, type PreviewKind } from '$lib/artifacts';
	import HtmlArtifactPreview from '$lib/components/portal/HtmlArtifactPreview.svelte';
	import Button from '$lib/components/ui/button/button.svelte';
	import { delimitedTableHtml } from '$lib/delimited-table';
	import { fileIcon } from '$lib/portal/file-icon';
	import { MAX_AUTO_OPEN_BYTES } from '$lib/portal/session-files';
	import { buildPreviewDoc, toPreviewHtmlDocument } from '$lib/preview-doc';
	import { PREVIEW_REFERRER_POLICY, STRICT_PREVIEW_SANDBOX } from '$lib/preview-sandbox';
	import { sanitizePreviewHtml } from '$lib/preview-sanitize';
	import { onMount } from 'svelte';

	// Rendered once per file; the parent keys it by artifact id.
	let {
		artifact,
		filename,
		contentType,
		kind,
		privateKey,
		darkMode,
		hideNotice,
		onDownload,
		onHtmlLoaded
	}: {
		artifact: ArtifactBytesSource & { size_bytes: number };
		filename: string;
		contentType: string;
		kind: PreviewKind;
		privateKey: CryptoKey;
		darkMode: boolean;
		hideNotice: boolean;
		onDownload: () => void;
		onHtmlLoaded: (html: string) => void;
	} = $props();

	let status = $state<'idle' | 'loading' | 'ready' | 'error'>('idle');
	let errorMessage = $state('');
	let source = $state.raw('');
	let objectUrl = $state('');
	let destroyed = false;

	// Phone browsers often have no PDF viewer for a frame.
	const canShow = $derived(kind !== 'none' && (kind !== 'pdf' || navigator.pdfViewerEnabled));
	const icon = $derived(fileIcon(kind));
	const previewDoc = $derived(
		kind === 'html' ? toPreviewHtmlDocument(source, darkMode) : buildPreviewDoc(source, darkMode)
	);

	function escapeHtml(value: string): string {
		return value
			.replaceAll('&', '&amp;')
			.replaceAll('<', '&lt;')
			.replaceAll('>', '&gt;')
			.replaceAll('"', '&quot;');
	}

	async function toSource(text: string): Promise<string> {
		if (kind === 'html') return text;
		if (kind === 'markdown') {
			// Loaded on demand to keep it out of the session page bundle.
			const { marked } = await import('marked');
			return sanitizePreviewHtml(await marked.parse(text, { gfm: true, breaks: true }));
		}
		const table = /\.(csv|tsv)$/i.test(filename) ? delimitedTableHtml(text) : null;
		return table ?? `<pre>${escapeHtml(text)}</pre>`;
	}

	async function load() {
		status = 'loading';
		try {
			const bytes = await fetchAndDecryptArtifactBytes(artifact, privateKey);
			if (kind === 'image' || kind === 'pdf') {
				if (destroyed) return;
				objectUrl = URL.createObjectURL(
					new Blob([bytes as Uint8Array<ArrayBuffer>], {
						// The PDF frame has no sandbox, because browsers refuse to show PDFs in one.
						// Forcing the type keeps a mislabelled HTML file from running there.
						type: kind === 'pdf' ? 'application/pdf' : contentType
					})
				);
			} else {
				source = await toSource(new TextDecoder().decode(bytes));
				if (destroyed) return;
				if (kind === 'html') onHtmlLoaded(source);
			}
			status = 'ready';
		} catch (err) {
			console.error('[preview] could not open file:', err);
			errorMessage = err instanceof Error ? err.message : 'Could not decrypt this file';
			status = 'error';
		}
	}

	onMount(() => {
		if (canShow && artifact.size_bytes <= MAX_AUTO_OPEN_BYTES) void load();
		return () => {
			destroyed = true;
			if (objectUrl) URL.revokeObjectURL(objectUrl);
		};
	});
</script>

{#if status === 'ready'}
	{#if kind === 'image'}
		<div class="flex h-full w-full items-center justify-center p-4">
			<img src={objectUrl} alt={filename} class="max-h-full max-w-full object-contain" />
		</div>
	{:else if kind === 'pdf'}
		<iframe
			src={objectUrl}
			title={filename}
			referrerpolicy={PREVIEW_REFERRER_POLICY}
			class="h-full w-full border-0"
		></iframe>
	{:else if kind === 'html'}
		<HtmlArtifactPreview
			sourceHtml={source}
			{previewDoc}
			title={filename}
			class="h-full"
			{hideNotice}
		/>
	{:else}
		<iframe
			srcdoc={previewDoc}
			title={filename}
			sandbox={STRICT_PREVIEW_SANDBOX}
			referrerpolicy={PREVIEW_REFERRER_POLICY}
			class="h-full w-full border-0"
		></iframe>
	{/if}
{:else if status === 'loading'}
	<div
		role="status"
		class="show-late flex h-full items-center justify-center text-sm text-slate-500 dark:text-slate-400"
	>
		Opening {filename}…
	</div>
{:else}
	<div class="flex h-full flex-col items-center justify-center gap-3 p-6 text-center">
		<icon.icon class="h-8 w-8 {icon.color}" aria-hidden="true" />
		<p class="max-w-full break-words font-medium text-slate-900 dark:text-slate-100">{filename}</p>
		{#if status === 'error'}
			<p role="alert" class="text-sm text-red-600 dark:text-red-400">{errorMessage}</p>
			<Button variant="outline" size="sm" onclick={load}>Try again</Button>
		{:else}
			<p class="text-sm text-slate-500 dark:text-slate-400">
				{canShow ? 'Large files don’t open on their own.' : 'This file can’t be shown here.'}
			</p>
			<div class="flex flex-wrap justify-center gap-2">
				{#if canShow}
					<Button size="sm" onclick={load}>Open, {formatBytes(artifact.size_bytes)}</Button>
				{/if}
				<Button variant="outline" size="sm" onclick={onDownload}>
					Download{!canShow ? `, ${formatBytes(artifact.size_bytes)}` : ''}
				</Button>
			</div>
		{/if}
	</div>
{/if}
