import { decryptString, type EncryptedEnvelope } from '$lib/e2ee';
import type { JsonObject } from '$lib/server/db';

type RuleBase = {
	id: string;
	/** Null means any agent. */
	agentTokenId: string | null;
};
export type SpendRule = RuleBase & {
	kind: 'spend';
	payee: string;
	/** Three lowercase letters. */
	currency: string;
	maxAmountMinor: number;
	/** For everything paid to this payee in the last 24 hours, by rule or by hand. */
	dailyMaxMinor: number;
};
export type EmailRule = RuleBase & {
	kind: 'email';
	/** Every To, Cc and Bcc address must be one of these. */
	recipients: string[];
};
export type ApprovalRule = SpendRule | EmailRule;

export type SpendAction = {
	kind: 'spend';
	agentTokenId: string | null;
	payee: string;
	currency: string;
	amountMinor: number;
};
export type EmailAction = {
	kind: 'email';
	agentTokenId: string | null;
	recipients: string[];
};

const isText = (value: unknown): value is string => typeof value === 'string' && value !== '';
const isAmount = (value: unknown): value is number =>
	Number.isSafeInteger(value) && Number(value) > 0;

export const normalizeAddress = (address: string) => address.trim().toLowerCase();

/** Drops anything it does not understand: an unknown rule must never match. */
export function parseRules(json: string): ApprovalRule[] {
	const value: unknown = JSON.parse(json);
	const list = (value as { rules?: unknown } | null)?.rules;
	if (!Array.isArray(list)) return [];
	return list.filter((rule): rule is ApprovalRule => {
		if (!rule || !isText(rule.id)) return false;
		if (rule.agentTokenId !== null && !isText(rule.agentTokenId)) return false;
		if (rule.kind === 'email') {
			return (
				Array.isArray(rule.recipients) &&
				rule.recipients.length > 0 &&
				rule.recipients.every(isText)
			);
		}
		return (
			rule.kind === 'spend' &&
			isText(rule.payee) &&
			/^[a-z]{3}$/.test(rule.currency) &&
			isAmount(rule.maxAmountMinor) &&
			isAmount(rule.dailyMaxMinor)
		);
	});
}

export async function decryptRules(
	encrypted: JsonObject | null,
	privateKey: CryptoKey
): Promise<ApprovalRule[]> {
	if (!encrypted) return [];
	return parseRules(await decryptString(encrypted as unknown as EncryptedEnvelope, privateKey));
}

/**
 * Checks actions one after another. A match counts towards the daily total at once, so
 * many small payments cannot pass together. Payees and addresses match in full, never in part.
 */
export class RuleChecker {
	#spent: SpendAction[];

	constructor(
		private readonly rules: ApprovalRule[],
		/** Payments approved in the last 24 hours. */
		recent: SpendAction[]
	) {
		this.#spent = [...recent];
	}

	claim(action: SpendAction | EmailAction): boolean {
		if (!this.rules.some((rule) => this.#matches(rule, action))) return false;
		if (action.kind === 'spend') this.#spent.push(action);
		return true;
	}

	#matches(rule: ApprovalRule, action: SpendAction | EmailAction): boolean {
		if (rule.agentTokenId !== null && rule.agentTokenId !== action.agentTokenId) return false;
		if (rule.kind === 'email') {
			if (action.kind !== 'email' || !action.recipients.length) return false;
			const allowed = new Set(rule.recipients.map(normalizeAddress));
			return action.recipients.every((recipient) => allowed.has(normalizeAddress(recipient)));
		}
		if (action.kind !== 'spend' || !isAmount(action.amountMinor)) return false;
		const samePayee = (other: SpendAction) =>
			other.payee === rule.payee && other.currency === rule.currency;
		if (!samePayee(action) || action.amountMinor > rule.maxAmountMinor) return false;
		const today = this.#spent
			.filter(samePayee)
			.reduce((total, { amountMinor }) => total + amountMinor, 0);
		return today + action.amountMinor <= rule.dailyMaxMinor;
	}
}
