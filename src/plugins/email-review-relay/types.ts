import type { JsonObject } from '$lib/server/db';
import type { SessionOptions } from '$lib/server/session-options';
import type { EmailInlineAttachment } from '$lib/email-inline-images';

export type EmailDraftStatus =
	'pending' | 'withdrawn' | 'approved' | 'rejected' | 'sent' | 'failed';

export type EmailDraftRecord = {
	id: string;
	session_id: string;
	owner_user_id: string;
	encryption_version: string;
	encrypted_to: JsonObject;
	encrypted_cc: JsonObject | null;
	encrypted_bcc: JsonObject | null;
	encrypted_from_email: JsonObject;
	encrypted_from_name: JsonObject | null;
	encrypted_subject: JsonObject;
	encrypted_html: JsonObject;
	encrypted_text: JsonObject | null;
	encrypted_metadata: JsonObject | null;
	encrypted_review: JsonObject | null;
	encrypted_sent: JsonObject | null;
	idempotency_key: string | null;
	status: EmailDraftStatus;
	reviewed_at: Date | null;
	sent_at: Date | null;
	send_error: string | null;
	created_at: Date;
	updated_at: Date;
};

export type UserCloudflareEmailRecord = {
	user_id: string;
	account_id_ciphertext: string | null;
	api_token_ciphertext: string;
	created_at: Date;
	updated_at: Date;
};

export type EncryptedEmailDraftPayload = {
	encrypted_to: JsonObject;
	encrypted_cc?: JsonObject;
	encrypted_bcc?: JsonObject;
	encrypted_from_email: JsonObject;
	encrypted_from_name?: JsonObject;
	encrypted_subject: JsonObject;
	encrypted_html: JsonObject;
	encrypted_text?: JsonObject;
	encrypted_metadata?: JsonObject;
	encrypted_session_summary?: JsonObject;
	idempotency_key?: string;
	options: SessionOptions;
};

export type EmailDraftSendFields = {
	to: string;
	cc?: string[];
	bcc?: string[];
	from: { email: string; name?: string };
	subject: string;
	html: string;
	text?: string;
	attachments?: EmailInlineAttachment[];
};

export type EmailDraftApproveFields = EmailDraftSendFields & {
	encrypted_sent?: JsonObject;
};

export function isEncryptedEmailDraft(draft: EmailDraftRecord): boolean {
	return draft.encryption_version === 'e2ee-v1';
}

export function toAgentEmailDraftView(draft: EmailDraftRecord) {
	return {
		id: draft.id,
		session_id: draft.session_id,
		encryption_version: draft.encryption_version,
		status: draft.status,
		reviewed_at: draft.reviewed_at,
		sent_at: draft.sent_at,
		send_error: draft.send_error
	};
}
