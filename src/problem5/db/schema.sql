-- Tasks CRUD schema. Idempotent — safe to run on every boot or test run.
-- Replaces a migration tool: one file, one truth, no generated client.

CREATE TABLE IF NOT EXISTS users (
  id            UUID        PRIMARY KEY DEFAULT gen_random_uuid(),
  email         TEXT        NOT NULL UNIQUE,
  name          TEXT        NOT NULL,
  password_hash TEXT        NOT NULL,
  created_at    TIMESTAMPTZ NOT NULL DEFAULT now(),
  updated_at    TIMESTAMPTZ NOT NULL DEFAULT now()
);

CREATE TABLE IF NOT EXISTS tasks (
  id          UUID        PRIMARY KEY DEFAULT gen_random_uuid(),
  title       TEXT        NOT NULL,
  description TEXT,
  -- CHECK beats a PG enum: same guarantee, no ALTER TYPE dance to add a value.
  status      TEXT        NOT NULL DEFAULT 'todo'
                          CHECK (status IN ('todo', 'in_progress', 'done')),
  due_date    TIMESTAMPTZ,
  assignee_id UUID        REFERENCES users (id) ON DELETE SET NULL,
  created_by  UUID        NOT NULL REFERENCES users (id) ON DELETE CASCADE,
  created_at  TIMESTAMPTZ NOT NULL DEFAULT now(),
  updated_at  TIMESTAMPTZ NOT NULL DEFAULT now(),
  deleted_at  TIMESTAMPTZ
);

-- The one index every list query hits. Partial (soft-deleted rows never enter
-- it) and ordered by created_at DESC, so LIST is an index-only range scan with
-- no sort step.
CREATE INDEX IF NOT EXISTS tasks_owner_active_idx
  ON tasks (created_by, created_at DESC) WHERE deleted_at IS NULL;

-- Secondary filters from GET /tasks.
CREATE INDEX IF NOT EXISTS tasks_status_idx   ON tasks (status)      WHERE deleted_at IS NULL;
CREATE INDEX IF NOT EXISTS tasks_due_date_idx ON tasks (due_date)    WHERE deleted_at IS NULL;
CREATE INDEX IF NOT EXISTS tasks_assignee_idx ON tasks (assignee_id) WHERE deleted_at IS NULL;
