// One pg pool per process. Every query in the app goes through it.
import { readFileSync } from 'node:fs';
import pg from 'pg';
import { env } from './env.js';
import { hashPassword } from './password.js';

export const db = new pg.Pool({ connectionString: env.DATABASE_URL });

// schema.sql is resolved next to this code, not from cwd, so the seed script,
// the tests and the server all find it no matter where they were launched.
// It is idempotent, which is why applying it is cheap enough to just do.
export const applySchema = (): Promise<unknown> =>
  db.query(readFileSync(new URL('../../db/schema.sql', import.meta.url), 'utf8'));

export async function upsertUser(
  email: string,
  name: string,
  password: string,
): Promise<{ id: string; email: string }> {
  const { rows } = await db.query<{ id: string; email: string }>(
    `INSERT INTO users (email, name, password_hash)
     VALUES ($1, $2, $3)
     ON CONFLICT (email) DO UPDATE
       SET name = EXCLUDED.name, password_hash = EXCLUDED.password_hash, updated_at = now()
     RETURNING id, email`,
    [email, name, await hashPassword(password)],
  );
  return rows[0]!;
}
