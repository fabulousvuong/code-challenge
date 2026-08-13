import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import request from 'supertest';
import { createApp } from '../src/app.js';
import { db, upsertUser } from '../src/lib/db.js';
import { signToken } from '../src/lib/jwt.js';
import { disconnect, setupDb } from './helpers/db.js';

const app = createApp();

let demoId = '';
let demoToken = '';
let otherId = '';
let otherToken = '';

const auth = (token: string) => ({ Authorization: `Bearer ${token}` });

const wipe = () => db.query('DELETE FROM tasks WHERE created_by = ANY($1)', [[demoId, otherId]]);

beforeAll(async () => {
  const demo = await setupDb();
  demoId = demo.id;
  demoToken = signToken({ sub: demo.id, email: demo.email });

  // Second user for the cross-user isolation cases.
  const other = await upsertUser('other-test@example.com', 'Other Test', 'test1234');
  otherId = other.id;
  otherToken = signToken({ sub: other.id, email: other.email });
});

beforeEach(wipe);

afterAll(async () => {
  await wipe();
  await db.query('DELETE FROM users WHERE id = $1', [otherId]);
  await disconnect();
});

const insert = (
  title: string,
  fields: { description?: string | null; status?: string; owner?: string } = {},
) =>
  db
    .query<{ id: string }>(
      `INSERT INTO tasks (title, description, status, created_by)
       VALUES ($1, $2, $3, $4) RETURNING id`,
      [title, fields.description ?? null, fields.status ?? 'todo', fields.owner ?? demoId],
    )
    .then((r) => r.rows[0]!.id);

describe('POST /tasks', () => {
  it('creates a task with a valid body', async () => {
    const res = await request(app)
      .post('/tasks')
      .set(auth(demoToken))
      .send({ title: 'Test task', description: 'A description', status: 'todo' });
    expect(res.status).toBe(201);
    expect(res.body.id).toBeDefined();
    expect(res.body.title).toBe('Test task');
    expect(res.body.status).toBe('todo');
    expect(res.body.created_by).toBe(demoId);
  });

  it('rejects a missing title with 400 VALIDATION_ERROR', async () => {
    const res = await request(app)
      .post('/tasks')
      .set(auth(demoToken))
      .send({ description: 'No title' });
    expect(res.status).toBe(400);
    expect(res.body.error.code).toBe('VALIDATION_ERROR');
  });

  it('rejects an assignee_id that matches no user with 400, not 500', async () => {
    const res = await request(app)
      .post('/tasks')
      .set(auth(demoToken))
      .send({ title: 'Ghost assignee', assignee_id: '00000000-0000-0000-0000-000000000000' });
    expect(res.status).toBe(400);
    expect(res.body.error.code).toBe('VALIDATION_ERROR');
  });

  it('rejects unauthenticated requests', async () => {
    const res = await request(app).post('/tasks').send({ title: 'x' });
    expect(res.status).toBe(401);
  });
});

describe('GET /tasks', () => {
  beforeEach(async () => {
    await insert('Buy milk', { description: 'two litres' });
    await insert('Write code', { description: 'demo task', status: 'in_progress' });
    await insert('Done thing', { status: 'done' });
    await insert('Other user task', { owner: otherId });
  });

  it('lists only my tasks', async () => {
    const res = await request(app).get('/tasks').set(auth(demoToken));
    expect(res.status).toBe(200);
    expect(res.body.data.length).toBe(3);
    expect(res.body.meta.total).toBe(3);
    expect(res.body.data.every((t: { created_by: string }) => t.created_by === demoId)).toBe(true);
  });

  it('filters by status', async () => {
    const res = await request(app).get('/tasks?status=todo').set(auth(demoToken));
    expect(res.status).toBe(200);
    expect(res.body.data.length).toBe(1);
    expect(res.body.data[0].status).toBe('todo');
  });

  it('filters by case-insensitive substring on title and description', async () => {
    const res = await request(app).get('/tasks?q=DEMO').set(auth(demoToken));
    expect(res.status).toBe(200);
    expect(res.body.data.length).toBe(1);
    expect(res.body.data[0].description).toMatch(/demo/i);
  });

  it('paginates with page and pageSize', async () => {
    const res = await request(app).get('/tasks?page=1&pageSize=2').set(auth(demoToken));
    expect(res.status).toBe(200);
    expect(res.body.data.length).toBe(2);
    expect(res.body.meta.total).toBe(3);
    expect(res.body.meta.pageSize).toBe(2);
  });

  it('reports the real total on a page past the end', async () => {
    const res = await request(app).get('/tasks?page=9&pageSize=2').set(auth(demoToken));
    expect(res.status).toBe(200);
    expect(res.body.data.length).toBe(0);
    expect(res.body.meta.total).toBe(3);
  });

  it('rejects an invalid status with 400', async () => {
    const res = await request(app).get('/tasks?status=bogus').set(auth(demoToken));
    expect(res.status).toBe(400);
  });

  it('rejects pageSize > 100 with 400', async () => {
    const res = await request(app).get('/tasks?pageSize=999').set(auth(demoToken));
    expect(res.status).toBe(400);
  });
});

describe('GET /tasks/:id', () => {
  let taskId = '';
  beforeEach(async () => {
    taskId = await insert('find me');
  });

  it('returns the task when owned', async () => {
    const res = await request(app).get(`/tasks/${taskId}`).set(auth(demoToken));
    expect(res.status).toBe(200);
    expect(res.body.id).toBe(taskId);
    expect(res.body.title).toBe('find me');
  });

  it('never leaks deleted_at', async () => {
    const res = await request(app).get(`/tasks/${taskId}`).set(auth(demoToken));
    expect(res.body).not.toHaveProperty('deleted_at');
  });

  it('returns 404 for an unknown id', async () => {
    const res = await request(app)
      .get('/tasks/00000000-0000-0000-0000-000000000000')
      .set(auth(demoToken));
    expect(res.status).toBe(404);
  });

  it("returns 404 for another user's task — no 403 leak", async () => {
    const res = await request(app).get(`/tasks/${taskId}`).set(auth(otherToken));
    expect(res.status).toBe(404);
  });

  it('returns 400, not 500, for a malformed UUID in the path', async () => {
    // Without the Zod param check this reaches Postgres, which rejects it as
    // invalid uuid input syntax and lands in the 500 arm.
    const res = await request(app).get('/tasks/not-a-uuid').set(auth(demoToken));
    expect(res.status).toBe(400);
    expect(res.body.error.code).toBe('VALIDATION_ERROR');
  });
});

describe('PATCH /tasks/:id', () => {
  let taskId = '';
  beforeEach(async () => {
    taskId = await insert('patch me');
  });

  it('updates partial fields and leaves the rest alone', async () => {
    const res = await request(app)
      .patch(`/tasks/${taskId}`)
      .set(auth(demoToken))
      .send({ status: 'done' });
    expect(res.status).toBe(200);
    expect(res.body.status).toBe('done');
    expect(res.body.title).toBe('patch me');
  });

  it('rejects an invalid status with 400', async () => {
    const res = await request(app)
      .patch(`/tasks/${taskId}`)
      .set(auth(demoToken))
      .send({ status: 'bogus' });
    expect(res.status).toBe(400);
  });

  it("returns 404 when patching another user's task", async () => {
    const res = await request(app)
      .patch(`/tasks/${taskId}`)
      .set(auth(otherToken))
      .send({ title: 'hacked' });
    expect(res.status).toBe(404);
  });
});

describe('DELETE /tasks/:id (soft delete)', () => {
  let taskId = '';
  beforeEach(async () => {
    taskId = await insert('delete me');
  });

  it('returns 204 and stamps deleted_at', async () => {
    const res = await request(app).delete(`/tasks/${taskId}`).set(auth(demoToken));
    expect(res.status).toBe(204);

    const { rows } = await db.query<{ deleted_at: Date | null }>(
      'SELECT deleted_at FROM tasks WHERE id = $1',
      [taskId],
    );
    expect(rows[0]!.deleted_at).not.toBeNull();
  });

  it('makes the task invisible to GET', async () => {
    await request(app).delete(`/tasks/${taskId}`).set(auth(demoToken));
    const res = await request(app).get(`/tasks/${taskId}`).set(auth(demoToken));
    expect(res.status).toBe(404);
  });

  it('cannot be resurrected through PATCH', async () => {
    await request(app).delete(`/tasks/${taskId}`).set(auth(demoToken));
    const res = await request(app)
      .patch(`/tasks/${taskId}`)
      .set(auth(demoToken))
      .send({ status: 'done' });
    expect(res.status).toBe(404);
  });

  it('returns 404 on the second delete', async () => {
    await request(app).delete(`/tasks/${taskId}`).set(auth(demoToken));
    const res = await request(app).delete(`/tasks/${taskId}`).set(auth(demoToken));
    expect(res.status).toBe(404);
  });

  it('does not let another user delete it', async () => {
    const res = await request(app).delete(`/tasks/${taskId}`).set(auth(otherToken));
    expect(res.status).toBe(404);
  });

  it('drops the task out of the list', async () => {
    await request(app).delete(`/tasks/${taskId}`).set(auth(demoToken));
    const res = await request(app).get('/tasks').set(auth(demoToken));
    expect(res.status).toBe(200);
    expect(res.body.data.find((t: { id: string }) => t.id === taskId)).toBeUndefined();
  });
});
