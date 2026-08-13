# Problem 5 — A Crude Server

REST API for a **Tasks** resource. Create, list-with-filters, get, update, delete.

Express 5 · TypeScript · Postgres 16 · raw SQL · JWT · Zod.

No ORM. Five runtime dependencies. Nothing in the tree needs a compiler, so `pnpm install` takes seconds on a cold machine.

## Why no ORM

The brief asks for CRUD against a simple database. An ORM buys migrations, a generated client and a query builder. This app has two tables and nine queries. Against that, the ORM costs a codegen step, a schema DSL to learn, a generated client to keep in sync, and a translation layer between the shape in the DB and the shape on the wire.

Dropping it removed a build step and roughly half the moving parts:

| Gone                                 | Replaced by                                    |
| ------------------------------------ | ---------------------------------------------- |
| Prisma schema DSL + migration engine | one idempotent [`schema.sql`](./db/schema.sql) |
| `prisma generate` before every run   | nothing                                        |
| `snake_case` ↔ `camelCase` mapper    | the columns are already the wire shape         |
| `updateMany` then re-`findUnique`    | one `UPDATE … RETURNING`                       |
| 4 database npm scripts               | `make db`                                      |

Every value still goes in as a bind parameter. The query builders in [`service.ts`](./src/modules/tasks/service.ts) concatenate `$1`, `$2`, … into the SQL and never the values themselves.

## Setup

```bash
make dev
```

That is the whole thing. Docker is the only prerequisite. It starts Postgres, waits for it to pass its healthcheck, applies the schema, seeds demo data, and starts the API on http://localhost:4000 with hot reload — edit anything under `src/` and the container restarts itself.

No `.env` needed to get going: Compose falls back to a throwaway `JWT_SECRET` for local dev. If you do have a `.env`, Compose picks your value up instead.

Three seeded users, all with password `demo1234`: `demo@example.com` (owns 5 tasks), `alice@example.com` and `bob@example.com` (assignees, so the assignee filter has something to find).

|              |                                                     |
| ------------ | --------------------------------------------------- |
| `make dev`   | Postgres + API, hot reload. Ctrl-C to stop.         |
| `make down`  | Stop everything.                                    |
| `make db`    | Re-apply schema and demo data to the running stack. |
| `make logs`  | Follow the API log.                                 |
| `make build` | Production image — compiled JS, runtime deps only.  |

The seed runs on every `make dev`, which resets the demo user's tasks. That's deliberate: dev boots into a known state rather than whatever the last session left behind.

### Production image

`make build` produces `code-challenge:latest` from the `prod` stage: `tsc` output plus the five runtime dependencies. No TypeScript, no tsx, no source, no dev dependencies. npm and pnpm are deleted once the install finishes — `node dist/…` needs neither, and an unused package manager in a runtime image is attack surface with no upside. Runs as the `node` user.

```bash
make build
docker run --rm -p 4000:4000 \
  -e DATABASE_URL=postgresql://user:pass@host:5432/db \
  -e JWT_SECRET="$(openssl rand -base64 48)" \
  code-challenge:latest
```

It does not apply the schema on boot — a production process should not be migrating its own database. Run `node dist/problem5/db/setup.js` as a deliberate step.

## Walking the API

```bash
curl localhost:4000/healthz

TOKEN=$(curl -s -X POST localhost:4000/auth/login \
  -H 'content-type: application/json' \
  -d '{"email":"demo@example.com","password":"demo1234"}' | jq -r .token)

curl -s localhost:4000/tasks -H "Authorization: Bearer $TOKEN" | jq '.meta'
curl -s "localhost:4000/tasks?status=todo&q=readme" -H "Authorization: Bearer $TOKEN" | jq '.data[].title'

ID=$(curl -s -X POST localhost:4000/tasks \
  -H "Authorization: Bearer $TOKEN" -H 'content-type: application/json' \
  -d '{"title":"Demo task","status":"todo"}' | jq -r .id)

curl -s -X PATCH localhost:4000/tasks/$ID \
  -H "Authorization: Bearer $TOKEN" -H 'content-type: application/json' \
  -d '{"status":"done"}' | jq

curl -i -X DELETE localhost:4000/tasks/$ID -H "Authorization: Bearer $TOKEN"
curl -s localhost:4000/tasks/$ID -H "Authorization: Bearer $TOKEN" | jq   # 404
```

## API

Everything under `/tasks` needs `Authorization: Bearer <jwt>`. Every error is `{ error: { code, message, details? } }`.

### `POST /auth/login`

|      |                                                                                                  |
| ---- | ------------------------------------------------------------------------------------------------ |
| Body | `{ "email": string, "password": string }`                                                        |
| 200  | `{ token, user: { id, email, name } }`                                                           |
| 400  | `VALIDATION_ERROR`                                                                               |
| 401  | `INVALID_CREDENTIALS` — identical body and identical timing for wrong password and unknown email |

### `GET /tasks`

|       |                                                                                                          |
| ----- | -------------------------------------------------------------------------------------------------------- |
| Query | `status`, `q`, `dueBefore`, `dueAfter`, `assigneeId`, `page` (default 1), `pageSize` (1–100, default 20) |
| 200   | `{ data: Task[], meta: { page, pageSize, total } }`                                                      |
| 400   | unknown status, `pageSize` over 100, unparseable date                                                    |

`q` is a case-insensitive substring match across `title` and `description`, capped at 200 chars. Date filters take anything `Date.parse` understands, with or without a time component.

> A leading-wildcard `ILIKE` can't use a b-tree index, so `q` is a scan of the caller's own tasks. Fine at this scale. At real volume: a `pg_trgm` GIN index on `lower(title)`/`lower(description)`, or `tsvector` full-text search.

### `POST /tasks`

Body: `title` (required), `description?`, `status?` (`todo` | `in_progress` | `done`), `due_date?`, `assignee_id?`. Returns `201` and the task. `400` on a bad body, including an `assignee_id` that matches no user.

### `GET /tasks/:id`

`200` if you own it and it isn't deleted. Otherwise `404`.

### `PATCH /tasks/:id`

Partial update, same fields as create. `200`, `400`, or `404`.

### `DELETE /tasks/:id`

Soft delete. `204`. Already-deleted returns `404`.

### `GET /healthz`

`200 { ok: true }`.

## Tests

Tests run on the host against the containerised Postgres, which Compose publishes on `localhost:55432`.

```bash
docker compose up -d db       # or leave `make dev` running
pnpm install
pnpm test                     # 63 cases across all three problems
pnpm test src/problem5        # 36 cases
```

The Problem 5 tests apply the schema and create their own users in `beforeAll`. Postgres has to be running; nothing else. There is no migrate-then-seed step to forget, and no state left behind between runs.

```
 ✓ src/problem5/tests/tasks.test.ts  (25 tests)  597ms
 ✓ src/problem5/tests/auth.test.ts   (11 tests)  427ms
 ✓ src/problem4/sumToN.test.ts       (27 tests)    5ms

 Test Files  3 passed (3)
      Tests  63 passed (63)
```

What they cover: the CRUD happy path end to end against real Postgres; every filter plus pagination; cross-user isolation on every read and write path; the full soft-delete story (get, patch, delete and list all stop seeing the row); login timing and message parity; and the bearer gate against missing, malformed, forged, expired and `alg:none` tokens.

## Decisions worth arguing with

**Cross-user access is a 404, never a 403.** Every read carries `WHERE id = $1 AND created_by = $2 AND deleted_at IS NULL`. "Doesn't exist" and "isn't yours" are indistinguishable from outside. A 403 would confirm the id is real and hand an attacker an oracle to walk id space with.

**Writes are one statement.** `updateTask` and `deleteTask` each issue a single `UPDATE … WHERE <owned and not deleted> RETURNING`. No read-then-write pair, so a concurrent DELETE has no window in which to let a PATCH land on a dead row. `RETURNING` also means the new row comes back without a second query.

**Soft delete has one definition.** `deleted_at IS NULL` appears in the `WHERE` of every read, and `COLS` — the projection every query selects — deliberately omits `deleted_at`. A new endpoint that forgot the filter would stand out; one that leaked the column can't.

**Login costs the same whether or not you exist.** No user found still runs a full scrypt verify against a dummy hash. Identical message, identical status, identical wall time.

**Passwords use `node:crypto` scrypt, not bcrypt.** scrypt is memory-hard, in the standard library, and OWASP-sanctioned. bcrypt is a native module: a compiler on the install path and a postinstall script, for no security gain. Hashes are stored `scrypt$<salt>$<key>` so the scheme tag makes a future algorithm change a per-row migration instead of a big bang.

**Bad config kills the process at boot.** [`lib/env.ts`](./src/lib/env.ts) parses `process.env` through Zod and exits non-zero on anything missing or weak — `JWT_SECRET` under 32 chars included. A misconfigured server never reaches `listen()`.

**Status is a `CHECK`, not a Postgres enum.** Same guarantee. Adding a value later is one `ALTER TABLE` instead of the `ALTER TYPE` dance.

**One partial index carries the list query.** `(created_by, created_at DESC) WHERE deleted_at IS NULL` matches the filter _and_ the sort, so `GET /tasks` is a range scan with no sort step, and soft-deleted rows never enter the index at all.

**Express 5 removed the `asyncHandler` wrapper.** It forwards rejected handler promises to the error middleware itself. On Express 4 that file existed only to stop an `async` route from becoming an unhandled rejection.

## Out of scope

|                                                    | Why                                                                                                                           |
| -------------------------------------------------- | ----------------------------------------------------------------------------------------------------------------------------- |
| Register endpoint                                  | Brief asks for CRUD. Login against the seed is enough to demonstrate ownership.                                               |
| Refresh tokens, password reset, email verification | Not asked. Each is its own security design.                                                                                   |
| Rate limiting on `/auth/login`                     | Not asked. Production needs it.                                                                                               |
| Schema migration on prod boot                      | `make dev` seeds because dev wants a known state. Production migrates as a deliberate step, not as a side effect of starting. |
| Live updates                                       | That's Problem 6.                                                                                                             |
| Undelete endpoint                                  | The column is there. Surfacing it is a product decision.                                                                      |
