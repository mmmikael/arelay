import { randomUUID } from 'node:crypto';
import { getDb } from './db-connection';

/**
 * Database tests run only when TEST_DB_URL points at a migrated throwaway database:
 *   TEST_DB_URL=postgres://... npx vitest run db.test
 */
export const TEST_DB_URL = process.env.TEST_DB_URL;

export async function createTestUser(email = `${randomUUID()}@example.test`): Promise<string> {
	const id = randomUUID();
	await getDb()`INSERT INTO users (id, email) VALUES (${id}, ${email})`;
	return id;
}

export const envelope = (ciphertext = 'c2VjcmV0') => ({
	v: 1,
	alg: 'P-256-ECDH-A256GCM',
	epk: { kty: 'EC', crv: 'P-256', x: 'x', y: 'y' },
	iv: 'iv',
	ciphertext
});
