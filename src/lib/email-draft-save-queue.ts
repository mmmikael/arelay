// The sidebar can request approval while the editor is still debouncing an
// edit, or just after navigating away. Drain both before reading the draft.
type FlushEditor = () => Promise<boolean> | undefined;
const editors = new Map<string, FlushEditor>();
const writes = new Map<string, Promise<boolean>>();

export function registerDraftEditor(id: string, flush: FlushEditor) {
	editors.set(id, flush);
	return () => {
		if (editors.get(id) === flush) editors.delete(id);
	};
}

export function queueDraftSave(id: string, save: () => Promise<boolean>) {
	const previous = writes.get(id);
	const pending = (previous ? previous.then(save, save) : save()).finally(() => {
		if (writes.get(id) === pending) writes.delete(id);
	});
	writes.set(id, pending);
	return pending;
}

/** Save whatever is still pending in this tab, without waiting forever for a bad network. */
export async function flushAllDraftEdits(timeoutMs = 3000) {
	const ids = new Set([...editors.keys(), ...writes.keys()]);
	await Promise.race([
		Promise.allSettled([...ids].map((id) => flushDraftEdits(id))),
		new Promise((resolve) => setTimeout(resolve, timeoutMs))
	]);
}

export async function flushDraftEdits(id: string) {
	const flush = editors.get(id);
	const saved = await (flush?.() ?? writes.get(id));
	if (saved === false) throw new Error('Could not save edits. Open the draft and try again.');
}
