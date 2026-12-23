import { expect, it, vi } from 'vitest';
import { flushAllDraftEdits, queueDraftSave, registerDraftEditor } from './email-draft-save-queue';

it('saves pending edits of every draft, and does not hang or fail on a bad save', async () => {
	const flushOpen = vi.fn(async () => true);
	const finished = vi.fn();
	const unregister = [
		registerDraftEditor('open', flushOpen),
		registerDraftEditor('failing', async () => false)
	];
	void queueDraftSave('leaving', async () => {
		await Promise.resolve();
		finished();
		return true;
	});
	await flushAllDraftEdits();
	expect(flushOpen).toHaveBeenCalledTimes(1);
	expect(finished).toHaveBeenCalledTimes(1);

	unregister.push(registerDraftEditor('stuck', () => new Promise(() => {})));
	await flushAllDraftEdits(10);
	unregister.forEach((stop) => stop());
});
