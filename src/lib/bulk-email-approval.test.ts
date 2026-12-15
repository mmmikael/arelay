import { afterEach, describe, expect, it, vi } from 'vitest';
import { decryptString, encryptString } from './e2ee';
import {
	approvableDraftIds,
	prepareEmail,
	processDrafts,
	sendPreparedEmail
} from './bulk-email-approval';
import { flushDraftEdits, queueDraftSave, registerDraftEditor } from './email-draft-save-queue';

afterEach(() => vi.unstubAllGlobals());

describe('bulk email approval', () => {
	it('selects only pending and failed drafts in a mixed inbox', () => {
		const selected = new Set(['files', 'a', 'b', 'c', 'd', 'e']);
		expect(
			approvableDraftIds(selected, {
				a: { status: 'pending' },
				b: { status: 'sent' },
				c: { status: 'failed' },
				d: { status: 'approved' },
				e: { status: 'rejected' },
				other: { status: 'pending' }
			})
		).toEqual(['a', 'c']);
	});

	it('prepares saved edits locally and sends only on approval with the reviewed version', async () => {
		const keys = await crypto.subtle.generateKey({ name: 'ECDH', namedCurve: 'P-256' }, true, [
			'deriveKey'
		]);
		const jwk = await crypto.subtle.exportKey('jwk', keys.publicKey);
		const edited = {
			to: 'new@example.org',
			cc: ['cc@example.org'],
			bcc: ['bcc@example.org'],
			from_email: 'sender@example.org',
			from_name: 'Sender',
			subject: 'Reviewed',
			html: '<p>New body</p>'
		};
		const draft = {
			session_id: 'a',
			status: 'failed',
			encryption_version: 'e2ee-v1',
			encrypted_to: await encryptString('old@example.org', jwk),
			encrypted_from_email: await encryptString('sender@example.org', jwk),
			encrypted_subject: await encryptString('Original', jwk),
			encrypted_html: await encryptString('Original body', jwk),
			encrypted_review: await encryptString(JSON.stringify(edited), jwk)
		};
		const request = vi
			.fn()
			.mockResolvedValueOnce(
				Response.json(
					{ draft, reviewVersion: 'a:1.000123' },
					{ headers: { etag: 'W/"rewritten"' } }
				)
			)
			.mockResolvedValueOnce(Response.json({ draft: { status: 'sent' } }));
		vi.stubGlobal('fetch', request);
		const email = await prepareEmail('a', keys.privateKey, new AbortController().signal);
		expect(email.bundle).toEqual(edited);
		expect(email.retry).toBe(true);
		expect(request).toHaveBeenCalledTimes(1);
		expect(request.mock.calls[0][0]).toBe('/api/sessions/a/email/review');
		await sendPreparedEmail(email, jwk);
		const [url, init] = request.mock.calls[1];
		expect(url).toBe('/api/sessions/a/email/approve');
		expect(new Headers(init.headers).has('If-Match')).toBe(false);
		const body = JSON.parse(init.body);
		expect(body).toMatchObject({
			reviewVersion: 'a:1.000123',
			to: edited.to,
			cc: edited.cc,
			bcc: edited.bcc,
			subject: edited.subject
		});
		expect(JSON.parse(await decryptString(body.encrypted_sent, keys.privateKey))).toMatchObject(
			edited
		);
	});

	it('refuses to prepare a bulk send without the reviewed version', async () => {
		vi.stubGlobal('fetch', async () =>
			Response.json({ draft: { session_id: 'a', status: 'pending' } })
		);
		await expect(prepareEmail('a', {} as CryptoKey, new AbortController().signal)).rejects.toThrow(
			'no longer available'
		);
	});

	it('does not fetch a stale draft when saving the current edit fails', async () => {
		const request = vi.fn();
		vi.stubGlobal('fetch', request);
		const unregister = registerDraftEditor('b', async () => false);
		try {
			await expect(
				prepareEmail('b', {} as CryptoKey, new AbortController().signal)
			).rejects.toThrow('save edits');
			expect(request).not.toHaveBeenCalled();
		} finally {
			unregister();
		}
	});

	it('waits for queued edits after leaving the draft', async () => {
		const events: string[] = [];
		void queueDraftSave('c', async () => {
			await Promise.resolve();
			events.push('first');
			return true;
		});
		void queueDraftSave('c', async () => {
			events.push('second');
			return true;
		});
		await flushDraftEdits('c');
		expect(events).toEqual(['first', 'second']);
	});

	it('waits for the previous editor even if a new editor has already mounted', async () => {
		void queueDraftSave('d', async () => false);
		const unregister = registerDraftEditor('d', () => undefined);
		try {
			await expect(flushDraftEdits('d')).rejects.toThrow('save edits');
		} finally {
			unregister();
		}
	});

	it('isolates failures and never repeats a send', async () => {
		const attempted: string[] = [];
		const errors = vi.fn();
		await processDrafts(
			['a', 'b', 'c', 'd'],
			async (id) => {
				attempted.push(id);
				if (id === 'b') throw new Error('Draft changed');
			},
			errors
		);
		expect(attempted.sort()).toEqual(['a', 'b', 'c', 'd']);
		expect(errors).toHaveBeenCalledExactlyOnceWith('b', 'Draft changed');
	});

	it('stops loading new drafts when review is cancelled', async () => {
		const controller = new AbortController();
		const work = vi.fn(async () => controller.abort());
		await processDrafts(['a', 'b', 'c', 'd'], work, vi.fn(), controller.signal);
		expect(work).toHaveBeenCalledTimes(1);
	});
});
