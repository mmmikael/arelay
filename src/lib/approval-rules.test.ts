import { describe, expect, it } from 'vitest';
import { parseRules, RuleChecker, type ApprovalRule, type SpendAction } from './approval-rules';

const spendRule: ApprovalRule = {
	id: '1',
	kind: 'spend',
	agentTokenId: null,
	payee: 'Vercel',
	currency: 'usd',
	maxAmountMinor: 2000,
	dailyMaxMinor: 5000
};
const emailRule: ApprovalRule = {
	id: '2',
	kind: 'email',
	agentTokenId: 'claude',
	recipients: ['team@example.com', 'Boss@example.com']
};
const pay = (change: Partial<SpendAction> = {}): SpendAction => ({
	kind: 'spend',
	agentTokenId: 'claude',
	payee: 'Vercel',
	currency: 'usd',
	amountMinor: 2000,
	...change
});
const mail = (recipients: string[], agentTokenId: string | null = 'claude') => ({
	kind: 'email' as const,
	recipients,
	agentTokenId
});
const claims = (action: Parameters<RuleChecker['claim']>[0], recent: SpendAction[] = []) =>
	new RuleChecker([spendRule, emailRule], recent).claim(action);

describe('RuleChecker', () => {
	it('matches an exact payee and currency up to the limit', () => {
		expect(claims(pay())).toBe(true);
		expect(claims(pay({ amountMinor: 2001 }))).toBe(false);
		expect(claims(pay({ currency: 'eur' }))).toBe(false);
		for (const payee of ['Vercel Inc', 'vercel', 'Vercel ', 'Not Vercel', '']) {
			expect(claims(pay({ payee })), payee).toBe(false);
		}
		for (const amountMinor of [0, -5, 10.5, Number.NaN]) {
			expect(claims(pay({ amountMinor })), String(amountMinor)).toBe(false);
		}
	});

	it('stops at the daily total, counting this batch and everything already paid', () => {
		const checker = new RuleChecker([spendRule], [pay({ amountMinor: 1500 })]);
		expect([1, 2].map(() => checker.claim(pay({ amountMinor: 1500 })))).toEqual([true, true]);
		expect(checker.claim(pay({ amountMinor: 501 }))).toBe(false);
		expect(checker.claim(pay({ amountMinor: 500 }))).toBe(true);
		// Other payees and currencies have their own totals.
		expect(claims(pay(), [pay({ payee: 'Other', amountMinor: 9000 })])).toBe(true);
	});

	it('needs every recipient on the list, and the right agent', () => {
		expect(claims(mail(['team@example.com', 'boss@EXAMPLE.com']))).toBe(true);
		expect(claims(mail(['team@example.com', 'stranger@example.com']))).toBe(false);
		expect(claims(mail(['team@example.com, stranger@example.com']))).toBe(false);
		expect(claims(mail([]))).toBe(false);
		expect(claims(mail(['team@example.com'], 'other'))).toBe(false);
		expect(claims(mail(['team@example.com'], null))).toBe(false);
	});
});

describe('parseRules', () => {
	it('keeps valid rules and drops everything else', () => {
		const rules = [
			spendRule,
			emailRule,
			{ ...spendRule, dailyMaxMinor: undefined },
			{ ...spendRule, currency: 'USD' },
			{ ...spendRule, maxAmountMinor: '2000' },
			{ ...emailRule, recipients: [] },
			{ ...emailRule, agentTokenId: undefined },
			{ ...emailRule, kind: 'anything' },
			null
		];
		expect(parseRules(JSON.stringify({ v: 1, rules }))).toEqual([spendRule, emailRule]);
		expect(parseRules('null')).toEqual([]);
	});
});
