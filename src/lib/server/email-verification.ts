import { createHmac, randomBytes, randomInt } from 'node:crypto';
import { env } from '$env/dynamic/private';
import {
	sendSystemEmail,
	type EmailDeliveryResult,
	type SystemEmailContent
} from '$lib/server/mailer';

export const EMAIL_VERIFICATION_MAX_AGE_MS = 15 * 60 * 1000;

export type { EmailDeliveryResult };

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

function verificationEmailContent(code: string): SystemEmailContent {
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

function existingAccountEmailContent(origin: string): SystemEmailContent {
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

export async function sendVerificationEmail(input: {
	to: string;
	code: string;
	origin: string;
}): Promise<EmailDeliveryResult> {
	return sendSystemEmail({
		to: input.to,
		origin: input.origin,
		content: verificationEmailContent(input.code),
		consoleMessage: `[email-verification] Agent Relay code for ${input.to}: ${input.code} (expires in 15 minutes)`
	});
}

/** Sent instead of a code when the address already has an account. */
export async function sendExistingAccountEmail(input: {
	to: string;
	origin: string;
}): Promise<EmailDeliveryResult> {
	return sendSystemEmail({
		...input,
		content: existingAccountEmailContent(input.origin),
		consoleMessage: `[email-verification] ${input.to} already has an Agent Relay account; no code sent`
	});
}
