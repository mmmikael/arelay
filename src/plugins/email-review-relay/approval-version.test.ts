import { beforeEach, describe, expect, it, vi } from 'vitest';
import { GET } from '../../routes/api/sessions/[id]/email/review/+server';
import { POST } from '../../routes/api/sessions/[id]/email/approve/+server';

const { draft, send, settings, transition } = vi.hoisted(() => ({
	settings: { signEmails: false },
	draft: { id: 'draft-a', revision: '1797348767.123456', status: 'pending' },
	send: vi.fn(),
	transition: vi.fn()
}));

vi.mock('$lib/plugins', () => ({ EMAIL_REVIEW_RELAY_PLUGIN_ID: 'email', requirePlugin: vi.fn() }));
vi.mock('$lib/server/db', () => ({ getSession: async () => ({ delivery_type: 'email_draft' }) }));
vi.mock('$lib/server/approvals/settings', () => ({ getApprovalSettings: async () => settings }));
vi.mock('$lib/server/api-error', () => ({
	routeJsonError: (_locals: unknown, status: number, error: string) =>
		Response.json({ error }, { status })
}));
vi.mock('$plugins/email-review-relay/server', async () => ({
	getEmailDraftBySessionId: async () => draft,
	parseEmailDraftApproveFields: (await import('./validate')).parseEmailDraftApproveFields,
	transitionEmailDraftStatus: transition,
	sendApprovedEmailDraft: send
}));

const event = { locals: { user: { id: 'owner' } }, params: { id: 'session-a' } };
function approve(version?: unknown, ifMatch?: string) {
	const url = new URL('https://example.org/api/sessions/session-a/email/approve');
	const request = new Request(url, {
		method: 'POST',
		headers: ifMatch ? { 'If-Match': ifMatch } : {},
		body: JSON.stringify({
			reviewVersion: version,
			to: 'to@example.org',
			from: { email: 'from@example.org' },
			subject: 'Subject',
			html: '<p>Hello</p>'
		})
	});
	return POST({ ...event, url, request } as Parameters<typeof POST>[0]);
}

describe('approval version checks', () => {
	beforeEach(() => {
		vi.clearAllMocks();
		transition.mockImplementation(async ({ nextStatus }) => ({ ...draft, status: nextStatus }));
	});

	it('accepts the JSON version without headers and checks it again when claiming the draft', async () => {
		const review = await GET(event as Parameters<typeof GET>[0]);
		const { reviewVersion } = await review.json();
		expect(reviewVersion).toBe('draft-a:1797348767.123456');
		expect((await approve(reviewVersion)).status).toBe(200);
		expect(transition).toHaveBeenCalledWith(
			expect.objectContaining({ expectedRevision: draft.revision, nextStatus: 'approved' })
		);
		expect(send).toHaveBeenCalledTimes(1);
	});

	it.each(['draft-a:1797348767.123455', 'draft-b:1797348767.123456', null, ''])(
		'rejects mismatched or malformed version %s',
		async (version) => {
			expect((await approve(version)).status).toBe(412);
			expect(transition).not.toHaveBeenCalled();
			expect(send).not.toHaveBeenCalled();
		}
	);

	it('handles weak ETags from older tabs only for an exact version match', async () => {
		expect((await approve(undefined, 'W/"draft-a:1797348767.123455"')).status).toBe(412);
		expect((await approve(undefined, 'W/"draft-a:1797348767.123456"')).status).toBe(200);
		expect(send).toHaveBeenCalledTimes(1);
	});

	it('does not send when an edit races the database update', async () => {
		transition.mockResolvedValueOnce(null);
		expect((await approve('draft-a:1797348767.123456')).status).toBe(409);
		expect(send).not.toHaveBeenCalled();
	});

	it('sends nothing without a signature when the user asks for one', async () => {
		settings.signEmails = true;
		const res = await approve();
		settings.signEmails = false;
		expect(res.status).toBe(403);
		expect(transition).not.toHaveBeenCalled();
		expect(send).not.toHaveBeenCalled();
	});

	it('preserves single-draft approval without a bulk version', async () => {
		expect((await approve()).status).toBe(200);
		expect(send).toHaveBeenCalledTimes(1);
	});
});
