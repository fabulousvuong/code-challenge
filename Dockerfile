# syntax=docker/dockerfile:1

FROM node:22-alpine AS base
ENV PNPM_HOME=/pnpm PATH=/pnpm:$PATH
RUN corepack enable
WORKDIR /app
# Manifests only, so a source edit doesn't invalidate the install layer.
COPY package.json pnpm-lock.yaml pnpm-workspace.yaml ./

FROM base AS deps
RUN pnpm install --frozen-lockfile

# ── dev ────────────────────────────────────────────────────────────────
# Source is bind-mounted at run time (see docker-compose.yml), so nothing is
# COPYed here — the image would only go stale. Applies the schema first
# because it is idempotent and a fresh clone has no tables.
FROM deps AS dev
CMD ["sh", "-c", "pnpm exec tsx src/problem5/db/setup.ts && pnpm exec tsx watch src/problem5/src/server.ts"]

# ── build ──────────────────────────────────────────────────────────────
# schema.sql is read at runtime relative to the compiled db.js, so it has to
# land in dist alongside it. tsc only emits .ts.
FROM deps AS build
COPY tsconfig.json tsconfig.build.json ./
COPY src ./src
RUN pnpm build && cp src/problem5/db/schema.sql dist/problem5/db/schema.sql

# ── prod ───────────────────────────────────────────────────────────────
# Runtime dependencies and compiled JS. No TypeScript, no tsx, no source.
FROM base AS prod
ENV NODE_ENV=production
# Drop npm and pnpm once the install is done. Neither runs in production, and
# npm in particular is a large dependency tree sitting in the runtime image
# purely as attack surface. `node dist/...` needs neither.
RUN pnpm install --frozen-lockfile --prod \
 && rm -rf /usr/local/lib/node_modules/npm /usr/local/bin/npm /usr/local/bin/npx /pnpm
COPY --from=build /app/dist ./dist
USER node
EXPOSE 4000
CMD ["node", "dist/problem5/src/server.js"]
