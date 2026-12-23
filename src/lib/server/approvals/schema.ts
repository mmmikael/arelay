import { jsonb, pgTable, timestamp, uuid } from 'drizzle-orm/pg-core';
import { users, type JsonObject } from '../db-schema';

/** How a user approves. No row means the defaults. */
export const approvalSettings = pgTable('approval_settings', {
	userId: uuid('user_id')
		.primaryKey()
		.references(() => users.id, { onDelete: 'cascade' }),
	/** Encrypted to the user, and only ever evaluated in their browser. */
	encryptedRules: jsonb('encrypted_rules').$type<JsonObject>(),
	updatedAt: timestamp('updated_at', { withTimezone: true }).defaultNow().notNull()
});
