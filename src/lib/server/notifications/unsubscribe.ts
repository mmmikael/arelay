import { createSignedValue, verifySignedValue } from '$lib/server/session';

export type UnsubscribeKind = 'approvals' | 'daily' | 'updates';

type UnsubscribeToken = { purpose: 'unsubscribe'; userId: string; kind: UnsubscribeKind };

/** Works without signing in, and can only turn one kind of email off. */
export function createUnsubscribeToken(userId: string, kind: UnsubscribeKind): string {
	return createSignedValue({ purpose: 'unsubscribe', userId, kind } satisfies UnsubscribeToken);
}

export function readUnsubscribeToken(
	value: string | null | undefined
): Pick<UnsubscribeToken, 'userId' | 'kind'> | null {
	const token = verifySignedValue<Partial<UnsubscribeToken>>(value ?? undefined);
	if (token?.purpose !== 'unsubscribe' || typeof token.userId !== 'string') return null;
	if (token.kind !== 'approvals' && token.kind !== 'daily' && token.kind !== 'updates') return null;
	return { userId: token.userId, kind: token.kind };
}
