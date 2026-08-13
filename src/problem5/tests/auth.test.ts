import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import request from 'supertest';
import jwt from 'jsonwebtoken';
import { createApp } from '../src/app.js';
import { DEMO_PASSWORD, disconnect, setupDb } from './helpers/db.js';

const app = createApp();

beforeAll(setupDb);
afterAll(disconnect);

describe('POST /auth/login', () => {
  it('returns a JWT for correct credentials', async () => {
    const res = await request(app)
      .post('/auth/login')
      .send({ email: 'demo@example.com', password: DEMO_PASSWORD });
    expect(res.status).toBe(200);
    expect(typeof res.body.token).toBe('string');
    expect(res.body.user.email).toBe('demo@example.com');
    expect(res.body.user.name).toBe('Demo User');
  });

  it('never returns the password hash', async () => {
    const res = await request(app)
      .post('/auth/login')
      .send({ email: 'demo@example.com', password: DEMO_PASSWORD });
    expect(JSON.stringify(res.body)).not.toMatch(/scrypt\$/);
  });

  it('rejects a wrong password with a generic 401', async () => {
    const res = await request(app)
      .post('/auth/login')
      .send({ email: 'demo@example.com', password: 'wrong-password' });
    expect(res.status).toBe(401);
    expect(res.body.error.code).toBe('INVALID_CREDENTIALS');
    expect(res.body.error.message).toMatch(/invalid email or password/i);
  });

  it('rejects an unknown email with the identical 401 — no existence oracle', async () => {
    const res = await request(app)
      .post('/auth/login')
      .send({ email: 'nobody@example.com', password: DEMO_PASSWORD });
    expect(res.status).toBe(401);
    expect(res.body.error.code).toBe('INVALID_CREDENTIALS');
    expect(res.body.error.message).toMatch(/invalid email or password/i);
  });

  it('rejects a malformed body with 400', async () => {
    const res = await request(app).post('/auth/login').send({ email: 'not-an-email' });
    expect(res.status).toBe(400);
    expect(res.body.error.code).toBe('VALIDATION_ERROR');
  });
});

describe('bearer gate on /tasks', () => {
  it('401s with no Authorization header', async () => {
    const res = await request(app).get('/tasks');
    expect(res.status).toBe(401);
    expect(res.body.error.code).toBe('UNAUTHORIZED');
  });

  it('401s with a malformed Authorization header', async () => {
    const res = await request(app).get('/tasks').set('Authorization', 'NotBearer xxx');
    expect(res.status).toBe(401);
  });

  it('401s with a structurally invalid token', async () => {
    const res = await request(app).get('/tasks').set('Authorization', 'Bearer not-a-real-token');
    expect(res.status).toBe(401);
  });

  it('401s for a JWT signed with a different secret', async () => {
    const forged = jwt.sign(
      { sub: 'whoever', email: 'demo@example.com' },
      'a-completely-unrelated-secret-of-sufficient-length-for-zod-32+',
      { algorithm: 'HS256', expiresIn: '1h' },
    );
    const res = await request(app).get('/tasks').set('Authorization', `Bearer ${forged}`);
    expect(res.status).toBe(401);
  });

  it('401s for an expired JWT', async () => {
    // Real secret, real signature, exp in the past — the age check is what
    // rejects it.
    const expired = jwt.sign(
      { sub: 'whoever', email: 'demo@example.com' },
      process.env['JWT_SECRET']!,
      { algorithm: 'HS256', expiresIn: '-1h' },
    );
    const res = await request(app).get('/tasks').set('Authorization', `Bearer ${expired}`);
    expect(res.status).toBe(401);
  });

  it('401s for a token with alg:none', async () => {
    // verifyToken pins algorithms to HS256, so an unsigned token claiming
    // alg:none can't walk in.
    const unsigned = jwt.sign({ sub: 'whoever', email: 'demo@example.com' }, '', {
      algorithm: 'none',
    });
    const res = await request(app).get('/tasks').set('Authorization', `Bearer ${unsigned}`);
    expect(res.status).toBe(401);
  });
});
