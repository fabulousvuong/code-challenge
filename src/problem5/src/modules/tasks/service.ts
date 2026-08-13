import { db } from '../../lib/db.js';
import { AppError } from '../../lib/errors.js';
import type { CreateTaskInput, ListTasksQuery, UpdateTaskInput } from './schema.js';

// The DB columns are already the wire shape, so there is no mapper layer.
// Listing them explicitly also keeps password-style mistakes impossible:
// deleted_at never leaves the service.
const COLS =
  'id, title, description, status, due_date, assignee_id, created_by, created_at, updated_at';

export interface Task {
  id: string;
  title: string;
  description: string | null;
  status: 'todo' | 'in_progress' | 'done';
  due_date: Date | null;
  assignee_id: string | null;
  created_by: string;
  created_at: Date;
  updated_at: Date;
}

// Pushes a value onto the bind array and hands back its placeholder. Values
// never touch the SQL string — only `$1`, `$2`, … ever get concatenated.
const binder = (params: unknown[]) => (value: unknown) => `$${params.push(value)}`;

export async function createTask(userId: string, input: CreateTaskInput): Promise<Task> {
  const { rows } = await db.query<Task>(
    `INSERT INTO tasks (title, description, status, due_date, assignee_id, created_by)
     VALUES ($1, $2, $3, $4, $5, $6)
     RETURNING ${COLS}`,
    [
      input.title,
      input.description ?? null,
      input.status ?? 'todo',
      input.due_date ?? null,
      input.assignee_id ?? null,
      userId,
    ],
  );
  return rows[0]!;
}

export async function listTasks(
  userId: string,
  query: ListTasksQuery,
): Promise<{ data: Task[]; meta: { page: number; pageSize: number; total: number } }> {
  const params: unknown[] = [];
  const p = binder(params);

  // `deleted_at IS NULL AND created_by = …` is the definition of "a task you
  // can see". It is written once, here, and every read path below reuses it.
  const where = ['deleted_at IS NULL', `created_by = ${p(userId)}`];

  if (query.status) where.push(`status = ${p(query.status)}`);
  if (query.assigneeId) where.push(`assignee_id = ${p(query.assigneeId)}`);
  if (query.dueBefore) where.push(`due_date <= ${p(query.dueBefore)}`);
  if (query.dueAfter) where.push(`due_date >= ${p(query.dueAfter)}`);
  if (query.q) {
    const term = p(`%${query.q}%`);
    where.push(`(title ILIKE ${term} OR description ILIKE ${term})`);
  }

  const clause = `WHERE ${where.join(' AND ')}`;
  const filterParams = [...params]; // count query stops here — no LIMIT/OFFSET.
  const limit = p(query.pageSize);
  const offset = p((query.page - 1) * query.pageSize);

  const [list, count] = await Promise.all([
    db.query<Task>(
      `SELECT ${COLS} FROM tasks ${clause} ORDER BY created_at DESC LIMIT ${limit} OFFSET ${offset}`,
      params,
    ),
    db.query<{ total: number }>(`SELECT COUNT(*)::int AS total FROM tasks ${clause}`, filterParams),
  ]);

  return {
    data: list.rows,
    meta: { page: query.page, pageSize: query.pageSize, total: count.rows[0]!.total },
  };
}

// Unknown id and someone else's id return the same 404 on purpose. A 403 for
// "exists, not yours" would let an attacker enumerate id space.
export async function getTask(userId: string, id: string): Promise<Task> {
  const { rows } = await db.query<Task>(
    `SELECT ${COLS} FROM tasks WHERE id = $1 AND created_by = $2 AND deleted_at IS NULL`,
    [id, userId],
  );
  if (!rows[0]) throw AppError.notFound('Task not found');
  return rows[0];
}

export async function updateTask(
  userId: string,
  id: string,
  input: UpdateTaskInput,
): Promise<Task> {
  const params: unknown[] = [];
  const p = binder(params);
  const sets = ['updated_at = now()'];

  if (input.title !== undefined) sets.push(`title = ${p(input.title)}`);
  if (input.description !== undefined) sets.push(`description = ${p(input.description ?? null)}`);
  if (input.status !== undefined) sets.push(`status = ${p(input.status)}`);
  if (input.due_date !== undefined) sets.push(`due_date = ${p(input.due_date ?? null)}`);
  if (input.assignee_id !== undefined) sets.push(`assignee_id = ${p(input.assignee_id ?? null)}`);

  // One statement: the ownership + not-deleted predicate is the WHERE clause,
  // and RETURNING hands back the new row. No read-then-write window for a
  // concurrent DELETE to slip through.
  const { rows } = await db.query<Task>(
    `UPDATE tasks SET ${sets.join(', ')}
     WHERE id = ${p(id)} AND created_by = ${p(userId)} AND deleted_at IS NULL
     RETURNING ${COLS}`,
    params,
  );
  if (!rows[0]) throw AppError.notFound('Task not found');
  return rows[0];
}

export async function deleteTask(userId: string, id: string): Promise<void> {
  const { rowCount } = await db.query(
    `UPDATE tasks SET deleted_at = now(), updated_at = now()
     WHERE id = $1 AND created_by = $2 AND deleted_at IS NULL`,
    [id, userId],
  );
  if (!rowCount) throw AppError.notFound('Task not found');
}
