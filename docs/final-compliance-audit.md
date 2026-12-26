# Krikbuzz Live final compliance audit

**27 December 2026 · Local verification · Base commit c28ac83**

**Release decision — hold public submission.** Local contracts, scoring, delivery recovery, two API processes and the production frontend passed. The intentional KEY_EVENTS policy leaves M6(a) partial. Public HTTPS, WSS, provider quota, real model quality and the evaluator's live-link test remain unverified. No deployment or provider traffic occurred.

[Original statement](../PROBLEM_STATEMENT.md) governs the tables. Paths are relative to `server/src` unless qualified. Tests use `server/tests` and `client/src/tests`. Verification refers to local runs unless a row explicitly says otherwise. "AI" in persisted audit records denotes output from a mock at the generation boundary. The rest of the pipeline used real HTTP, native WebSockets, PostgreSQL, Redis and BullMQ.

## Architecture and mandatory compliance

| Exact requirement | Implementation | Evidence | Status | Remaining limitation |
|---|---|---|---|---|
| Web client (mobile-first) with a live scoreboard, ball-by-ball feed, predictions, leaderboard, fan chat and "Ask the match". | client/src/pages/MatchPage.tsx, components and features | Ten sections at three widths, production Chromium | Implemented and verified | Real devices pending |
| API (auth, matches, predictions, chat, ask) and a WebSocket hub that fans out every ball to every connected fan. | app.ts, routes, websocket/hub.ts and sequence.ts | HTTP probe and fan-out below | Implemented and verified | Public proxy pending |
| A ball simulator (you build it) that drives an always-live demo match with id demo, at least one ball every 3 seconds, looping forever. | simulator/simulator.runner.ts, scheduler.ts, matchLifecycle.service.ts | demo, 16 normal ticks and automatic next run | Implemented and verified | No prolonged outage or endurance test |
| Persistent storage for users, balls, predictions and chat. An LLM for commentary, Q&A and moderation (Gemini, Groq, OpenRouter, Bedrock...). | server/prisma/schema.prisma, services/ai.service.ts, workers | Database round trips and mocked generation | Mock-provider verified | External model quality pending |
| Any. Suggested: Next.js or React, Node (Express or NestJS) or Python (FastAPI) or Java (Spring Boot), Postgres or MongoDB, ws / Socket.IO / native WebSockets, Redis for pub/sub if you scale out. | client/package.json, server/package.json | React, Express, ws, PostgreSQL, Redis. Both builds passed | Implemented and verified | Stack choice is optional |
| M1 Auth and roles: sign up and log in; roles fan and admin enforced on the server. | services/auth.service.ts, middleware/auth.middleware.ts, role.middleware.ts, utils/jwt.ts | Signup and login, bcrypt comparison, expired JWT, database-backed role and admin-only simulation | Implemented and verified | Production bootstrap and secret provisioning pending |
| M2 Live feed: every delivery stored with a sequence number; scoreboard with runs, wickets, overs (legal balls only) and run rate, correct to the ball. | cricket, simulator/delivery.service.ts, services/delivery.serializer.ts, scorecard.service.ts | Full match, independent cumulative totals and cricket tests | Implemented and verified | Demo simulator covers its own supported delivery types |
| M3 Realtime: WebSocket fan-out to every fan of a match within 1 second; a reconnecting client sends its last seq and gets every missed ball, in order, before live ones. | websocket/sequence.ts, rooms.ts, replay.ts, realtime/reconciliation.ts | 50 clients, forced replay overlap and repeated reconnects below | Implemented and verified | Public link still needs the same test |
| M4 Predictions: before each over, fans predict the runs bucket for the next over. Locked when the over starts, one prediction per fan per over, scored after the over (10 for the right bucket, 3 for the next one), live leaderboard. | services/prediction.service.ts, leaderboard.service.ts, tests/predictions | Over lock, three buckets, duplicate races, idempotent settlement, 10/3/0, run isolation and real leaderboard frames | Implemented and verified | Only local load measured |
| M5 Fan chat: realtime chat per match, a rate limit (5 messages per 10 seconds), and AI moderation that blocks abuse (HTTP 422). | routes/chat.routes.ts, services/chat.service.ts, moderation.service.ts, client/src/features/chat | Five accepted, sixth rejected, moderation and outage responses, real chat events, REST recovery and escaped React text | Mock-provider verified | Live moderation accuracy and availability pending |
| M6 AI: (a) one line of AI commentary for every ball, generated from the ball data only and never blocking the live feed; (b) "Ask the match" answers questions like "who is the top scorer?" from your stored data, never inventing a number, and refusing what the data can't answer. | services/commentary.service.ts, matchAssistant.service.ts, simulator/delivery.service.ts, workers/commentary.worker.ts | Real outboxes and worker retries with mock generation. Top scorer, refusal, cache invalidation, fabricated figure rejection | Partially compliant | Ordinary deliveries use deterministic commentary. Provider quality and semantic grounding require live evaluation |
| M7 Product quality: responsive mobile UI, loading, empty and error states, keyboard and screen-reader basics. | client/src/components, pages/MatchPage.tsx, middleware/websocketMiddleware.ts | Browser tab sweep, keyboard, dialog, offline/retry, dashboard, auth and voice tests | Implemented and verified | No physical screen reader certification |
| G1 Scale the WebSocket hub across 2 instances with Redis pub/sub. | realtime/publisher.ts, subscriber.ts, channels.ts, websocket/hub.ts | Two independent Node processes, 680/680 observations | Implemented and verified | One local machine, no public load balancer |
| G2 An AI innings summary with 3 highlights when an innings ends. | services/summaryOutbox.service.ts, summary.service.ts, workers/summary.worker.ts, client/src/components/summary | Two innings plus final persisted, three highlights per innings, retry fallback and WS notifications | Mock-provider verified | External narrative quality pending |
| Push notifications for wickets. | None | Excluded by request | Missing | Optional |
| A PWA that works offline for the scorecard. | client/vite.config.ts, src/pwa, src/features/match/scorecardStore.ts | Production browser restart, IndexedDB, ordered replay. User also confirmed offline use | Implemented and verified | Requires an initial online visit and retained storage |
| Voice "Ask the match". | client/src/components/assistant, client/src/tests/voice.test.tsx | User confirmed voice input. Mock speech tests cover permission failure, editing, one submission and unsupported browsers | User manually verified | Native device and browser support varies |

## Required HTTP and WebSocket contracts

All paths below were exercised over loopback on the built application with a migrated, seeded audit database. Credentials and tokens are omitted. Protected endpoints accept a bearer JWT. Public routes allow guests.

| Exact requirement | Implementation | Evidence | Status | Remaining limitation |
|---|---|---|---|---|
| GET /api/health → { "status": "ok" } | routes/health.routes.ts | 200, exact JSON. /api/ready also returned 200 with both dependencies connected | Implemented and verified | Readiness excludes workers and provider |
| POST /api/auth/signup {email,password,name} and POST /api/auth/login {email,password} → { "token": "...", "user": {...} }. Bearer token auth. | routes/auth.routes.ts, validators/auth.validator.ts | 201 signup, 200 login, exact outer fields. Extra role 400, duplicate 409, bad login 401 | Implemented and verified | Use HTTPS |
| GET /api/matches; GET /api/matches/:id/balls?since=&lt;seq> → { "balls": [...] } every ball after seq. | controllers/match.controller.ts, services/match.service.ts | 200 matches wrapper including demo. 200 balls wrapper, exclusive cursor, negative since 400. Full history verified | Implemented and verified | Large histories require transfer time |
| WebSocket at /ws?matchId=&lt;id>&since=&lt;seq>; every ball is a JSON message with "type": "ball" and an increasing integer "seq". | websocket/hub.ts, sequence.ts | 101 upgrade inferred from opened sockets, JSON ball frames ordered without gaps. Invalid origin 403 test | Implemented and verified | Originless native clients intentionally allowed |
| POST /api/matches/:id/predictions {innings, over, bucket} with bucket 0-5, 6-10 or 11+. | controllers/prediction.controller.ts, validators/prediction.validator.ts | 201 prediction wrapper. No token 401, invalid bucket 400, locked or duplicate 409. All buckets tested | Implemented and verified | Valid window changes as play advances |
| GET /api/matches/:id/leaderboard; POST /api/matches/:id/chat {text}; POST /api/matches/:id/ask {question} → { "answer": "..." }. | controllers/leaderboard.controller.ts, chat.controller.ts, match.controller.ts | 200 leaderboard with matchId, matchRunId and leaderboard. Chat 201 message, 400 invalid, 401 guest, 422 rejected, 429 sixth, 503 provider failure. Ask 200 exact answer, 400 empty, 429 over limit | Mock-provider verified | HTTP and storage verified. Provider output mocked |
| POST /api/matches/:id/simulate is admin only. | routes/match.routes.ts, middleware/role.middleware.ts | 200 ball with empty object, 400 invalid admin payload, 401 missing, invalid or expired token, 403 fan | Implemented and verified | Provision admin separately |

The dashboard uses `POST /api/matches/:id/ai/ask` for additional source, evidence, sequence and cache metadata. The official `/ask` route now returns only the answer. A successful admin request advanced the cursor by one and that same sequence was observed through REST and WebSocket. An authenticated account cannot grant itself admin through signup.

## Evaluation and submission

| Exact requirement | Implementation | Evidence | Status | Remaining limitation |
|---|---|---|---|---|
| Auth and roles · Secure auth, roles on the server · 10 | M1 | JWT, hashing and role probes | Implemented and verified | Private configuration pending |
| Live feed and data model · Sequenced balls, replay, correct scorecard · 12 | M2 | Full match and replay | Implemented and verified | Finite local sample |
| Realtime · Our test: 50 clients on your live link, every ball to every client within 1 s; reconnect replay · 20 | M3 and G1 | Local 50-client results below | Production verification pending | Repeat on the public link |
| Predictions and leaderboard · Locking, scoring, no double predictions · 15 | M4 | Concurrent, locking and settlement tests | Implemented and verified | Verify on deployed proxy |
| Fan chat · Realtime, rate limit, AI moderation · 10 | M5 | Rate limit and mock moderation | Mock-provider verified | Real language evaluation pending |
| AI features · Grounded commentary and answers, guardrails · 18 | M6 and G2 | Structured provider mocks and deterministic answers | Partially compliant | Every-ball quota exception |
| Engineering · Contract tests, unit tests, docs, commits, UX · 15 | tests, README.md, this report and git history | Type checks, builds, tests, manual UX checks | Implemented and verified | Audit edits intentionally uncommitted |
| Bonus · Any bonus feature, working live · +30 | PWA and voice | Two bonuses work locally | Production verification pending | Public HTTPS demonstration required |

The statement gives no separate repository visibility, form, recording or hosting instructions. The requested deadline is **27 December, 11:59 PM IST**. Before submission obtain the public URL, repeat the live evaluation on it, verify the demo and bonuses, and check the organizer's submission channel. No points are claimed.

### Walkthrough

Walkthrough will ask about: how a reconnecting fan gets missed balls, how you stop the AI from inventing stats, and what breaks first at 100,000 fans.

- A socket registers before reading the high-water mark. The server replays persisted balls above the cursor, buffers newer events, deduplicates by sequence and drains in order. Periodic reconciliation covers missed Pub/Sub messages. A slow client gets bounded buffering and a reconnect instruction.
- PostgreSQL supplies facts. Deterministic handlers calculate scores and rankings. Server evidence replaces provider evidence. Qualitative model text is screened for numerical claims. Ambiguous language remains a limitation.
- At 100,000 fans, investigate outbound bandwidth, per-socket memory, slow writers, event-loop delay, Redis subscriber fan-out and database replay bursts first. Bound queues, stagger reconnects, monitor lag and scale API replicas independently. The audit did not test that capacity.

## Verification evidence

### Regression and method

The starting worktree was clean. Baseline was 328 server tests in 29 files and 172 client tests in 11 files, **500 total**. Final was **333 + 173 = 506**, with both TypeScript checks and both production builds passing. The frontend build precached 13 entries, 743.80 KiB. An intermediate backend run spanned a roughly 43-minute local clock discontinuity and had nine failures including transaction and retry timeouts. A full rerun with the same test timeouts passed in 23.63 seconds. The host interruption's cause is undetermined.

All three migrations applied to a new, isolated local database, seeded with two teams, 22 players and one demo. Development records were left intact. The verification harness loaded the compiled server, replaced the provider adapter in memory and cleared the model key. The regular test setup also strips provider credentials. The local harness, browser profiles and npm scratch files are disposable. The regular suites and two smoke commands are repository tests. The two-process, match and Chromium observations below were separate local experiments.

### Realtime measurements

Latency in milliseconds runs from immediately before publishing an already committed delivery through receipt at the local WebSocket client. It excludes database scoring time, internet transit and React rendering. Percentiles are nearest rank. Replay completion measures all missed balls through the old boundary and includes forced overlap. Missing, duplicate and out-of-order columns are separate counts.

| Run | Clients | Expected / observed | Missing | Duplicate | Out of order | Timed samples | Average | p95 | p99 | Maximum |
|---|---:|---:|---:|---:|---:|---:|---:|---:|---:|---:|
| Fan-out, 10 balls | 50 | 500 / 500 | 0 | 0 | 0 | 500 | 7.76 | 14.86 | 15.53 | 15.72 |
| Replay overlap, live timings | 50 | 1500 / 1500 | 0 | 0 | 0 | 1300 | 8.05 | 12.07 | 36.93 | 41.12 |
| Replay completion within that test | 20 returning | 20 / 20 reconnects | 0 | 0 | 0 | 20 | 191.36 | 197.86 | 198.21 | 198.21 |
| Two API instances, live timings | 50 then 30 | 680 / 680 | 0 | 0 | 0 | 655 | 6.06 | 18.53 | 21.86 | 22.21 |

Both `smoke:fanout` and `smoke:reconnect` terminated naturally with zero invalid frames and socket errors. All 20 replay clients buffered ball 21. The reconnect test held replay for 144.53 ms. No fixed delays or forced exits were added to shutdown.

**G1 protocol.** Two independent Node child processes ran the HTTP app and hub on loopback ports 5368 and 5369. They shared PostgreSQL, Redis and one audit prefix. One real simulator owned the match advisory lock. Reconciliation was set to 60 seconds, longer than the 16-tick sample, to avoid mistaking periodic polling for Pub/Sub fan-out. Each client asserted its next integer sequence, and the stored ball count was checked after stopping.

1. Connect 25 fans per process at cursor 244. Deliver five balls to all 50.
2. Disconnect five from A. After three more balls, reconnect those five through B. Receive all 15 missed frames before continuing through tick ten.
3. Stop A and wait for its process to exit. Thirty clients on B keep receiving live ticks. After tick 13 disconnect the same five again for two ticks. Replay ten more frames, then deliver tick 16.
4. Result was 50 × 10 + 30 × 6 = 680 observations, including 25 replayed. All 16 deliveries persisted through sequence 260. A continuously connected client saw 15 interarrival gaps from 1,790 to 2,181 ms at the configured 2,000 ms cadence. The earlier shorter run also passed with 590 observations. These timings apply to the local machine.

### Simulator and AI summaries

The first deliveries came from authorized simulation requests and normal-cadence runs. The same persisted match then continued at an accelerated 170 ms target interval. Some scoring transactions took longer than that artificial target. Only the normal cadence sample above is used for the three-second check. The probe fetched the complete history since zero, compared sequence continuity and independently accumulated total runs, wickets and legal balls after each delivery. It checked overs and run rate against those totals. The cricket suite separately exercises strike changes, wickets, illegal deliveries, boundaries, targets and transitions.

| Demo run | First innings | Chase | Extras by type | Result | Automatic next delivery |
|---|---|---|---|---|---|
| 1, seq 1–238 | Mumbai 162/8, 20.0 | Delhi 164/5, 18.0, target 163 | 8 wides, 2 no-balls | Delhi by 5 wickets | 239, run 2 |
| 2, seq 239–488 | Mumbai 199/7, 20.0 | Delhi 179/5, 20.0, target 200 | 9 wides, 1 no-ball | Mumbai by 20 runs | 489, run 3 |

| Run | Summary | Sequence | Database status | Outbox | Source | Highlights |
|---|---|---:|---|---|---|---:|
| 1 | INNINGS_1 | 128 | COMPLETED | COMPLETED | AI mock | 3 |
| 1 | INNINGS_2 | 238 | COMPLETED | COMPLETED | AI mock | 3 |
| 1 | MATCH | 238 | COMPLETED | COMPLETED | AI mock | 3 |
| 2 | INNINGS_1 | 363 | COMPLETED | COMPLETED | AI mock | 3 |
| 2 | INNINGS_2 | 488 | COMPLETED | COMPLETED | AI mock | 3 |
| 2 | MATCH | 488 | COMPLETED | COMPLETED | AI mock | 3 |

No duplicate or outstanding summaries in that sample. Each accelerated phase received three summary updates. The second received 37 leaderboard updates and 90 commentary updates. Across the first 489 stored deliveries, 178 lines had mock AI source and 311 deterministic source. Recovery through REST after reconnect was checked in the Summary tab. Tests in `tests/summary/pipeline.test.ts` cover duplicate dispatch, worker restart, retained jobs, exhausted retries, malformed highlights and deterministic fallback. The client invalidates summaries after reconnect since summary notifications do not advance the delivery cursor.

### Quota, grounding and development backlog

- The schema defaults and `server/.env.example` select `AI_COMMENTARY_ENABLED=true` and `AI_COMMENTARY_MODE=KEY_EVENTS`. The local file omitted both overrides. Effective settings were verified as true, KEY_EVENTS and 2000 ms. No local credential was printed. Keep the same values in production.
- The producer checks eligibility inside the delivery transaction. Boundaries, wickets, milestones and over or innings endings qualify. OFF creates no jobs, KEY_EVENTS selects events and ALL_EVENTS selects every ball. Changing modes does not cancel existing eligible work. The worker processes durable claims, without independently reclassifying deliveries. Replay only reads persisted data.
- **M6(a) remains partial by design.** Ordinary balls get an immediate, deterministic line. The selected provider quota cannot be treated as verified capacity for every ball. Separate worker concurrency and queue rate limits do not guarantee a daily quota. Monitor waiting age, retry counts, failed jobs and quota responses.
- A read-only development snapshot found **608 QUEUED commentary outbox rows** and **1,072 waiting Redis jobs** on the legacy queue, zero active, delayed, failed or completed at observation. Counts belong to different stores and were not assumed to match. No jobs or development rows were deleted.
- Production uses `production:<REDIS_CHANNEL_PREFIX>` for BullMQ. Development keeps `bull`. Test prefixes are isolated. Set a single fixed ISO UTC `AI_OUTBOX_START_AT` just before the first production delivery and keep it across restarts. Startup rejects missing or future cutoffs. Scans, legacy summary repair and worker checks exclude older work. An isolated production-config probe used `production:audit14b` and excluded all 88 pre-cutoff commentary rows. Never attach production to a development DB or Redis. Use fresh data stores and a unique Pub/Sub prefix, since a cutoff cannot separate later writes in a shared DB.
- The public assistant returned Aarav Mehta with 28 runs from 17 balls in one probe. It refused a weather question. Analytical requests missed, then hit Redis, then missed after a new delivery. The eleventh request returned 429. Evidence comes from the server. Numerical model prose is rejected before caching, including the tested fabricated 999. The lexical check can reject benign wording and cannot guarantee semantic correctness in every language. Chat fails closed on moderation failure. The public ask route currently uses the request IP, so verify client IP handling behind Nginx to avoid a shared quota.

### Browser and accessibility

Production Chromium on loopback used the real API, workers, simulator, PostgreSQL and Redis. The worker controlled the page and Chromium reported zero installability errors. Only 13 static assets were found in Cache Storage. An authenticated-header probe left no API cache entry and a subsequent offline auth fetch failed. The IndexedDB snapshot had no token, password, user ID, email or probe value. The audit did not use real credentials for this cache probe.

The Scorecard tab was unopened until disconnect. The browser showed the amber banner, disabled sign-in and retained both tables after refresh and closing and reopening a persistent profile offline. The simulator advanced independently. From sequence 489 at 1/0, the client reopened one socket, recovered 490–494 and reached 5/0. The saved scorecard matched the backend object. A second consecutive final-build pass recovered 495–499 from 5/0 to 13/0. The earlier run recovered 240–244. One intermediate browser pass timed out waiting for a table. A rerun from the same score with stage logging and the original timeout passed. No definitive cause was established.

All ten sections were visited at widths 1440, 390 and 320 pixels with no horizontal document overflow or page exceptions. Arrow navigation, the responsive More menu, auth dialog and Escape worked. Tests cover loading, empty and error states, labelled buttons, focus, disabled mutations, voice permission and unsupported browsers. User confirmation covers actual speech input and offline use. Native installation, assistive technologies, real speech recognition and cache update behavior across physical devices still need production checks.

## Production architecture and deployment gates

**Suggested single-EC2 Compose topology, planning only.** Terminate TLS at Nginx. Serve static client files there and proxy HTTP and WebSockets to one or two API containers. Use one simulator, one commentary worker and one summary worker. Keep PostgreSQL and Redis on a private network with persistent volumes. The checked-in Compose file starts only PostgreSQL and Redis. No deployment files were added. Two API containers on the same EC2 host do not provide host redundancy.

The resource figures below are estimates for a small demo. Validate them under load. A starting host budget is 2–4 vCPU, 4–8 GiB RAM and monitored persistent storage. Build separately or allow extra memory. Watch disk growth from the continuous simulator. Set limits only after load testing.

**Shared backend configuration B.** From `server/`, install locked dependencies, run `npm run db:generate` and `npm run build` once for the API, simulator and workers. Provide `NODE_ENV=production`, private `DATABASE_URL` and `REDIS_URL`, the HTTPS origin `CLIENT_URL` with no trailing slash, `JWT_SECRET` with at least 32 high-entropy characters, unique `REDIS_CHANNEL_PREFIX` and fixed `AI_OUTBOX_START_AT`. The shared validator applies to all four processes. Use `SIMULATION_MATCH_ID=demo`, `SIMULATION_INTERVAL_MS=2000`, `AI_COMMENTARY_ENABLED=true`, `AI_COMMENTARY_MODE=KEY_EVENTS` and `AI_SUMMARY_ENABLED=true`. Keep all processes consistent. Provider configuration G means server-only `GEMINI_API_KEY` and `GEMINI_MODEL`. The API requires G for moderation and Q&A. Workers need G for actual generation. Never supply G to the Vite build.

| Order and service | Build | Start | Configuration and ports | Dependencies and check | Estimated CPU / memory |
|---|---|---|---|---|---|
| 1. PostgreSQL | postgres:16-alpine image | image default postgres | POSTGRES_DB, POSTGRES_USER, POSTGRES_PASSWORD, internal 5432 | Persistent volume, pg_isready and SQL read | 0.5–1 CPU / 512–1024 MiB |
| 1. Redis | redis:7-alpine image | redis-server with persistent configuration | Internal 6379, private access, credentials in protected config and REDIS_URL | AOF, noeviction, authenticated PING, memory alerts | 0.25 CPU / 256–512 MiB |
| 2. Schema and seed task | B with Prisma CLI and tsx available | npx prisma migrate deploy, then npm run db:seed on a fresh DB | DATABASE_URL, no listener | Healthy PostgreSQL, migration status, one demo and 22 players | Short-lived build task |
| 3. Express API and WebSocket hub | B | npm start | B + G, PORT=5000 per container | Database, Redis, migrations. GET /api/health and /api/ready, real WS probe | 0.5 CPU / 256–512 MiB each |
| 3. Commentary worker | B | npm run start:ai-worker | B + G, no listener. Default concurrency 2, attempts 4 | Database and Redis, worker ready log, outbox age, generated lines and retry counts | 0.25 CPU / 192–384 MiB |
| 3. Summary worker | B | npm run start:summary-worker | B + G, no listener. Default concurrency 1, attempts 3 | Database and Redis, ready log, completed summaries and oldest pending age | 0.25 CPU / 192–384 MiB |
| 4. Simulator | B | npm run start:simulator | B, no listener | Seeded DB, Redis, workers. Confirm one advisory-lock owner and advancing demo sequence | 0.25 CPU / 192–384 MiB |
| 5. React production frontend | client/ npm ci then npm run build | Serve client/dist via Nginx | Same origin defaults /api and /ws, omit VITE overrides. No Node listener | Static assets, active worker, manifest and offline browser probe | Static, shares proxy memory |
| 5. Nginx | Nginx image plus built client | nginx -g 'daemon off;' | TLS certificate, domain, public 80 redirect and 443 | API upstream, HTTP upgrade, HTTP and WSS probes | 0.25 CPU / 64–128 MiB |

### Release checklist

- **Production verification pending.** Provision fresh DB and Redis. Back up data, test restore, restrict ingress to the proxy and protect secrets outside the repository. Run migrations in a single task. Bootstrap the admin only if needed via `npm run db:seed:admin` using temporary ADMIN_NAME, ADMIN_EMAIL and ADMIN_PASSWORD. No default admin password is required.
- **Production verification pending.** Confirm DNS, certificates, exact CORS origin and WebSocket Origin, upgrade headers, idle timeout above the heartbeat and API error responses. The proxy must preserve paths and reject unsolicited forwarding headers. Express currently sees the proxy IP by default. Configure a verified trusted-hop policy before relying on per-client anonymous assistant limits. Do not enable blanket proxy trust.
- **Production verification pending.** Revalidate index.html and sw.js, serve JS and manifest with correct MIME types, keep hashed assets available through updates, exclude /api and /ws from SPA fallback. Workbox waits for user activation, removes obsolete shell entries and leaves IndexedDB intact.
- **Production verification pending.** Confirm provider credentials, model support, live usage limits, measured queue drain, cost controls and moderation behavior under separate authorization. Recheck 50 clients on the public link. Use a different network for the mobile replay test. Rehearse SIGTERM, restarts, DB and Redis recovery with monitoring. HTTP readiness covers DB and Redis. Check workers and inference separately.
- **Partially compliant.** Decide whether to submit the documented KEY_EVENTS exception. No changes to the selected quota policy were made. Historical summaries retain run labels. Large history and leaderboard responses, model semantics, public load and recovery after a prolonged outage remain operational risks.

### Engineering changes and file map

| Files | Responsibility and verification |
|---|---|
| server/src/config/env.ts, server/.env.example, server/src/server.ts | Production origin, JWT placeholder, demo cadence, fixed cutoff and missing provider configuration checks. Production config exercised with a synthetic origin and isolated database. |
| server/src/websocket/hub.ts, server/tests/websocket/hub.test.ts | Reject foreign browser origins with 403 before joining a room. Preserve originless native clients. |
| server/src/queue/aiQueue.ts, server/src/services/summaryOutbox.service.ts | Separate production queue namespace and prevent historical scans and repairs from importing development backlog. |
| server/src/workers/commentary.worker.ts, summary.worker.ts | Check age at consumption. Limit commentary to the committed ball. Substitute verified highlights if an innings narrative has the wrong count. |
| server/src/services/summary.service.ts, server/src/simulator/delivery.service.ts | Request exactly three highlights. Mark completed deterministic lines generated when no job will ever be queued. Scoring arithmetic unchanged. |
| server/src/controllers/match.controller.ts, server/src/services/matchAssistant.service.ts | Exact public answer, grounded evidence, unsupported-question fallback, cache version, numeric checks, summary run identifiers including legacy finals. |
| server/src/controllers/leaderboard.controller.ts, server/tests/predictions/leaderboard.test.ts | Twelve cancelled requests reproduced ERR_STREAM_DESTROYED before headers. Abort cursor work on disconnect. Twelve retests produced no warning and a subsequent request succeeded. Other failures still surface. |
| server/tests/summary/pipeline.test.ts | Public ask contract, numeric rejection, mode selection, highlighted facts, single-ball grounding and run association. |
| client/src/components/summary/MatchSummary.tsx, client/src/pages/MatchPage.tsx, client/src/services/contracts.ts, client/src/tests/summary.test.tsx | Distinguish archived from current summaries after the simulator loops. Preserve existing dashboard and stadium. |
| README.md, docs/final-compliance-audit.md | Setup, Windows preview invocation, deployment gates, process inventory and observed evidence. |

Startup and signal handlers were inspected in server.ts, simulator/simulator.runner.ts and workers/runtime.ts. They manage publisher, subscriber, queues, heartbeat, DB and worker shutdown. The API and simulator already have last-resort shutdown timeouts. Normal smoke runs did not need them. The shared production error handler masks unexpected server messages. Avoid logging payloads, bearer tokens or environment values. No evidence of unhandled rejection appeared in the passing runs. This review does not establish absence under every failure.

### Repeatable commands

Run from the repository root with local PostgreSQL and Redis healthy and `TEST_DATABASE_URL` pointing to a separate migrated database ending in `_test`. Tests use unique Redis prefixes and remove provider credentials. Do not run smoke scripts against the production DB.

```powershell
npm --prefix server run typecheck
npm --prefix client run typecheck
npm --prefix server run build
npm --prefix client run build
Push-Location server
.\node_modules\.bin\vitest.cmd run --maxWorkers=2
Pop-Location
Push-Location client
.\node_modules\.bin\vitest.cmd run --maxWorkers=3
Pop-Location
npm --prefix server run smoke:fanout
npm --prefix server run smoke:reconnect
git diff --check
```

See [README](../README.md) for the production-preview and browser replay procedure. Before any independent local audit, isolate the DB and Redis namespace, disable external provider credentials and use mock generation. The two-instance protocol above uses distinct host ports and just one simulator. No paid service, AWS deployment, reset, Redis flush, push notification, git commit or push was part of this audit.
