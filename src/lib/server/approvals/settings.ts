import type { JsonObject } from '../db';
import { getDb } from '../db-connection';
import { ensureSchema } from '../db-schema-check';

export type ApprovalSettings = {
	encryptedRules: JsonObject | null;
	/** Changes with every save, so one tab cannot overwrite the rules of another. */
	rulesVersion: string | null;
	/** Ask for a passkey before every email too. Payments always do. */
	signEmails: boolean;
};

export async function getApprovalSettings(userId: string): Promise<ApprovalSettings> {
	await ensureSchema();
	const [row] = await getDb()<
		Array<{ encrypted_rules: JsonObject | null; version: string; sign_emails: boolean }>
	>`
		SELECT encrypted_rules, md5(encrypted_rules::text) AS version, sign_emails
		FROM approval_settings
		WHERE user_id = ${userId}
	`;
	return {
		encryptedRules: row?.encrypted_rules ?? null,
		rulesVersion: row?.version ?? null,
		signEmails: row?.sign_emails ?? false
	};
}

export async function saveSignEmails(userId: string, signEmails: boolean): Promise<void> {
	await ensureSchema();
	await getDb()`
		INSERT INTO approval_settings (user_id, sign_emails)
		VALUES (${userId}, ${signEmails})
		ON CONFLICT (user_id) DO UPDATE SET sign_emails = EXCLUDED.sign_emails, updated_at = NOW()
	`;
}

/** False when the rules changed since `expectedVersion` was read. */
export async function saveApprovalRules(
	userId: string,
	encryptedRules: JsonObject,
	expectedVersion: string | null
): Promise<boolean> {
	await ensureSchema();
	const db = getDb();
	const rows = await db`
		INSERT INTO approval_settings AS a (user_id, encrypted_rules)
		VALUES (${userId}, ${db.json(encryptedRules)})
		ON CONFLICT (user_id) DO UPDATE
		SET encrypted_rules = EXCLUDED.encrypted_rules, updated_at = NOW()
		WHERE md5(a.encrypted_rules::text) IS NOT DISTINCT FROM ${expectedVersion}
		RETURNING user_id
	`;
	return rows.length > 0;
}
