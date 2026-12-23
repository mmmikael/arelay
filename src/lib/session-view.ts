import type { InboxSession } from '$lib/server/db';

export type SessionView = {
	id: string;
	owner_user_id: string | null;
	encryption_version: string;
	encrypted_title: InboxSession['encrypted_title'];
	encrypted_summary: InboxSession['encrypted_summary'];
	read_at: Date | null;
	created_at: Date;
	updated_at: Date;
	is_read: boolean;
	is_archived: boolean;
	artifact_count?: number;
	delivery_type?: string;
	expires_at?: Date | null;
	attention?: string;
};

export function toSessionView(session: InboxSession): SessionView {
	const view: SessionView = {
		id: session.id,
		owner_user_id: session.owner_user_id,
		encryption_version: session.encryption_version,
		encrypted_title: session.encrypted_title,
		encrypted_summary: session.encrypted_summary,
		read_at: session.read_at,
		created_at: session.created_at,
		updated_at: session.updated_at,
		is_read: session.is_read,
		is_archived: session.is_archived
	};
	if (session.artifact_count !== undefined) {
		view.artifact_count = session.artifact_count;
	}
	if (session.delivery_type !== undefined) view.delivery_type = session.delivery_type;
	if (session.expires_at !== undefined) view.expires_at = session.expires_at;
	if (session.attention !== undefined) view.attention = session.attention;
	return view;
}
