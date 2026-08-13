// `pnpm p5:db` — create the schema and load demo data. Idempotent: run it as
// often as you like. Replaces a migration tool plus a separate seed step.
import { applySchema, db, upsertUser } from '../src/lib/db.js';

await applySchema();

const demo = await upsertUser('demo@example.com', 'Demo User', 'demo1234');
const alice = await upsertUser('alice@example.com', 'Alice', 'demo1234');
const bob = await upsertUser('bob@example.com', 'Bob', 'demo1234');

// Wipe demo's tasks so re-running doesn't pile up duplicates.
await db.query('DELETE FROM tasks WHERE created_by = $1', [demo.id]);

const tasks: [string, string | null, string, string, string | null][] = [
  ['Draft the API contract', 'Endpoints, error shape, filters', 'done', demo.id, null],
  ['Build the auth module', 'Login endpoint + bearer middleware', 'done', demo.id, null],
  ['Build the tasks CRUD', 'Filters, pagination, soft delete', 'in_progress', demo.id, null],
  ['Write integration tests', 'Cross-user isolation cases', 'todo', alice.id, '2026-05-15'],
  ['Polish the README', 'Setup walkthrough for a fresh clone', 'todo', bob.id, '2026-05-20'],
];

for (const [title, description, status, assignee, dueDate] of tasks) {
  await db.query(
    `INSERT INTO tasks (title, description, status, created_by, assignee_id, due_date)
     VALUES ($1, $2, $3, $4, $5, $6)`,
    [title, description, status, demo.id, assignee, dueDate],
  );
}

console.log(`Schema applied. Seeded 3 users (password: demo1234) and ${tasks.length} tasks.`);
console.log('Log in as demo@example.com.');

await db.end();
