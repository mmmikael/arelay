import { encryptedJsonBytes } from '$lib/server/storage-quota';
import type { EmailDraftRecord } from './types';

/** Emails with large embedded images are not worth downloading for one line of text. */
export const MAX_CARD_BODY_BYTES = 2 * 1024 * 1024;

/**
 * The encrypted parts of an email that its card in the session list needs: the reviewed
 * or sent version when there is one, else the agent's recipients and body.
 */
export function emailCardSource(draft: EmailDraftRecord) {
	const small = <T>(value: T | null): T | null =>
		value && encryptedJsonBytes(value) <= MAX_CARD_BODY_BYTES ? value : null;
	const bundle =
		(draft.status === 'sent' || draft.status === 'approved' ? draft.encrypted_sent : null) ??
		draft.encrypted_review;
	if (bundle) {
		// Without the bundle, the agent's recipient could be out of date: send nothing.
		return {
			encrypted_bundle: small(bundle),
			encrypted_to: null,
			encrypted_cc: null,
			encrypted_bcc: null,
			encrypted_html: null
		};
	}
	return {
		encrypted_bundle: null,
		encrypted_to: draft.encrypted_to,
		encrypted_cc: draft.encrypted_cc,
		encrypted_bcc: draft.encrypted_bcc,
		encrypted_html: small(draft.encrypted_html)
	};
}
