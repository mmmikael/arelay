<script lang="ts">
	import { invalidate } from '$app/navigation';
	import Button from '$lib/components/ui/button/button.svelte';
	import { e2eeConfig, e2eePrivateKey } from '$lib/e2ee-store';
	import type { JsonObject } from '$lib/server/db';
	import {
		decryptReply,
		decryptSuggestedAnswers,
		encryptReply,
		MAX_REPLY_CHARS,
		questionStatus,
		type Reply
	} from '$lib/session-reply';
	import CircleCheck from '@lucide/svelte/icons/circle-check';
	import LockKeyhole from '@lucide/svelte/icons/lock-keyhole';

	/** Answers a question, or replies to a delivery whose agent waits for a reply. */
	let {
		sessionId,
		question,
		context,
		encryptedQuestion,
		encryptedReplyKey,
		expiresAt,
		withdrawnAt,
		reply,
		onUnlock
	}: {
		sessionId: string;
		/** Null for a delivery. */
		question: string | null;
		context: string | null;
		encryptedQuestion: JsonObject | null;
		encryptedReplyKey: JsonObject;
		expiresAt: string | Date | null;
		withdrawnAt: string | Date | null;
		reply: { encrypted_copy: JsonObject; created_at: string | Date } | null;
		onUnlock?: () => Promise<boolean>;
	} = $props();

	let answers = $state.raw<string[]>([]);
	let sent = $state.raw<Reply | null>(null);
	let text = $state('');
	let busy = $state(false);
	let error = $state('');

	const status = $derived(
		questionStatus({
			replied: Boolean(reply),
			expires_at: expiresAt,
			withdrawn_at: withdrawnAt
		})
	);
	const isQuestion = $derived(encryptedQuestion !== null);

	$effect(() => {
		const privateKey = $e2eePrivateKey;
		const copy = reply?.encrypted_copy;
		if (!privateKey) {
			answers = [];
			sent = null;
			return;
		}
		let cancelled = false;
		const failed = () => {
			if (!cancelled) error = 'Could not decrypt part of this question.';
		};
		if (encryptedQuestion) {
			decryptSuggestedAnswers(encryptedQuestion, privateKey).then((options) => {
				if (!cancelled) answers = options;
			}, failed);
		}
		if (copy) {
			decryptReply(copy, privateKey).then((value) => {
				if (!cancelled) sent = value;
			}, failed);
		}
		return () => {
			cancelled = true;
		};
	});

	async function send(choice?: string) {
		const privateKey = $e2eePrivateKey;
		const publicKeyJwk = $e2eeConfig.publicKeyJwk;
		if (busy || !privateKey || !publicKeyJwk) return;
		const value: Reply = { choice, text: text.trim() || undefined };
		if (!value.choice && !value.text) return;
		busy = true;
		error = '';
		try {
			const res = await fetch(`/api/sessions/${sessionId}/reply`, {
				method: 'POST',
				headers: { 'Content-Type': 'application/json' },
				body: JSON.stringify(
					await encryptReply({ reply: value, encryptedReplyKey, privateKey, publicKeyJwk })
				)
			});
			const result = await res.json();
			if (!res.ok) throw new Error(result.error || 'Could not send your reply');
			await Promise.all([invalidate('inbox:session'), invalidate('inbox:sessions')]);
		} catch (err) {
			error = err instanceof Error ? err.message : 'Could not send your reply';
		} finally {
			busy = false;
		}
	}
</script>

<section
	aria-label={isQuestion ? 'Question from your agent' : 'Reply to your agent'}
	class="space-y-3 bg-white px-4 py-4 dark:bg-slate-950 sm:px-6"
>
	{#if !$e2eePrivateKey}
		<div class="show-late flex items-center gap-3 text-sm text-slate-600 dark:text-slate-300">
			<LockKeyhole class="h-5 w-5 shrink-0 text-slate-400" aria-hidden="true" />
			This {isQuestion ? 'question' : 'delivery'} is locked.
			{#if onUnlock}<Button size="sm" onclick={() => onUnlock()}>Unlock to reply</Button>{/if}
		</div>
	{:else}
		{#if isQuestion}
			<h2
				class="text-lg font-semibold leading-snug text-slate-900 [overflow-wrap:anywhere] dark:text-slate-100 sm:text-xl"
			>
				{question ?? 'Opening…'}
			</h2>
			{#if context}
				<p
					class="whitespace-pre-wrap text-sm text-slate-700 [overflow-wrap:anywhere] dark:text-slate-300"
				>
					{context}
				</p>
			{/if}
		{/if}

		{#if status === 'answered'}
			<div
				class="flex items-start gap-2 rounded-lg bg-emerald-50 p-3 text-sm text-emerald-900 dark:bg-emerald-950/40 dark:text-emerald-200"
			>
				<CircleCheck class="mt-0.5 h-4 w-4 shrink-0" aria-hidden="true" />
				<div class="min-w-0 [overflow-wrap:anywhere]">
					<p class="text-xs">You replied {new Date(reply!.created_at).toLocaleString()}</p>
					{#if sent?.choice}<p class="mt-1 font-semibold">{sent.choice}</p>{/if}
					{#if sent?.text}<p class="mt-1 whitespace-pre-wrap">{sent.text}</p>{/if}
				</div>
			</div>
		{:else if status === 'expired'}
			<p
				class="rounded-lg bg-slate-100 p-3 text-sm text-slate-700 dark:bg-slate-900 dark:text-slate-300"
			>
				This question expired {new Date(expiresAt!).toLocaleString()}. The agent went on without an
				answer.
			</p>
		{:else if status === 'pending'}
			{#if answers.length}
				<div class="flex flex-wrap gap-2" role="group" aria-label="Suggested answers">
					{#each answers as answer (answer)}
						<Button
							variant="outline"
							class="h-auto min-h-10 max-w-full whitespace-normal py-2 text-left"
							disabled={busy}
							onclick={() => send(answer)}
						>
							{answer}
						</Button>
					{/each}
				</div>
			{/if}
			<form
				class="flex items-end gap-2"
				onsubmit={(event) => {
					event.preventDefault();
					void send();
				}}
			>
				<textarea
					bind:value={text}
					disabled={busy}
					maxlength={MAX_REPLY_CHARS}
					rows="2"
					aria-label={isQuestion ? 'Your answer' : 'Your reply'}
					placeholder={answers.length
						? 'Add a note to an answer, or write your own'
						: isQuestion
							? 'Your answer'
							: 'Reply to your agent'}
					class="min-w-0 flex-1 resize-y rounded-lg border border-slate-300 bg-white p-2.5 text-base text-slate-900 dark:border-slate-700 dark:bg-slate-900 dark:text-slate-100 sm:text-sm"
				></textarea>
				<Button type="submit" disabled={busy || !text.trim()}>{busy ? 'Sending…' : 'Send'}</Button>
			</form>
			<p class="text-xs text-slate-500 dark:text-slate-400">
				You can reply once. Only the agent that asked can read it.{expiresAt
					? ` Expires ${new Date(expiresAt).toLocaleString()}.`
					: ''}
			</p>
		{/if}
		{#if error}<p role="alert" class="text-sm text-red-600 dark:text-red-400">{error}</p>{/if}
	{/if}
</section>
