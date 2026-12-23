import { beforeEach, describe, expect, it, vi } from 'vitest';
import { DELETE } from '../../routes/api/account/passkeys/[id]/+server';
import { deleteWebAuthnCredential } from '$lib/server/db';
import { verifyExistingPasskey } from '$lib/server/passkey-reauth';

vi.mock('$lib/server/db', () => ({ deleteWebAuthnCredential: vi.fn() }));
vi.mock('$lib/server/passkey-reauth', () => ({ verifyExistingPasskey: vi.fn() }));

const remove = (id: string, assertionId = 'current') =>
	DELETE({
		params: { id },
		cookies: {},
		url: new URL('https://example.org'),
		locals: { user: { id: 'owner' }, currentPasskeyId: 'current', requestId: 'req' },
		request: new Request('https://example.org', {
			method: 'DELETE',
			body: JSON.stringify({ id: assertionId })
		})
	} as unknown as Parameters<typeof DELETE>[0]);

describe('DELETE /api/account/passkeys/[id]', () => {
	beforeEach(() => {
		vi.mocked(deleteWebAuthnCredential).mockReset().mockResolvedValue('deleted');
		vi.mocked(verifyExistingPasskey).mockReset().mockResolvedValue({ ok: true, credentials: [] });
	});

	it('removes another passkey of the signed-in user', async () => {
		expect((await remove('lost')).status).toBe(204);
		expect(deleteWebAuthnCredential).toHaveBeenCalledWith('lost', 'owner');
	});

	it('requires a fresh check with a passkey that is being kept', async () => {
		expect((await remove('lost', 'lost')).status).toBe(403);
		vi.mocked(verifyExistingPasskey).mockResolvedValue({ ok: false, status: 403, error: 'no' });
		expect((await remove('lost')).status).toBe(403);
		expect(deleteWebAuthnCredential).not.toHaveBeenCalled();
	});

	it('keeps the current and the last passkey', async () => {
		expect((await remove('current')).status).toBe(409);
		expect(deleteWebAuthnCredential).not.toHaveBeenCalled();
		vi.mocked(deleteWebAuthnCredential).mockResolvedValue('last_passkey');
		expect((await remove('lost')).status).toBe(409);
	});
});
