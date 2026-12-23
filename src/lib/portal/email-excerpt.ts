import { decryptString, type EncryptedEnvelope } from '$lib/e2ee';
import { parseEmailDraftBundleJson } from '$lib/email-draft-bundle';
import { parseRecipientInput } from '$lib/email-draft-review-actions';
import { looksLikePlainTextBody } from '$lib/preview-doc';

/** The encrypted parts of an email that its card in the session list needs. */
export type EmailCardSource = {
	/** The reviewed or sent version, when there is one. It replaces the agent's fields. */
	encrypted_bundle: EncryptedEnvelope | null;
	encrypted_to: EncryptedEnvelope | null;
	encrypted_cc: EncryptedEnvelope | null;
	encrypted_bcc: EncryptedEnvelope | null;
	encrypted_html: EncryptedEnvelope | null;
};

export type EmailCard = { recipient: string; text: string | null };

/** The main recipient, and how many others get a copy. */
export function recipientLabel(to: string, copies: number): string {
	return copies > 0 ? `${to} +${copies}` : to;
}

/** The message as one line of text, without an opening greeting such as "Hi Anna,". */
export function messageText(text: string): string | null {
	const lines = text
		.replace(/\u00ad|\u034f|[\u200b-\u200f]|\u2060|\ufeff/g, '')
		.split('\n')
		.map((line) => line.replace(/\s+/g, ' ').trim())
		.filter(Boolean);
	if (lines.length > 1 && lines[0].length <= 40 && /[,!]$/.test(lines[0])) lines.shift();
	return lines.join(' ') || null;
}

/** Visible text of an email body. Parsing this way runs and loads nothing. */
function bodyText(html: string): string {
	if (looksLikePlainTextBody(html)) return html;
	const { body } = new DOMParser().parseFromString(html, 'text/html');
	for (const element of body.querySelectorAll('style, script, title')) element.remove();
	// Line breaks in the source are only spaces; blocks are what separates lines.
	const walker = document.createTreeWalker(body, NodeFilter.SHOW_TEXT);
	while (walker.nextNode()) {
		walker.currentNode.nodeValue = walker.currentNode.nodeValue!.replace(/\s+/g, ' ');
	}
	for (const element of body.querySelectorAll('br, p, div, td, li, h1, h2, h3, h4, h5, h6')) {
		element.after('\n');
	}
	return body.textContent ?? '';
}

export async function decryptEmailCard(
	source: EmailCardSource,
	privateKey: CryptoKey
): Promise<EmailCard | null> {
	const decrypt = (value: EncryptedEnvelope | null) =>
		value ? decryptString(value, privateKey) : Promise.resolve('');

	if (source.encrypted_bundle) {
		const email = parseEmailDraftBundleJson(await decrypt(source.encrypted_bundle));
		if (!email) return null;
		return {
			recipient: recipientLabel(email.to, email.cc.length + email.bcc.length),
			text: messageText(bodyText(email.html))
		};
	}
	if (!source.encrypted_to) return null;
	const [to, cc, bcc, html] = await Promise.all([
		decrypt(source.encrypted_to),
		decrypt(source.encrypted_cc),
		decrypt(source.encrypted_bcc),
		decrypt(source.encrypted_html)
	]);
	return {
		recipient: recipientLabel(to, parseRecipientInput(cc).length + parseRecipientInput(bcc).length),
		text: messageText(bodyText(html))
	};
}
