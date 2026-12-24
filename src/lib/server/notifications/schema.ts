import { sql } from 'drizzle-orm';
import {
	boolean,
	index,
	integer,
	pgTable,
	text,
	timestamp,
	uniqueIndex,
	uuid
} from 'drizzle-orm/pg-core';
import { inboxSessions, users } from '../db-schema';

/** No row means the defaults: emails about approvals on, daily count and product updates off. */
export const notificationPreferences = pgTable('notification_preferences', {
	userId: uuid('user_id')
		.primaryKey()
		.references(() => users.id, { onDelete: 'cascade' }),
	approvalEmails: boolean('approval_emails').default(true).notNull(),
	dailyEmail: boolean('daily_email').default(false).notNull(),
	/** News about the product. Only for people who said yes. */
	productUpdates: boolean('product_updates').default(false).notNull(),
	dailyHour: integer('daily_hour').default(8).notNull(),
	timeZone: text('time_zone').default('UTC').notNull(),
	lastDailyAt: timestamp('last_daily_at', { withTimezone: true }),
	updatedAt: timestamp('updated_at', { withTimezone: true }).defaultNow().notNull()
});

/** Notifications waiting to go out. A row is open until `closed_at` is set. */
export const notificationOutbox = pgTable(
	'notification_outbox',
	{
		id: uuid('id').primaryKey(),
		userId: uuid('user_id')
			.notNull()
			.references(() => users.id, { onDelete: 'cascade' }),
		sessionId: uuid('session_id')
			.notNull()
			.references(() => inboxSessions.id, { onDelete: 'cascade' }),
		kind: text('kind').notNull(),
		dueAt: timestamp('due_at', { withTimezone: true }).notNull(),
		claimedAt: timestamp('claimed_at', { withTimezone: true }),
		attempts: integer('attempts').default(0).notNull(),
		sentAt: timestamp('sent_at', { withTimezone: true }),
		closedAt: timestamp('closed_at', { withTimezone: true }),
		lastError: text('last_error'),
		createdAt: timestamp('created_at', { withTimezone: true }).defaultNow().notNull()
	},
	(table) => [
		uniqueIndex('idx_notification_outbox_session_kind').on(table.sessionId, table.kind),
		index('idx_notification_outbox_open')
			.on(table.dueAt)
			.where(sql`${table.closedAt} IS NULL`),
		index('idx_notification_outbox_user_sent').on(table.userId, table.sentAt)
	]
);

/** One browser on one device. The endpoint is a secret address at the browser's push service. */
export const pushSubscriptions = pgTable(
	'push_subscriptions',
	{
		id: uuid('id').primaryKey(),
		userId: uuid('user_id')
			.notNull()
			.references(() => users.id, { onDelete: 'cascade' }),
		endpoint: text('endpoint').notNull(),
		p256dh: text('p256dh').notNull(),
		auth: text('auth').notNull(),
		createdAt: timestamp('created_at', { withTimezone: true }).defaultNow().notNull()
	},
	(table) => [
		uniqueIndex('idx_push_subscriptions_endpoint').on(table.endpoint),
		index('idx_push_subscriptions_user').on(table.userId)
	]
);
