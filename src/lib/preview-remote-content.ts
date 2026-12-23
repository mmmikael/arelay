/**
 * Remote images tell the sender when a delivery is opened, and from which IP address.
 * Previews block them with a CSP inside the preview document, so the block does not
 * depend on recognising every way HTML or CSS can reference an image.
 */
const BLOCK_REMOTE_CSP =
	'<meta http-equiv="Content-Security-Policy" content="img-src data: blob:; media-src data: blob:; frame-src \'none\'; object-src \'none\'">';

const LEADING_DOCTYPE = /^\s*<!doctype[^>]*>/i;

/** Add the block to a finished preview document, before any of its content. */
export function blockRemoteContent(previewDoc: string): string {
	const doctype = previewDoc.match(LEADING_DOCTYPE)?.[0] ?? '';
	return doctype + BLOCK_REMOTE_CSP + previewDoc.slice(doctype.length);
}

const REMOTE_REFERENCE =
	/\b(?:src|poster|background)\s*=\s*["']?\s*(?:https?:)?\/\/[^\s"'>]+|\bsrcset\s*=\s*["']?(?:[^"'>]*[\s,])?(?:https?:)?\/\/[^\s"'>]+|url\(\s*["']?(?:https?:)?\/\/[^\s"')]+/gi;

/**
 * Remote images and media in the HTML, as one comparable string; empty when there are none.
 * Only decides whether to offer "Load images": anything missed here is still blocked.
 */
export function remoteContentReferences(html: string): string {
	return (html.match(REMOTE_REFERENCE) ?? []).join('\n');
}
