# 99Tech Code Challenge — backend

Answers to the backend track. One folder per problem.

| #   | Problem                | Folder                           |
| --- | ---------------------- | -------------------------------- |
| 4   | Three ways to sum to n | [`src/problem4`](./src/problem4) |
| 5   | A Crude Server         | [`src/problem5`](./src/problem5) |
| 6   | Architecture           | [`src/problem6`](./src/problem6) |

Each folder has its own README covering that problem's design, trade-offs and how to run it.

## Stack

TypeScript on Node 22. Vitest for tests.

- **Problem 4** — pure functions, no runtime dependencies.
- **Problem 5** — Express 5, Postgres 16, raw SQL, JWT, Zod. No ORM.
- **Problem 6** — specification only. Markdown and Mermaid, no code.

Five runtime dependencies across the whole repo, and nothing that needs a native compiler.

## Running the server

```bash
make dev
```

Docker is the only prerequisite. That brings up Postgres and the API together on http://localhost:4000, applies the schema, seeds demo data, and hot-reloads on any edit under `src/`.

|              |                                            |
| ------------ | ------------------------------------------ |
| `make dev`   | Postgres + API, hot reload                 |
| `make down`  | Stop everything                            |
| `make db`    | Re-apply schema and demo data              |
| `make logs`  | Follow the API log                         |
| `make build` | Production image (`code-challenge:latest`) |

## Running the tests

Tests run on the host, so this part needs Node 22+ and pnpm 11 (`corepack enable pnpm`).

```bash
pnpm install
pnpm test                  # everything
pnpm test src/problem4     # one problem
pnpm typecheck
pnpm format
```

Problem 5's tests need Postgres reachable on `localhost:55432` — either leave `make dev` running or `docker compose up -d db`.

Full detail on the server is in [its README](./src/problem5/README.md).
