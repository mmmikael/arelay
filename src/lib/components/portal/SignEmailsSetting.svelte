<script lang="ts">
	import { invalidate } from '$app/navigation';
	import { startAuthentication } from '@simplewebauthn/browser';
	import Fingerprint from '@lucide/svelte/icons/fingerprint';

	let { signEmails, payments }: { signEmails: boolean; payments: boolean } = $props();

	let saving = $state(false);
	let error = $state('');

	async function request(url: string, method: string, body: unknown = {}) {
		const res = await fetch(url, {
			method,
			headers: { 'content-type': 'application/json' },
			body: JSON.stringify(body)
		});
		const result = await res.json().catch(() => null);
		if (!res.ok) throw new Error(result?.error || 'Could not save this setting.');
		return result;
	}

	async function change(on: boolean) {
		saving = true;
		error = '';
		try {
			const assertion = on
				? undefined
				: await startAuthentication({
						optionsJSON: await request('/api/auth/passkeys/register/reauth', 'POST')
					}).catch(() => {
						throw new Error('Confirm with your passkey to turn this off.');
					});
			await request('/api/account/approvals', 'PUT', { sign_emails: on, assertion });
		} catch (err) {
			error = err instanceof Error ? err.message : 'Could not save this setting.';
		} finally {
			await invalidate('account:approvals');
			saving = false;
		}
	}
</script>

<section
	id="signing"
	class="mt-4 rounded-2xl border border-slate-200 bg-white p-4 shadow-sm dark:border-slate-800 dark:bg-slate-900 sm:p-5"
>
	<div class="flex items-start gap-3">
		<span
			class="inline-flex h-9 w-9 shrink-0 items-center justify-center rounded-full bg-slate-100 text-slate-600 dark:bg-slate-800 dark:text-slate-300"
		>
			<Fingerprint class="h-4 w-4" />
		</span>
		<div class="min-w-0 flex-1">
			<h2 class="text-sm font-semibold text-slate-900 dark:text-slate-100">Signed approvals</h2>
			<p class="mt-1 text-xs text-slate-500 dark:text-slate-400">
				Your passkey signs exactly what you approve, so nobody can send something else with a stolen
				sign-in.{payments ? ' Payments always ask for it.' : ''}
			</p>
			{#key `${signEmails}:${saving}`}
				<label class="mt-3 flex items-center gap-2 text-sm text-slate-700 dark:text-slate-200">
					<input
						type="checkbox"
						checked={signEmails}
						disabled={saving}
						onchange={(event) => change(event.currentTarget.checked)}
					/>
					Ask for my passkey before every email too
				</label>
			{/key}
			{#if error}
				<p class="mt-2 text-sm text-red-600 dark:text-red-400" role="alert">{error}</p>
			{/if}
		</div>
	</div>
</section>
