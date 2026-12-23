import {
	boolean,
	customType,
	index,
	jsonb,
	pgTable,
	primaryKey,
	text,
	timestamp,
	uuid
} from 'drizzle-orm/pg-core';
import { inboxSessions, users, type JsonObject } from '../db-schema';

const bytea = customType<{ data: Buffer }>({ dataType: () => 'bytea' });

/** How a user approves. No row means the defaults. */
export const approvalSettings = pgTable('approval_settings', {
	userId: uuid('user_id')
		.primaryKey()
		.references(() => users.id, { onDelete: 'cascade' }),
	/** Encrypted to the user, and only ever evaluated in their browser. */
	encryptedRules: jsonb('encrypted_rules').$type<JsonObject>(),
	/** Payments always need a passkey signature. Emails only when this is on. */
	signEmails: boolean('sign_emails').default(false).notNull(),
	updatedAt: timestamp('updated_at', { withTimezone: true }).defaultNow().notNull()
});

/** One passkey signature, over the hashes of one or more approved actions. */
export const approvals = pgTable(
	'approvals',
	{
		id: uuid('id').primaryKey(),
		userId: uuid('user_id')
			.notNull()
			.references(() => users.id, { onDelete: 'cascade' }),
		nonce: text('nonce').notNull(),
		hashes: text('hashes').array().notNull(),
		createdAt: timestamp('created_at', { withTimezone: true }).defaultNow().notNull(),
		signedAt: timestamp('signed_at', { withTimezone: true }),
		credentialId: text('credential_id'),
		publicKey: bytea('public_key'),
		authenticatorData: text('authenticator_data'),
		clientDataJson: text('client_data_json'),
		signature: text('signature')
	},
	(table) => [index('idx_approvals_user').on(table.userId)]
);

/** A signed action that was carried out. The key makes each one usable once. */
export const approvalUses = pgTable(
	'approval_uses',
	{
		approvalId: uuid('approval_id')
			.notNull()
			.references(() => approvals.id, { onDelete: 'cascade' }),
		hash: text('hash').notNull(),
		sessionId: uuid('session_id')
			.notNull()
			.references(() => inboxSessions.id, { onDelete: 'cascade' }),
		/** What was signed and its salt, readable only by the user. */
		encryptedDetails: jsonb('encrypted_details').$type<JsonObject>().notNull(),
		usedAt: timestamp('used_at', { withTimezone: true }).defaultNow().notNull()
	},
	(table) => [
		primaryKey({ columns: [table.approvalId, table.hash] }),
		index('idx_approval_uses_session').on(table.sessionId)
	]
);
