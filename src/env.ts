import { defineEnvVars } from '@sveltejs/kit/env';

/** Read when the server starts, never sent to the browser. May be unset: the code that uses it checks. */
const optional = { schema: (value: string | undefined) => value };

/**
 * Every setting the server reads through `$lib/server/env`. SvelteKit leaves out any that is
 * not listed here. See `.env.example` for what each one does.
 */
export const variables = defineEnvVars({
	BILLING_FOUNDING_CAP: optional,
	CLOUDFLARE_ACCOUNT_ID: optional,
	CLOUDFLARE_API_TOKEN: optional,
	DATABASE_URL: optional,
	EMAIL_FROM: optional,
	EMAIL_REVIEW_RELAY_ENABLED: optional,
	LOG_LEVEL: optional,
	NOTIFICATIONS_ALLOWLIST: optional,
	NOTIFICATIONS_ENABLED: optional,
	ORIGIN: optional,
	RATE_LIMIT_ENABLED: optional,
	S3_ACCESS_KEY: optional,
	S3_BUCKET: optional,
	S3_ENDPOINT: optional,
	S3_PREFIX: optional,
	S3_REGION: optional,
	S3_SECRET_KEY: optional,
	SESSION_SECRET: optional,
	SESSION_VERSION: optional,
	SMTP_HOST: optional,
	SMTP_PASSWORD: optional,
	SMTP_PORT: optional,
	SMTP_SECURE: optional,
	SMTP_USER: optional,
	SPEND_REVIEW_RELAY_ENABLED: optional,
	SPEND_STRIPE_MODE: optional,
	STRIPE_ACP_PAYMENT_METHOD: optional,
	STRIPE_ACP_SELLER_PROFILE: optional,
	STRIPE_AUTOMATIC_TAX: optional,
	STRIPE_PORTAL_CONFIGURATION: optional,
	STRIPE_PRICE_FOUNDING: optional,
	STRIPE_PRICE_PRO_MONTHLY: optional,
	STRIPE_PRICE_PRO_YEARLY: optional,
	STRIPE_SECRET_KEY: optional,
	STRIPE_WEBHOOK_SECRET: optional,
	UMAMI_SCRIPT_URL: optional,
	UMAMI_WEBSITE_ID: optional,
	VAPID_PRIVATE_KEY: optional,
	VAPID_PUBLIC_KEY: optional,
	VAPID_SUBJECT: optional,
	WEBAUTHN_ORIGIN: optional,
	WEBAUTHN_RP_ID: optional,
	WEBAUTHN_RP_NAME: optional
});
