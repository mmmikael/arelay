const LEADING_DOCTYPE = /^\s*<!doctype[^>]*>/i;

/**
 * Put an edited body back into the email it came from. The head (styles, preheader
 * settings) and the body's own attributes are kept; a fragment is just its body.
 */
export function replaceEmailBody(source: string, bodyHtml: string): string {
	if (!/<(?:!doctype|html|head|body)\b/i.test(source)) return bodyHtml;
	const page = new DOMParser().parseFromString(source, 'text/html');
	page.body.innerHTML = bodyHtml;
	const doctype = source.match(LEADING_DOCTYPE)?.[0].trim() ?? '<!DOCTYPE html>';
	return `${doctype}\n${page.documentElement.outerHTML}`;
}

/**
 * Make a loaded preview frame editable in place. Its sandbox still blocks scripts.
 * `onChange` gets the full email HTML, or `source` itself when the body is back to
 * how it started. Returns a function that reports pending changes and stops editing.
 */
export function editEmailFrame(
	frame: HTMLIFrameElement,
	source: string,
	onChange: (html: string) => void
): () => void {
	const page = frame.contentDocument;
	if (!page?.body) return () => {};
	const original = page.body.innerHTML;
	let last = original;

	function report() {
		const body = page!.body?.innerHTML ?? last;
		if (body === last) return;
		last = body;
		onChange(body === original ? source : replaceEmailBody(source, body));
	}

	page.designMode = 'on';
	const observer = new MutationObserver(report);
	observer.observe(page.body, {
		attributes: true,
		characterData: true,
		childList: true,
		subtree: true
	});
	return () => {
		observer.disconnect();
		report();
		page.designMode = 'off';
	};
}
