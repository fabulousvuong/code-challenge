// Tests bring their own schema and their own users, so `pnpm test` needs
// nothing but a running Postgres — no separate migrate/seed step to forget.
import { applySchema, db, upsertUser } from '../../src/lib/db.js';

export const DEMO_PASSWORD = 'demo1234';

export async function setupDb() {
  await applySchema();
  return upsertUser('demo@example.com', 'Demo User', DEMO_PASSWORD);
}

export const disconnect = () => db.end();
