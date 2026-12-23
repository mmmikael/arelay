import type { PreviewKind } from '$lib/artifacts';

/** Files above this size are neither fetched ahead nor opened without a click. */
export const MAX_AUTO_OPEN_BYTES = 8 * 1024 * 1024;

/** How many documents stay rendered, so going back to one keeps its scroll position. */
const MAX_OPEN_DOCUMENTS = 6;

/** The file to show first: the one in the URL, else the first that can be displayed. */
export function initialFileId(
	files: { id: string; kind: PreviewKind }[],
	requestedId: string | null
): string | null {
	const requested = files.find((file) => file.id === requestedId);
	const displayable = files.find((file) => file.kind !== 'none');
	return (requested ?? displayable ?? files[0])?.id ?? null;
}

/** Add a document to the rendered ones, dropping the one opened longest ago when full. */
export function openDocument(openIds: string[], id: string): string[] {
	if (openIds.includes(id)) return openIds;
	return [...openIds, id].slice(-MAX_OPEN_DOCUMENTS);
}
