export type SidebarFilter = 'all' | 'needs' | 'unread' | 'email' | 'files' | 'archived';

export type SidebarSessionIcon =
	'server' | 'warning' | 'document' | 'chart' | 'email' | 'payment' | 'question' | 'default';

export const EMAIL_DRAFT_SIDEBAR_DESCRIPTION = 'Outbound email draft for your review';

/** Gate archived filter/footer until sessions expose `is_archived` from the API. */
export const SIDEBAR_ARCHIVE_FILTER_ENABLED = true;

export type SidebarDecryptedMeta = {
	title: string;
	summary: string | null;
	/** Who an email goes to. */
	recipient?: string;
	/** The summary is being read from the delivered document or email. */
	summaryPending?: boolean;
	agentName?: string;
	icon?: SidebarSessionIcon;
};
