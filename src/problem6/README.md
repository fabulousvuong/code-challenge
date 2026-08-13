# Live Scoreboard — module specification

Specification for the scoreboard module on the API server. Written to be handed to a backend team and built. No code here.

## Requirements

1. Website shows a top-10 scoreboard.
2. The board updates live.
3. Users perform an action. Completing it raises their score. What the action _is_ does not matter to this module.
4. Completing the action dispatches an API call that updates the score.
5. Nobody increases a score without authorisation.

Requirement 5 is the whole problem. The other four are a sorted set and a stream.

## The core decision

The obvious API — `POST /score { delta: 1 }` — is unbuildable. Whatever you check, the client is still the one asserting it earned the points, and the client is attacker-controlled.

So invert it. The **server** issues a proof of authorisation, and the client can only hand it back.

1. `POST /actions/start` — server records a pending action and mints a short-lived, single-use **proof token** carrying the delta it authorises.
2. User does the action.
3. `POST /actions/complete` — client returns the proof. Server verifies signature, burns the nonce, applies **its own** delta.

No proof, no points. The delta never travels client→server. Any delta in the request body is ignored.

## Architecture

```mermaid
flowchart LR
  subgraph Edge
    B[Browser]
    CDN[CDN / LB / TLS]
  end

  subgraph App["Application tier — all stateless"]
    GW[API Gateway<br/>JWT verify, rate limit]
    S[Scores Service]
    SSE[SSE Hub]
  end

  subgraph Data
    R[(Redis<br/>ZSET leaderboard:global<br/>action:nonce:*<br/>PUBSUB leaderboard.updates)]
    PG[(Postgres<br/>users, scores, score_events)]
  end

  B <-->|HTTPS + SSE| CDN
  CDN <--> GW
  GW -->|/actions/*| S
  GW -->|/scoreboard| S
  GW -->|/scoreboard/stream| SSE
  S -->|INSERT score_events<br/>UPDATE scores| PG
  S -->|ZINCRBY + PUBLISH| R
  SSE -->|SUBSCRIBE + ZREVRANGE| R
```

| Component      | Job                                            | Scaling                  |
| -------------- | ---------------------------------------------- | ------------------------ |
| API Gateway    | TLS, routing, JWT verify, rate limit           | horizontal               |
| Scores Service | Action lifecycle, increments, audit writes     | horizontal               |
| SSE Hub        | Holds long-lived connections, fans out updates | horizontal               |
| Postgres       | Source of truth                                | vertical + read replicas |
| Redis          | Hot leaderboard, nonces, pub/sub               | Sentinel or Cluster      |

No connection state lives in a process. Scaling is "add replicas". No sticky sessions.

## The proof token

A JWT, HS256, distinct from the user-auth token by `iss`/`aud`/`typ`.

```json
{
  "iss": "scoreboard",
  "aud": "scoreboard",
  "typ": "action_proof",
  "sub": "<user_id>",
  "act": "<pending_action_id>",
  "nonce": "<32 random bytes, base64url>",
  "iat": 1735689600,
  "exp": 1735689900,
  "delta": 1
}
```

`/actions/complete` checks, in order, failing closed at each step:

1. `jwt.verify(token, secret, { algorithms: ['HS256'], issuer, audience })` — kills alg-confusion, forgery, expiry.
2. `typ === 'action_proof'` — a user-auth JWT cannot be replayed as a proof.
3. `sub === req.user.id` — a stolen proof is worthless in someone else's session.
4. `DEL action:nonce:<nonce>` must return `1`. `0` means never issued, already used, or expired.
5. Apply `claim.delta`. Server-side. Always.

`nonce` is independent of `act` on purpose: forging an `act` that happens to match a real row still dies at step 4.

### Happy path

```mermaid
sequenceDiagram
  autonumber
  actor U as User
  participant C as Client
  participant S as Scores Service
  participant DB as Postgres
  participant R as Redis
  participant H as SSE Hub

  U->>C: triggers action
  C->>+S: POST /actions/start (Bearer JWT)
  S->>DB: INSERT score_events_pending
  S->>R: SET action:nonce:{n} EX 300 NX
  S->>S: sign proof_token (exp = now + 5 min)
  S-->>-C: 201 { action_id, proof_token, expires_at, delta }

  Note over U,C: user completes the action

  C->>+S: POST /actions/complete { proof_token }
  S->>S: verify signature, typ, sub
  S->>R: DEL action:nonce:{n}
  Note right of R: returns 1 — key existed
  S->>DB: BEGIN · INSERT score_events · UPDATE scores · COMMIT
  S->>R: ZINCRBY leaderboard:global delta user_id
  S->>R: PUBLISH leaderboard.updates
  S-->>-C: 200 { score, rank, delta_applied }

  R->>H: leaderboard.updates
  H-->>C: SSE leaderboard:update { top_10 }
```

### Replay rejected

```mermaid
sequenceDiagram
  autonumber
  actor A as Attacker
  participant S as Scores Service
  participant R as Redis

  Note over A: holds a valid proof_token
  A->>+S: POST /actions/complete { stolen_token }
  S->>S: signature valid ✓
  S->>S: sub === req.user.id? 401 if not
  S->>R: DEL action:nonce:{n}
  Note right of R: returns 0 — already burned
  S-->>-A: 409 REPLAY_DETECTED
```

### Forgery rejected

A single forged token is a 401. A million of them is someone grinding the secret, and that needs its own answer.

```mermaid
sequenceDiagram
  autonumber
  actor A as Attacker
  participant S as Scores Service
  participant R as Redis

  Note over A: crafts alg:none, or HS256 on a guessed secret
  A->>S: POST /actions/complete { forged_token }
  S->>R: GET authlock:{ip}
  alt already locked out
    S-->>A: 429 TOO_MANY_FAILURES
  else not locked
    S->>S: jwt.verify(..., { algorithms: ['HS256'] }) throws
    S->>R: INCR authfail:{ip} · EXPIRE 300 NX
    alt under threshold
      S-->>A: 401 UNAUTHORIZED
    else threshold crossed
      S->>R: SET authlock:{ip} 1 EX 900
      Note over S: emit SECURITY_PROOF_BRUTE_FORCE
      S-->>A: 429 TOO_MANY_FAILURES
    end
  end
```

**Online guessing: throttle it, because it is free to.** A legitimate client essentially never fails proof verification — it submits a token the server just minted. So the failure counter is not a fairness mechanism like the general rate limit, it is an intrusion signal, and its threshold can be brutal: 10 failed verifications per IP in 5 minutes buys a 15-minute lockout, counted in Redis so every replica shares one view. Keep a parallel counter keyed on `sub` for an attacker rotating IPs through a proxy pool. Lock out on either.

The lockout returns 429 **before** verifying, so a locked-out attacker gets no signal about whether that particular guess was closer, and burns no server CPU. Count only signature and `typ` failures — 409 `REPLAY_DETECTED` and 410 `PROOF_EXPIRED` are normal client behaviour and must not lock anyone out.

**Offline guessing: throttling cannot touch it, so entropy has to.** The real attack is not a million HTTP requests. It is capturing _one_ valid proof token, walking away, and grinding HMAC-SHA256 candidates locally. Hashcat mode 16500 does exactly this, at billions of candidates per second on commodity GPUs, and no rate limit on our side is involved.

Only the secret's entropy decides that race:

- `JWT_SECRET` is **32+ bytes from a CSPRNG**, base64-encoded — never a passphrase, never a product name, never anything a human chose. A human-memorable "secret" falls to a wordlist in minutes regardless of its length. This is the single highest-value control on this page.
- The boot-time check rejects anything under 32 characters. It cannot measure entropy, so it is a floor, not a guarantee. Generation belongs in the provisioning script: `openssl rand -base64 48`.
- Rotate quarterly, and immediately on any suspicion. Rotation caps how long a cracked secret is worth cracking. Verify against both the old and new secret during the overlap window so in-flight proofs survive — see the token rotation drill in [Improvements](#improvements).
- The proof secret is separate from the user-auth secret. Cracking one must not yield the other.

**Alert on the shape, not the count.** A steady trickle of 401s from many IPs is background internet noise. A spike concentrated on one IP, one `sub`, or one 5-minute window is an attack in progress, and it is the last warning you get before the offline attempt you cannot see.

### What this does not stop

The protocol assumes a **non-adversarial action body**. If the action is "watch a 10-second ad" and the machine belongs to the attacker, nothing here stops them automating start → wait → complete at the maximum legal rate.

That is a different class of attack, and it needs a different answer: server-side validation of the work itself, client attestation, or velocity anomaly detection — all in [Improvements](#improvements).

What this design _does_ close, completely, is "forge or replay a single increment". That is the load-bearing ask in the brief. The rest depends on what the action actually is, and this spec is action-agnostic by requirement.

## API

All under `/api/v1/`. JSON. Errors are `{ error: { code, message, details? } }`.

| Code | Meaning                         |
| ---- | ------------------------------- |
| 400  | validation error                |
| 401  | auth required, or proof invalid |
| 409  | replay detected                 |
| 410  | proof expired                   |
| 429  | rate limited                    |
| 503  | Redis or Postgres unreachable   |

### `POST /actions/start`

Auth: Bearer JWT. Rate limit: 60/min per user, 600/min per IP. Not idempotent — each call mints a lifecycle.

Body: `{ action_type: 'quest' | 'ad_view' | 'puzzle' | …, client_metadata?: { referrer?, client_version? } }`

`201 → { action_id, proof_token, expires_at, delta }`

### `POST /actions/complete`

Auth: Bearer JWT **and** the proof token in the body. Idempotent by construction — a replay is a 409, so retrying a failed transport is safe.

Body: `{ proof_token: string }`

`200 → { score, rank, delta_applied }`

410 is deliberately distinct from 409: expired means "start again", replayed means "stop".

Repeated 401s lock the caller out with a 429 — see [Forgery rejected](#forgery-rejected). 409 and 410 do not count toward that; they are normal client behaviour.

### `GET /scoreboard`

Auth optional. Pure read, cacheable 1s at the CDN. 600/min per IP.

`200 → { leaderboard: [{ rank, user_id, username, score }], your_rank?, your_score?, fetched_at }`

`your_*` appear only for authenticated callers.

### `GET /scoreboard/stream`

Server-Sent Events. Auth optional. 5 concurrent connections per IP, 10 per user — a browser uses one.

```
event: leaderboard:snapshot          ← always, on connect
data: { "leaderboard": [...], "fetched_at": "..." }

event: leaderboard:update            ← one per pub/sub message
id: 1735689912.123
data: { "leaderboard": [...], "changed_user_id": "..." }

: heartbeat 1735689945               ← every 25s
```

If Redis pub/sub is down the handshake returns `503 LIVE_UPDATES_UNAVAILABLE` and clients fall back to polling `GET /scoreboard` every 2s.

## Live updates

### Why SSE

One-way server→client is exactly the shape of the problem. SSE is plain HTTP, reconnects itself via `EventSource`, and walks through corporate proxies without an argument.

WebSockets are bidirectional; we have nothing to send upstream. They cost a separate ingress and a more awkward deployment for a capability we would not use. Revisit if the board ever becomes interactive.

Long-polling and plain polling stay as fallbacks.

### Connection lifecycle

```mermaid
sequenceDiagram
  autonumber
  participant C as Client (EventSource)
  participant H as SSE Hub
  participant R as Redis

  C->>+H: GET /scoreboard/stream
  H->>R: ZREVRANGE leaderboard:global 0 9 WITHSCORES
  H-->>C: event: leaderboard:snapshot
  H->>R: SUBSCRIBE leaderboard.updates

  loop on every score change
    R-->>H: pub/sub message
    H-->>C: event: leaderboard:update
  end

  loop every 25s
    H-->>C: : heartbeat
  end

  Note over C: network blip
  C--xH: dropped
  C->>+H: reconnect with Last-Event-ID
  H->>R: XRANGE leaderboard.events
  alt id still in the window
    H-->>C: replay missed events
  else id is stale
    H-->>C: fresh snapshot
  end
```

- **Snapshot first, then deltas.** Every connect opens with a full top-10. No empty first paint, and a client that drops every subsequent delta is still correct after a reconnect.
- **Heartbeat at 25s.** Proxies reap idle TCP at 30. A comment line costs nothing.
- **`Last-Event-ID` resume is best-effort.** The last 60s live in a Redis Stream (`XADD MAXLEN ~ 600`). Anything older gets a fresh snapshot instead. Durably storing every event forever to serve reconnects is unbounded storage for a bounded problem.

### Fanout

```mermaid
flowchart LR
  S[Scores Service<br/>after commit] -->|PUBLISH| R[(Redis pub/sub)]
  R --> H1[SSE Hub #1]
  R --> H2[SSE Hub #2]
  R --> H3[SSE Hub #N]
  H1 --> C1[client A]
  H1 --> C2[client B]
  H2 --> C3[client C]
  H3 --> C4[client D]
```

Redis broadcasts to every Hub, each Hub fans out to its own clients. Any Hub can serve any client, which is why sticky sessions are unnecessary.

The message carries the whole `top_10`, computed once at publish time, so no Hub re-queries Redis on fanout. Trade: ~1 KB per increment on the wire against N Redis round-trips per increment. For an early product the round-trips are the bigger cost. Revisit if the board's payload grows.

## Data

```sql
CREATE TABLE scores (
  user_id    UUID PRIMARY KEY REFERENCES users(id) ON DELETE CASCADE,
  score      BIGINT NOT NULL DEFAULT 0 CHECK (score >= 0),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT now()
);

-- In-flight lifecycles. Mutable working table, not the audit log.
CREATE TABLE score_events_pending (
  id          UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  user_id     UUID NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  action_type TEXT NOT NULL,
  delta       INTEGER NOT NULL CHECK (delta > 0),
  nonce       TEXT NOT NULL UNIQUE,
  expires_at  TIMESTAMPTZ NOT NULL,
  consumed_at TIMESTAMPTZ,
  created_at  TIMESTAMPTZ NOT NULL DEFAULT now()
);

CREATE INDEX ON score_events_pending (user_id, created_at DESC);
CREATE INDEX ON score_events_pending (expires_at) WHERE consumed_at IS NULL;

-- Audit log. Append-only. One row per consumed action.
CREATE TABLE score_events (
  id          UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  user_id     UUID NOT NULL REFERENCES users(id) ON DELETE RESTRICT,
  pending_id  UUID NOT NULL UNIQUE REFERENCES score_events_pending(id),
  action_type TEXT NOT NULL,
  delta       INTEGER NOT NULL CHECK (delta > 0),
  source_ip   INET,
  user_agent  TEXT,
  created_at  TIMESTAMPTZ NOT NULL DEFAULT now()
);

CREATE INDEX ON score_events (user_id, created_at DESC);
CREATE INDEX ON score_events (action_type, created_at DESC);
```

- `score` is `BIGINT`. `INTEGER` overflows at 2.1 billion, and leaderboards run for years.
- `score >= 0` catches a negative delta introduced by a bug before it corrupts the board.
- `pending_id` is `UNIQUE`. If the application-layer replay check ever fails, the database still refuses the second write. Two independent defences, not one.
- `ON DELETE RESTRICT` on the audit log's `user_id`: deleting a user has to be a deliberate act that deals with their history first.
- A background job sweeps expired pending rows hourly and drops them after 30 days.

### Redis

| Key                    | Type                  | TTL   | Purpose                                           |
| ---------------------- | --------------------- | ----- | ------------------------------------------------- |
| `leaderboard:global`   | ZSET                  | none  | The hot board. Member = `user_id`, score = score. |
| `action:nonce:<nonce>` | string                | 5 min | One-shot proof nonce.                             |
| `leaderboard.updates`  | pub/sub               | —     | Fanout to Hubs.                                   |
| `leaderboard.events`   | stream, `MAXLEN ~600` | ~60s  | Replay window for SSE reconnects.                 |

A sorted set is not a convenient approximation here, it is the exact data structure:

- `ZINCRBY` — atomic increment, O(log N).
- `ZREVRANGE 0 9 WITHSCORES` — the top 10, O(log N + 10).
- `ZREVRANK` — the caller's own rank, O(log N).

At 10⁶ users the ZSET is roughly 60 MB. One instance.

### Coherency

Redis is updated after the Postgres commit. If the Redis write fails the request still returns 200 — the score is durable, only the cache is stale.

A reconciliation job runs every 5 minutes: read the top 1000 from `scores`, `ZADD GT` any drift back into Redis. Persistent drift raises `OPS_LEADERBOARD_DRIFT`.

## Threats

| Threat                            | Mitigation                                                                                                                                           |
| --------------------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------- |
| Increment with no action          | No such endpoint. `/actions/complete` demands a proof.                                                                                               |
| Forged proof                      | HS256, `algorithms` allowlist on verify.                                                                                                             |
| Online brute force of the secret  | 10 failed verifications per IP or per `sub` in 5 min → 15-min lockout, 429 before verify. Counter in Redis, shared across replicas.                  |
| Offline brute force of the secret | 32+ bytes of CSPRNG entropy, never a passphrase. Rate limiting is irrelevant here — entropy is the only control. Quarterly rotation caps the payoff. |
| Replayed proof                    | One-shot Redis nonce. Second use → 409. Plus the `UNIQUE(pending_id)` backstop.                                                                      |
| Proof used in another session     | `sub === req.user.id`.                                                                                                                               |
| Auth JWT passed off as a proof    | `typ === 'action_proof'`.                                                                                                                            |
| Double-spend race                 | `UPDATE … SET score = score + $1`, `ZINCRBY` and nonce `DEL` are each atomic.                                                                        |
| Inflated delta                    | Server issues the delta. Request-body deltas are ignored.                                                                                            |
| Velocity abuse                    | Per-user rate limit on `/actions/start`, plus anomaly detection (below).                                                                             |
| SSE connection flooding           | 5 concurrent per IP, 10 per user.                                                                                                                    |
| SQL injection                     | Parameterised queries. Zod at the boundary.                                                                                                          |
| Audit tampering                   | `score_events` is append-only; UPDATE/DELETE grants restricted to a service role.                                                                    |
| Pub/sub forgery                   | Redis ACL — only the Scores Service may PUBLISH.                                                                                                     |
| Admin abuse                       | Admin adjustments write `score_events` with `action_type='admin_adjust'`. Direct DB UPDATE is not granted to anyone.                                 |
| Weak secret                       | Boot-time check refuses to start below 32 chars. A floor, not a guarantee — provisioning generates it, humans never do.                              |

## Failure modes

**Redis down.** `/actions/start` returns 503 — no nonce means no safe proof. `/scoreboard` falls back to reading Postgres directly (slower, correct). SSE handshakes return 503 and clients drop to polling. Scores stay durable throughout.

**Postgres down.** Everything that writes returns 503. The board keeps serving from Redis, read-only and correct as of the last commit.

**Pub/sub message lost.** Redis pub/sub is fire-and-forget, so this happens. The 25s heartbeat and the snapshot-on-reconnect make it self-healing, and a client that misses an update is at most one poll interval stale.

**Retry after a timeout.** Safe. The nonce burns exactly once, so the second attempt gets a 409 rather than a second increment.

**Clock skew.** Proof `exp` is 5 minutes, checked server-side against the server's own clock. Client clocks are never consulted. Keep app servers on NTP; skew beyond a minute triggers an alert.

## Operations

**Metrics** — action start/complete rates, complete-failure rate split by cause (`REPLAY_DETECTED`, `PROOF_EXPIRED`, `UNAUTHORIZED`), failed-verification counter grouped by IP and by `sub`, lockouts issued, p50/p99 on both action endpoints, open SSE connections, pub/sub publish→client-delivery latency, Redis/Postgres drift count.

**Alerts worth waking someone for** — `SECURITY_PROOF_BRUTE_FORCE` on any lockout (a legitimate client never fails verification, so one lockout is already an anomaly), `REPLAY_DETECTED` rate above baseline (someone is probing), complete-endpoint 5xx above 1%, SSE connection count collapsing to zero (fanout is dead and nobody has noticed), leaderboard drift persisting across two reconciliation runs.

**Logging** — one structured line per completed action with `user_id`, `action_id`, `delta`, source IP. Never log the proof token. Failed verifications log the reason code, not the token.

**Rollback** — the module is additive. Disabling it means turning off `/actions/*` at the gateway; the board keeps serving reads. No schema migration needs reversing.

## Improvements

Ranked by what actually moves the needle.

1. **Server-side action validation.** The real fix for automated legitimate-looking actions. Where the action has a verifiable outcome — a quiz answer, a chess move, a completed level — the server should validate the work, not just the lifecycle. This is the one item that closes the remaining attack class, and it is per-action-type work.
2. **Anomaly detection on score velocity.** Baseline each user's rate, alarm on outliers, shadow-ban rather than hard-block so the attacker doesn't learn the threshold.
3. **Per-action delta caps.** A cheap ceiling on blast radius if the delta logic is ever compromised.
4. **Client integrity attestation.** App Attest / Play Integrity for native clients. Raises the cost of automation; not available on the web.
5. **Idempotency keys on `/actions/start`.** `/complete` is already idempotent. `/start` isn't, so a retried request mints a second lifecycle. Harmless today, ugly at scale.
6. **Durable pub/sub via Redis Streams.** Replace fire-and-forget with consumer groups if lost updates ever stop being self-healing.
7. **Multi-leaderboard support.** `leaderboard:{scope}` — weekly, per-region, per-game-mode. The key layout already anticipates it.
8. **Sharded leaderboards.** Only past ~10⁷ users, where the ZSET stops fitting one instance comfortably.
9. **WebSocket upgrade path.** Only if the board becomes interactive. Today it would be complexity with no return.
10. **Event stream for analytics.** Mirror `score_events` to the warehouse instead of letting analysts query the OLTP box.
11. **Score history retention policy.** Decide before the audit table grows past what anyone wants to pay for.
12. **Token rotation drill.** Rotating `JWT_SECRET` invalidates in-flight proofs. Dual-secret verification during the rotation window makes it a non-event. Practise it before you need it.

## Open questions for the product team

- Is `delta` fixed per `action_type`, or does it vary by user tier, streak, or time of day? The token carries it either way — the question is who computes it.
- Does the top-10 need ties broken deterministically? A ZSET orders equal scores lexicographically by member, which is stable but arbitrary. Ordering by "who got there first" needs a composite score.
- How long do actions stay claimable? 5 minutes is a guess. The right number depends on how long the slowest real action takes.
- Does the board ever reset — seasons, weekly cycles? That decision changes the key layout, not the protocol.
