import nodemailer from 'nodemailer';
import { env } from '$env/dynamic/private';
import { parseFromAddress, sendViaCloudflare } from '$lib/server/email-send';

/** Mail the service itself sends: sign-up codes and notifications. Never a user's drafts. */
export type SystemEmailContent = {
	subject: string;
	text: string;
	html: string;
};

export type EmailDeliveryResult = {
	channel: 'cloudflare' | 'smtp' | 'console';
};

export type SystemEmail = {
	to: string;
	origin: string;
	content: SystemEmailContent;
	/** Extra message headers, such as List-Unsubscribe. */
	headers?: Record<string, string>;
	/** Printed instead of sending when no provider is configured in development. */
	consoleMessage: string;
};

function requireFromAddress(): string {
	const from = env.EMAIL_FROM?.trim();
	if (!from) {
		throw new Error('EMAIL_FROM is required when email delivery is configured.');
	}
	return from;
}

function isCloudflareEmailConfigured(): boolean {
	return Boolean(env.CLOUDFLARE_ACCOUNT_ID?.trim() && env.CLOUDFLARE_API_TOKEN?.trim());
}

function isSmtpConfigured(): boolean {
	return Boolean(env.SMTP_HOST?.trim());
}

function smtpSecure(): boolean {
	if (env.SMTP_SECURE === 'true') return true;
	if (env.SMTP_SECURE === 'false') return false;
	return env.SMTP_PORT === '465';
}

function smtpPort(): number {
	const raw = Number(env.SMTP_PORT);
	if (Number.isInteger(raw) && raw > 0) return raw;
	return smtpSecure() ? 465 : 587;
}

async function sendViaSmtp(email: SystemEmail, headers: Record<string, string>): Promise<void> {
	const auth =
		env.SMTP_USER || env.SMTP_PASSWORD
			? {
					user: env.SMTP_USER,
					pass: env.SMTP_PASSWORD
				}
			: undefined;
	const transporter = nodemailer.createTransport({
		host: env.SMTP_HOST,
		port: smtpPort(),
		secure: smtpSecure(),
		auth
	});

	await transporter.sendMail({
		from: requireFromAddress(),
		to: email.to,
		subject: email.content.subject,
		text: email.content.text,
		html: email.content.html,
		headers
	});
}

export async function sendSystemEmail(email: SystemEmail): Promise<EmailDeliveryResult> {
	const headers = { 'X-Agent-Relay-Origin': email.origin, ...email.headers };

	if (isCloudflareEmailConfigured()) {
		await sendViaCloudflare({
			accountId: env.CLOUDFLARE_ACCOUNT_ID!.trim(),
			apiToken: env.CLOUDFLARE_API_TOKEN!.trim(),
			to: email.to,
			from: parseFromAddress(requireFromAddress()),
			subject: email.content.subject,
			html: email.content.html,
			text: email.content.text,
			headers
		});
		return { channel: 'cloudflare' };
	}

	if (isSmtpConfigured()) {
		await sendViaSmtp(email, headers);
		return { channel: 'smtp' };
	}

	if (process.env.NODE_ENV === 'production') {
		throw new Error('Email delivery is not configured.');
	}

	console.info(email.consoleMessage);
	return { channel: 'console' };
}
