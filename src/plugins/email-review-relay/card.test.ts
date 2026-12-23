import { describe, expect, it, vi } from 'vitest';

vi.mock('$lib/server/storage-quota', () => ({
	encryptedJsonBytes: (value: unknown) => JSON.stringify(value).length
}));

import { emailCardSource, MAX_CARD_BODY_BYTES } from './card';
import type { EmailDraftRecord } from './types';

const draft = (fields: Partial<EmailDraftRecord>) =>
	({
		status: 'pending',
		encrypted_to: { c: 'to' },
		encrypted_cc: null,
		encrypted_bcc: null,
		encrypted_html: { c: 'html' },
		encrypted_review: null,
		encrypted_sent: null,
		...fields
	}) as unknown as EmailDraftRecord;
const big = { c: 'x'.repeat(MAX_CARD_BODY_BYTES) };

describe('emailCardSource', () => {
	it('uses the agent fields until the email is edited', () => {
		expect(emailCardSource(draft({}))).toMatchObject({
			encrypted_bundle: null,
			encrypted_to: { c: 'to' },
			encrypted_html: { c: 'html' }
		});
		expect(emailCardSource(draft({ encrypted_review: { c: 'review' } }))).toMatchObject({
			encrypted_bundle: { c: 'review' },
			encrypted_to: null
		});
	});

	it('uses the sent copy once sent', () => {
		const sent = draft({ status: 'sent', encrypted_sent: { c: 'sent' } });
		expect(emailCardSource(sent).encrypted_bundle).toEqual({ c: 'sent' });
	});

	it('leaves out large bodies, and never falls back to an outdated recipient', () => {
		expect(emailCardSource(draft({ encrypted_html: big }))).toMatchObject({
			encrypted_to: { c: 'to' },
			encrypted_html: null
		});
		expect(emailCardSource(draft({ encrypted_review: big }))).toMatchObject({
			encrypted_bundle: null,
			encrypted_to: null
		});
	});
});
