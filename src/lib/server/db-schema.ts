import { sql } from 'drizzle-orm';
import {
	bigint,
	boolean,
	customType,
	index,
	integer,
	jsonb,
	pgTable,
	text,
	timestamp,
	uniqueIndex,
	type AnyPgColumn,
	uuid
} from 'drizzle-orm/pg-core';

export type JsonValue =
	string | number | boolean | null | JsonValue[] | { [key: string]: JsonValue };
export type JsonObject = { [key: string]: JsonValue };

const bytea = customType<{ data: Buffer; driverData: Buffer }>({
	dataType() {
		return 'bytea';
	}
});

export const users = pgTable('users', {
	id: uuid('id').primaryKey(),
	email: text('email').notNull().unique(),
	displayName: text('display_name'),
	termsVersion: text('terms_version'),
	privacyVersion: text('privacy_version'),
	legalAcceptedAt: timestamp('legal_accepted_at', { withTimezone: true }),
	createdAt: timestamp('created_at', { withTimezone: true }).defaultNow().notNull(),
	updatedAt: timestamp('updated_at', { withTimezone: true }).defaultNow().notNull()
});

export const emailVerificationChallenges = pgTable(
	'email_verification_challenges',
	{
		id: uuid('id').primaryKey(),
		email: text('email').notNull(),
		displayName: text('display_name'),
		codeHash: text('code_hash').notNull(),
		signupTokenHash: text('signup_token_hash'),
		attempts: integer('attempts').default(0).notNull(),
		expiresAt: timestamp('expires_at', { withTimezone: true }).notNull(),
		verifiedAt: timestamp('verified_at', { withTimezone: true }),
		consumedAt: timestamp('consumed_at', { withTimezone: true }),
		createdAt: timestamp('created_at', { withTimezone: true }).defaultNow().notNull()
	},
	(table) => [
		index('idx_email_verification_challenges_email_created_at').on(
			table.email,
			table.createdAt.desc()
		),
		uniqueIndex('idx_email_verification_challenges_signup_token_hash')
			.on(table.signupTokenHash)
			.where(sql`${table.signupTokenHash} IS NOT NULL`)
	]
);

export const agentApiTokens = pgTable(
	'agent_api_tokens',
	{
		id: uuid('id').primaryKey(),
		userId: uuid('user_id')
			.notNull()
			.references(() => users.id, { onDelete: 'cascade' }),
		name: text('name').notNull(),
		tokenHash: text('token_hash').notNull(),
		encryptedToken: jsonb('encrypted_token').$type<JsonObject>(),
		createdAt: timestamp('created_at', { withTimezone: true }).defaultNow().notNull(),
		lastUsedAt: timestamp('last_used_at', { withTimezone: true }),
		revokedAt: timestamp('revoked_at', { withTimezone: true }),
		/** The user never wants a notification about this agent. */
		muted: boolean('muted').default(false).notNull()
	},
	(table) => [
		index('idx_agent_api_tokens_user_id').on(table.userId),
		index('idx_agent_api_tokens_user_active')
			.on(table.userId, table.createdAt.desc())
			.where(sql`${table.revokedAt} IS NULL`),
		uniqueIndex('idx_agent_api_tokens_token_hash').on(table.tokenHash)
	]
);

export const inboxSessions = pgTable(
	'inbox_sessions',
	{
		id: uuid('id').primaryKey(),
		ownerUserId: uuid('owner_user_id')
			.notNull()
			.references(() => users.id, { onDelete: 'cascade' }),
		deliveryType: text('delivery_type').default('generic').notNull(),
		encryptionVersion: text('encryption_version').default('e2ee-v1').notNull(),
		encryptedTitle: jsonb('encrypted_title').$type<JsonObject>(),
		encryptedSummary: jsonb('encrypted_summary').$type<JsonObject>(),
		/** Suggested answers of a question, encrypted like the title. */
		encryptedQuestion: jsonb('encrypted_question').$type<JsonObject>(),
		/** One-time public key the reply is encrypted to. Encrypted to the user, so unknown here. */
		encryptedReplyKey: jsonb('encrypted_reply_key').$type<JsonObject>(),
		/** When a question stops accepting an answer. */
		expiresAt: timestamp('expires_at', { withTimezone: true }),
		/** The earlier request this one corrects. */
		replacesSessionId: uuid('replaces_session_id').references((): AnyPgColumn => inboxSessions.id, {
			onDelete: 'set null'
		}),
		/** `info` or `problem`. Readable by the server, which sends notifications from it. */
		attention: text('attention').default('info').notNull(),
		/** The agent that sent it. Unknown for older deliveries. */
		agentTokenId: uuid('agent_token_id').references(() => agentApiTokens.id, {
			onDelete: 'set null'
		}),
		/** A keyed hash of a recurring job's name, made by the agent. */
		threadKey: text('thread_key'),
		/** When the agent took its request back, and why, encrypted like the title. */
		withdrawnAt: timestamp('withdrawn_at', { withTimezone: true }),
		encryptedWithdrawReason: jsonb('encrypted_withdraw_reason').$type<JsonObject>(),
		readAt: timestamp('read_at', { withTimezone: true }),
		archivedAt: timestamp('archived_at', { withTimezone: true }),
		createdAt: timestamp('created_at', { withTimezone: true }).defaultNow().notNull(),
		updatedAt: timestamp('updated_at', { withTimezone: true }).defaultNow().notNull()
	},
	(table) => [
		index('idx_inbox_sessions_owner_user_id').on(table.ownerUserId),
		index('idx_inbox_sessions_updated_at').on(table.updatedAt.desc()),
		index('idx_inbox_sessions_owner_active')
			.on(table.ownerUserId, table.updatedAt.desc())
			.where(sql`${table.archivedAt} IS NULL`),
		index('idx_inbox_sessions_replaces')
			.on(table.replacesSessionId)
			.where(sql`${table.replacesSessionId} IS NOT NULL`)
	]
);

/** What the user answered. One per session: the agent stops listening after it. */
export const sessionReplies = pgTable('session_replies', {
	sessionId: uuid('session_id')
		.primaryKey()
		.references(() => inboxSessions.id, { onDelete: 'cascade' }),
	/** Encrypted to the agent's one-time key. */
	encryptedReply: jsonb('encrypted_reply').$type<JsonObject>().notNull(),
	/** The same text encrypted to the user, who cannot open the agent's copy. */
	encryptedCopy: jsonb('encrypted_copy').$type<JsonObject>().notNull(),
	createdAt: timestamp('created_at', { withTimezone: true }).defaultNow().notNull()
});

export const inboxArtifacts = pgTable(
	'inbox_artifacts',
	{
		id: uuid('id').primaryKey(),
		sessionId: uuid('session_id')
			.notNull()
			.references(() => inboxSessions.id, { onDelete: 'cascade' }),
		filename: text('filename').notNull(),
		contentType: text('content_type').default('application/octet-stream').notNull(),
		encryptionVersion: text('encryption_version').default('e2ee-v1').notNull(),
		encryptedFilename: jsonb('encrypted_filename').$type<JsonObject>(),
		encryptedContentType: jsonb('encrypted_content_type').$type<JsonObject>(),
		encryptedPayload: jsonb('encrypted_payload').$type<JsonObject>(),
		sizeBytes: bigint('size_bytes', { mode: 'number' }).default(0).notNull(),
		storageKey: text('storage_key').notNull(),
		createdAt: timestamp('created_at', { withTimezone: true }).defaultNow().notNull()
	},
	(table) => [index('idx_inbox_artifacts_session_id').on(table.sessionId)]
);

export const e2eeConfig = pgTable(
	'e2ee_config',
	{
		id: text('id').primaryKey(),
		userId: uuid('user_id')
			.notNull()
			.references(() => users.id, { onDelete: 'cascade' }),
		publicKeyJwk: jsonb('public_key_jwk').$type<JsonObject>().notNull(),
		encryptedPrivateKey: jsonb('encrypted_private_key').$type<JsonObject>().notNull(),
		passkeyCredentialId: text('passkey_credential_id'),
		passkeyEncryptedPrivateKey: jsonb('passkey_encrypted_private_key').$type<JsonObject>(),
		recoveryHint: text('recovery_hint'),
		createdAt: timestamp('created_at', { withTimezone: true }).defaultNow().notNull(),
		updatedAt: timestamp('updated_at', { withTimezone: true }).defaultNow().notNull()
	},
	(table) => [uniqueIndex('idx_e2ee_config_user_id').on(table.userId)]
);

export const billingAccounts = pgTable(
	'billing_accounts',
	{
		userId: uuid('user_id')
			.primaryKey()
			.references(() => users.id, { onDelete: 'cascade' }),
		stripeCustomerId: text('stripe_customer_id'),
		plan: text('plan').default('free').notNull(),
		planSource: text('plan_source'),
		stripeSubscriptionId: text('stripe_subscription_id'),
		subscriptionStatus: text('subscription_status'),
		currentPeriodEnd: timestamp('current_period_end', { withTimezone: true }),
		createdAt: timestamp('created_at', { withTimezone: true }).defaultNow().notNull(),
		updatedAt: timestamp('updated_at', { withTimezone: true }).defaultNow().notNull()
	},
	(table) => [
		uniqueIndex('idx_billing_accounts_stripe_customer_id')
			.on(table.stripeCustomerId)
			.where(sql`${table.stripeCustomerId} IS NOT NULL`)
	]
);

export const rateLimitBuckets = pgTable(
	'rate_limit_buckets',
	{
		bucketKey: text('bucket_key').primaryKey(),
		windowStart: timestamp('window_start', { withTimezone: true }).notNull(),
		count: integer('count').default(0).notNull()
	},
	(table) => [index('idx_rate_limit_buckets_window_start').on(table.windowStart)]
);

/** Signed-out sessions. Cookies are self-contained, so signing out has to be recorded until they expire. */
export const revokedSessions = pgTable(
	'revoked_sessions',
	{
		sessionHash: text('session_hash').primaryKey(),
		expiresAt: timestamp('expires_at', { withTimezone: true }).notNull()
	},
	(table) => [index('idx_revoked_sessions_expires_at').on(table.expiresAt)]
);

export const webauthnCredentials = pgTable(
	'webauthn_credentials',
	{
		id: text('id').primaryKey(),
		userId: uuid('user_id')
			.notNull()
			.references(() => users.id, { onDelete: 'cascade' }),
		publicKey: bytea('public_key').notNull(),
		counter: bigint('counter', { mode: 'number' }).default(0).notNull(),
		transports: text('transports')
			.array()
			.default(sql`'{}'::text[]`)
			.notNull(),
		deviceType: text('device_type'),
		backedUp: boolean('backed_up').default(false).notNull(),
		createdAt: timestamp('created_at', { withTimezone: true }).defaultNow().notNull(),
		lastUsedAt: timestamp('last_used_at', { withTimezone: true })
	},
	(table) => [index('idx_webauthn_credentials_user_id').on(table.userId)]
);
