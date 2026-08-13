# Problem 5. Tests and typecheck stay in package.json — they belong to the
# toolchain, these belong to the app.
.PHONY: dev down db build logs

# Postgres + API with hot reload. The only command a fresh clone needs.
dev:
	docker compose up --build

down:
	docker compose down

# Re-apply schema and demo data to the running stack.
db:
	docker compose exec api pnpm exec tsx src/problem5/db/setup.ts

logs:
	docker compose logs -f api

# Production image: compiled JS, runtime dependencies only, no TypeScript.
build:
	docker build --target prod -t code-challenge:latest .
