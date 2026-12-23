<script lang="ts">
	import HtmlPreviewSecurityNotice from '$lib/components/portal/HtmlPreviewSecurityNotice.svelte';
	import { blockRemoteContent, remoteContentReferences } from '$lib/preview-remote-content';
	import { artifactHtmlHasBlockedInteractivity } from '$lib/preview-sanitize';
	import {
		HTML_ARTIFACT_PREVIEW_SANDBOX,
		HTML_PREVIEW_REFERRER_POLICY
	} from '$lib/preview-sandbox';
	import { cn } from '$lib/utils';

	type Props = {
		sourceHtml: string;
		previewDoc: string;
		title: string;
		class?: string;
		restrictedContentOverride?: boolean;
		/** Hide the security notice (e.g. fullscreen preview). */
		hideNotice?: boolean;
		onFrameLoad?: (frame: HTMLIFrameElement) => void;
	};

	let {
		sourceHtml,
		previewDoc,
		title,
		class: className,
		restrictedContentOverride,
		hideNotice = false,
		onFrameLoad
	}: Props = $props();

	const hasRestrictedContent = $derived(
		restrictedContentOverride ?? artifactHtmlHasBlockedInteractivity(sourceHtml)
	);

	const remoteReferences = $derived(remoteContentReferences(sourceHtml));
	// Tied to the exact references, so consent never carries over to another delivery.
	let allowedReferences = $state('');
	const remoteContentAllowed = $derived(
		remoteReferences !== '' && allowedReferences === remoteReferences
	);
	const frameDoc = $derived(remoteContentAllowed ? previewDoc : blockRemoteContent(previewDoc));

	$effect(() => {
		if (hasRestrictedContent) {
			console.debug('[preview] HTML contains active content blocked by sandboxed preview');
		}
	});
</script>

<div class={cn('flex min-h-0 flex-col', className)}>
	{#if !hideNotice}
		<HtmlPreviewSecurityNotice {hasRestrictedContent} />
	{/if}
	{#if remoteReferences && !remoteContentAllowed}
		<div
			role="status"
			class="flex shrink-0 flex-wrap items-center justify-between gap-x-4 gap-y-1 border-b border-slate-200 bg-slate-50 px-4 py-2 text-[13px] text-slate-600 dark:border-slate-800 dark:bg-slate-900 dark:text-slate-300"
		>
			<span>Remote images are blocked. Loading them can tell the sender you opened this.</span>
			<button
				type="button"
				class="font-medium text-blue-600 hover:underline dark:text-blue-300"
				onclick={() => (allowedReferences = remoteReferences)}
			>
				Load images
			</button>
		</div>
	{/if}
	<iframe
		onload={(event) => onFrameLoad?.(event.currentTarget as HTMLIFrameElement)}
		srcdoc={frameDoc}
		{title}
		sandbox={HTML_ARTIFACT_PREVIEW_SANDBOX}
		referrerpolicy={HTML_PREVIEW_REFERRER_POLICY}
		class="min-h-0 w-full flex-1 border-0 bg-white dark:bg-slate-950"
	></iframe>
</div>
