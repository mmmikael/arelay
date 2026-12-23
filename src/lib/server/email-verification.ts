import { createHmac, randomBytes, randomInt } from 'node:crypto';
import nodemailer from 'nodemailer';
import { env } from '$env/dynamic/private';
import { parseFromAddress, sendViaCloudflare } from '$lib/server/email-send';

export const EMAIL_VERIFICATION_MAX_AGE_MS = 15 * 60 * 1000;

export type EmailDeliveryResult = {
	channel: 'cloudflare' | 'smtp' | 'console';
};

type VerificationEmailContent = {
	subject: string;
	text: string;
	html: string;
};

export function normalizeEmail(value: unknown): string | null {
	if (typeof value !== 'string') return null;
	const email = value.trim().toLowerCase();
	if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) return null;
	return email;
}

export function normalizeVerificationCode(value: unknown): string | null {
	if (typeof value !== 'string') return null;
	const code = value.replace(/\D/g, '');
	if (code.length !== 6) return null;
	return code;
}

export function generateVerificationCode(): string {
	return randomInt(100_000, 1_000_000).toString();
}

export function generateSignupVerificationToken(): string {
	return randomBytes(32).toString('base64url');
}

function getSecret(): string {
	const secret = env.SESSION_SECRET;
	if (!secret) throw new Error('SESSION_SECRET is required for email verification');
	return secret;
}

function hash(value: string): string {
	return createHmac('sha256', getSecret()).update(value).digest('hex');
}

export function hashVerificationCode(email: string, code: string): string {
	return hash(`email-code:${email.trim().toLowerCase()}:${code}`);
}

export function hashSignupVerificationToken(token: string): string {
	return hash(`signup-token:${token}`);
}

function verificationEmailContent(code: string): VerificationEmailContent {
	const subject = 'Verify your Agent Relay email';
	const text = [
		'Use this code to verify your email address for Agent Relay:',
		'',
		code,
		'',
		'This code expires in 15 minutes.',
		'If you did not request this, you can ignore this email.'
	].join('\n');
	const html = `
		<div style="font-family: system-ui, -apple-system, BlinkMacSystemFont, 'Segoe UI', sans-serif; color: #0f172a;">
			<p>Use this code to verify your email address for Agent Relay:</p>
			<p style="font-size: 28px; font-weight: 700; letter-spacing: 0.18em;">${code}</p>
			<p>This code expires in 15 minutes.</p>
			<p style="color: #64748b;">If you did not request this, you can ignore this email.</p>
		</div>
	`;

	return { subject, text, html };
}

function existingAccountEmailContent(origin: string): VerificationEmailContent {
	const subject = 'You already have an Agent Relay account';
	const text = [
		'Someone asked to create an Agent Relay account with this email address, but you already have one.',
		'',
		`Sign in with your passkey: ${origin}`,
		'',
		'If this was not you, you can ignore this email.'
	].join('\n');
	const html = `
		<div style="font-family: system-ui, -apple-system, BlinkMacSystemFont, 'Segoe UI', sans-serif; color: #0f172a;">
			<p>Someone asked to create an Agent Relay account with this email address, but you already have one.</p>
			<p><a href="${origin}">Sign in with your passkey</a></p>
			<p style="color: #64748b;">If this was not you, you can ignore this email.</p>
		</div>
	`;

	return { subject, text, html };
}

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

async function sendVerificationViaCloudflare(input: {
	to: string;
	origin: string;
	content: VerificationEmailContent;
}): Promise<void> {
	await sendViaCloudflare({
		accountId: env.CLOUDFLARE_ACCOUNT_ID!.trim(),
		apiToken: env.CLOUDFLARE_API_TOKEN!.trim(),
		to: input.to,
		from: parseFromAddress(requireFromAddress()),
		subject: input.content.subject,
		html: input.content.html,
		text: input.content.text,
		headers: {
			'X-Agent-Relay-Origin': input.origin
		}
	});
}

async function sendViaSmtp(input: {
	to: string;
	origin: string;
	content: VerificationEmailContent;
}): Promise<void> {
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
		to: input.to,
		subject: input.content.subject,
		text: input.content.text,
		html: input.content.html,
		headers: {
			'X-Agent-Relay-Origin': input.origin
		}
	});
}

function smtpPort(): number {
	const raw = Number(env.SMTP_PORT);
	if (Number.isInteger(raw) && raw > 0) return raw;
	return smtpSecure() ? 465 : 587;
}

function smtpSecure(): boolean {
	if (env.SMTP_SECURE === 'true') return true;
	if (env.SMTP_SECURE === 'false') return false;
	return env.SMTP_PORT === '465';
}

async function deliver(input: {
	to: string;
	origin: string;
	content: VerificationEmailContent;
	consoleMessage: string;
}): Promise<EmailDeliveryResult> {
	const { to, origin, content } = input;

	if (isCloudflareEmailConfigured()) {
		await sendVerificationViaCloudflare({ to, origin, content });
		return { channel: 'cloudflare' };
	}

	if (isSmtpConfigured()) {
		await sendViaSmtp({ to, origin, content });
		return { channel: 'smtp' };
	}

	if (process.env.NODE_ENV === 'production') {
		throw new Error('Email delivery is not configured.');
	}

	console.info(`[email-verification] ${input.consoleMessage}`);
	return { channel: 'console' };
}

export async function sendVerificationEmail(input: {
	to: string;
	code: string;
	origin: string;
}): Promise<EmailDeliveryResult> {
	return deliver({
		to: input.to,
		origin: input.origin,
		content: verificationEmailContent(input.code),
		consoleMessage: `Agent Relay code for ${input.to}: ${input.code} (expires in 15 minutes)`
	});
}

/** Sent instead of a code when the address already has an account. */
export async function sendExistingAccountEmail(input: {
	to: string;
	origin: string;
}): Promise<EmailDeliveryResult> {
	return deliver({
		...input,
		content: existingAccountEmailContent(input.origin),
		consoleMessage: `${input.to} already has an Agent Relay account; no code sent`
	});
}
