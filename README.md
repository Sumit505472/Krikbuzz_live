# Krikbuzz Live

[Live Demo](https://kriklive.duckdns.org) · [Architecture](ARCHITECTURE.md) · [API Health](https://kriklive.duckdns.org/api/health) · [Deployment Guide](docs/deployment.md) · [Original Problem Statement](PROBLEM_STATEMENT.md)

Krikbuzz Live simulates a T20 match, scores each delivery and streams it to a mobile-first dashboard. Fans can predict the next over, compete on a leaderboard, chat and ask questions about the match by text or voice. Gemini can enhance commentary and write summaries. The last saved scorecard remains available offline.

**[Sumit Kumar Pathak](https://github.com/Sumit505472)** · [Source repository](https://github.com/Sumit505472/Krikbuzz_live) · Match ID `demo`

## 1. Application preview

![Desktop match centre with live score, commentary and predictions](docs/screenshots/ui-desktop.png)

<details>
<summary>Mobile, analytics, assistant, offline scorecard and voice</summary>

| Mobile dashboard | Voice input |
|---|---|
| <img src="docs/screenshots/ui-mobile.png" width="260" alt="Mobile dashboard"> | <img src="docs/screenshots/voice-mobile.png" width="260" alt="Mobile voice controls"> |

![Match analytics](docs/screenshots/ui-analytics.png)
![Ask the Match](docs/screenshots/ui-assistant.png)
![Saved scorecard with offline indicator](docs/screenshots/pwa-offline.png)

</details>

## 2. Quick evaluation guide

1. Open the [live match](https://kriklive.duckdns.org). Watch **Live** for automatic deliveries about two seconds apart. Compare the scorecard with the feed. A wide increases the score without advancing the legal ball count.
2. Create a fan account or sign in. Pick an open **next over** bucket before the first delivery. Once six legal balls have been bowled, compare your prediction history with the leaderboard. Exact picks earn 10 points, adjacent picks 3 and misses 0.
3. Open **Fan Chat** in two windows. Send a message from the signed-in window. A guest can read approved messages.
4. Ask **Assistant** “Who is the top scorer?” and check the evidence against the scorecard. Try an unrelated question to see the refusal. On a supported browser, allow microphone access, dictate a question, edit the transcript and submit. Playback is optional.
5. Load **Scorecard** online and wait for the service worker to take control. In browser developer tools, select **Offline**, then reload. Check the saved time. Restore the network after several balls and watch the score catch up. Inspect the WebSocket query and successive `ball` frames to verify replay.

## 3. Test logins

There is no documented shared public login. Test fixtures use isolated records. Signup always creates a fan.

| Role | Login email | Password or access | Permissions |
|---|---|---|---|
| Guest | None | Open the demo | Scores, chat history, standings, analytics, summaries and questions |
| Fan | Your signup email | Choose your own password | Guest access plus predictions, personal standings and posting chat |
| Admin | Fresh local email | Initialize privately below | Authenticated actions plus the simulation endpoint |

<details>
<summary>Initialize a local administrator after setup</summary>

Use a local database only. The seed leaves an existing admin unchanged and refuses to promote an existing fan. Choose at least eight characters and at most 72 UTF-8 bytes. Run from the repository root.

**PowerShell**

```powershell
$env:ADMIN_NAME = Read-Host "Name"
$env:ADMIN_EMAIL = Read-Host "Email"
$env:ADMIN_PASSWORD = [System.Net.NetworkCredential]::new('', (Read-Host "Password" -AsSecureString)).Password
try { npm --prefix server run db:seed:admin }
finally { Remove-Item Env:ADMIN_NAME, Env:ADMIN_EMAIL, Env:ADMIN_PASSWORD }
```

**Linux/macOS (Bash)**

```bash
(
  read -rp 'Name ' ADMIN_NAME
  read -rp 'Email ' ADMIN_EMAIL
  read -rsp 'Password ' ADMIN_PASSWORD
  echo
  export ADMIN_NAME ADMIN_EMAIL ADMIN_PASSWORD
  npm --prefix server run db:seed:admin
)
```

Sign in with that email and password. An authorized `POST /api/matches/demo/simulate` adds a real delivery to the local match.

</details>

## 4. Feature status

| Challenge item | Status | Scope and evidence |
|---|---|---|
| M1 Authentication and roles | Locally verified | Signup, login, JWT and server-side admin check |
| M2 Live feed and scoring | Locally verified | Sequenced deliveries, extras, wickets, legal overs and run rate |
| M3 Real-time delivery and reconnect | Locally verified | 50-client fan-out and ordered replay. Public latency remains unmeasured |
| M4 Predictions and leaderboard | Locally verified | First-ball lock, one pick per over, settlement and live ranks |
| M5 Chat and moderation | Mock-provider verified | Five messages per ten seconds, abuse rejection and provider outage |
| M6 Commentary and Ask | **Partially compliant** | Grounded answers and immediate commentary. Deployed Gemini generation covers selected events |
| M7 Product quality | Locally verified | Responsive layouts, loading, empty and error states, keyboard controls and labels. No full assistive technology audit |
| G1 Redis scaling | Locally verified | Two API processes on one machine |
| G2 AI innings summaries | Mock-provider verified | Three highlights per innings plus a final summary |
| Bonus · Voice Ask the Match | Manually verified | Developer confirmed voice input on a supported browser |
| Bonus · Offline PWA scorecard | Manually verified | Developer confirmation and local Chromium offline recovery |
| Bonus · Wicket push notifications | Not implemented | No push subscription or notification delivery |

**Additional enhancements** include run progression, over comparisons, key events and heuristic win probability. These are separate from the official bonuses.

## 5. Technology stack

| Layer | Implementation |
|---|---|
| Frontend | React 19, TypeScript, Vite, React Router, Tailwind CSS, Lucide, Visx |
| State | Redux Toolkit and RTK Query |
| Backend | Node.js, Express 5, TypeScript, Zod |
| Database and ORM | PostgreSQL 16, Prisma 7, pg |
| Real-time | Browser WebSocket and server `ws` |
| Cache and Pub/Sub | Redis 7, ioredis |
| Background jobs | BullMQ and PostgreSQL outboxes |
| AI | Gemini via `@google/genai` |
| Authentication | bcrypt, JWT |
| Testing | Vitest, Supertest, jsdom, fake-indexeddb, WebSocket smoke scripts |
| Deployment | EC2, Docker Compose, Nginx, Let's Encrypt |
| Offline | vite-plugin-pwa, Workbox, IndexedDB |

## 6. Local development setup

Install Git, Node.js 22.13 or newer on the 22.x line, npm and Docker with Compose v2. The locked test dependencies require a newer Node version than Vite alone. Start Docker. Run commands from the repository root unless shown otherwise. The client and server have separate lockfiles.

```sh
git clone https://github.com/Sumit505472/Krikbuzz_live.git
cd Krikbuzz_live
npm --prefix server ci
npm --prefix client ci
```

Copy the templates once on a fresh clone.

```powershell
# Windows PowerShell
Copy-Item .env.example .env
Copy-Item server/.env.example server/.env
Copy-Item client/.env.example client/.env
```

```bash
# Linux / macOS
cp .env.example .env
cp server/.env.example server/.env
cp client/.env.example client/.env
```

Generate a private `JWT_SECRET` with the following command and put its output in `server/.env`. Keep database credentials consistent between the root file and both server database URLs. Use separate secrets for deployment.

```sh
node -e "console.log(require('node:crypto').randomBytes(32).toString('hex'))"
docker compose up -d --wait postgres redis
npm --prefix server run db:generate
cd server
npx prisma migrate deploy
npm run db:seed
cd ..
```

The seed initializes teams, players and `demo`. Repeating it preserves existing scores. PostgreSQL listens locally on 5433 and Redis on 6379.

**Without Gemini**, leave the key and model blank, set `AI_COMMENTARY_ENABLED=false` and `AI_SUMMARY_ENABLED=false` in `server/.env`, and keep the summary worker running for deterministic summaries. Live scoring, predictions, factual answers and offline access still work. Chat submission fails closed with 503. Model analysis and generated prose are unavailable.

**With Gemini**, set `GEMINI_API_KEY` and a structured-output-capable `GEMINI_MODEL` on the server, enable both generation flags and restart the processes. Requests can consume provider quota.

Run each line in a separate terminal. Start just one simulator. The commentary worker is optional when commentary generation is off.

```sh
npm --prefix server run dev
npm --prefix server run dev:ai-worker
npm --prefix server run dev:summary-worker
npm --prefix server run dev:simulator
npm --prefix client run dev
```

Open [localhost:5173](http://localhost:5173). Check [API readiness](http://localhost:5000/api/ready) for both dependencies. The socket uses `ws://localhost:5000/ws`.

<details>
<summary>Test the production PWA locally on port 4173</summary>

Vite development mode disables the service worker. Stop the development API and restart it for the preview origin. Leave the simulator running.

```powershell
# PowerShell, API terminal
$env:CLIENT_URL = 'http://localhost:4173'
npm --prefix server run dev
```

```bash
# Bash, API terminal
CLIENT_URL=http://localhost:4173 npm --prefix server run dev
```

In another terminal use the local Vite executable directly. Keep `client/.env` pointing to the local API and socket for this build.

```sh
cd client
npm run build
node node_modules/vite/bin/vite.js preview --port 4173 --strictPort
```

Open [localhost:4173](http://localhost:4173) and repeat the offline check above. Close the API terminal before returning to the default development origin.

</details>

## 7. Environment variables and .env.example

[Root Compose](.env.example) · [Server](server/.env.example) · [Client](client/.env.example) · [Production](.env.production.example)

Only public endpoints belong in `VITE_*`. Production builds omit the local overrides and derive `/api` and `ws://` or `wss://` from the page origin.

<details>
<summary>Variable reference and example settings</summary>

| Variable | Purpose | Required | Example or default |
|---|---|---|---|
| `NODE_ENV`, `PORT`, `CLIENT_URL` | Mode, API port, allowed origin | Defaults locally | development, 5000, http://localhost:5173 |
| `VITE_API_URL`, `VITE_WS_URL` | Local client overrides | Optional | http://localhost:5000/api, ws://localhost:5000/ws |
| `POSTGRES_USER`, `POSTGRES_DB`, `POSTGRES_PASSWORD` | Compose database initialization | Yes | krikbuzz, krikbuzz, `<private>` |
| `POSTGRES_PORT`, `REDIS_PORT` | Local host ports | Optional | 5433, 6379 |
| `DATABASE_URL`, `TEST_DATABASE_URL` | Prisma and isolated tests | Runtime, tests respectively | postgresql://USER:PASSWORD@localhost:5433/krikbuzz and separate krikbuzz_test |
| `REDIS_URL`, `REDIS_CHANNEL_PREFIX` | Connection and event namespace | URL required | redis://localhost:6379, krikbuzz |
| `JWT_SECRET`, `JWT_EXPIRES_IN_SECONDS` | Signing and lifetime | Secret required | `<random 32+ characters>`, 86400 |
| `ADMIN_NAME`, `ADMIN_EMAIL`, `ADMIN_PASSWORD` | Admin seed only | For bootstrap | Private prompt |
| `GEMINI_API_KEY`, `GEMINI_MODEL`, `GEMINI_TIMEOUT_MS` | Provider and deadline | Key/model for AI and production Compose | `<key>`, `<model>`, 8000 |
| `AI_COMMENTARY_ENABLED`, `AI_COMMENTARY_MODE` | Enhancement policy | Optional | true, KEY_EVENTS |
| `AI_COMMENTARY_CONCURRENT_JOBS`, `AI_COMMENTARY_RETRY_ATTEMPTS` | Parallelism and attempts | Optional | 2, 4 |
| `AI_COMMENTARY_QUEUE_MAX_WAITING`, `AI_COMMENTARY_QUEUE_RATE_LIMIT` | Backlog and jobs per second | Optional | 5000, 10 |
| `AI_SUMMARY_ENABLED`, `AI_SUMMARY_TIMEOUT_MS` | Generation and deadline | Optional | true, 12000 |
| `AI_SUMMARY_CONCURRENT_JOBS`, `AI_SUMMARY_RETRY_ATTEMPTS` | Parallelism and attempts | Optional | 1, 3 |
| `AI_ASK_CACHE_TTL_SECONDS`, `AI_ASK_RATE_LIMIT_MAX`, `AI_ASK_RATE_LIMIT_WINDOW_MS` | Cache and request budget | Optional | 30, 10, 60000 |
| `WS_HEARTBEAT_INTERVAL_MS`, `WS_RECONCILE_INTERVAL_MS`, `WS_REPLAY_BATCH_SIZE` | Liveness, repair and paging | Optional | 30000, 500, 100 |
| `WS_MAX_BUFFERED_BYTES`, `WS_MAX_PENDING_EVENTS`, `WS_MAX_PENDING_BYTES`, `WS_BACKPRESSURE_TIMEOUT_MS` | Slow client bounds | Optional | 262144, 256, 524288, 2000 |
| `SIMULATION_MATCH_ID`, `SIMULATION_INTERVAL_MS` | Match and cadence | Defaults | demo, 2000 |
| `AI_OUTBOX_START_AT`, `REDIS_PASSWORD` | Historical cutoff and Redis auth | Production | Fixed UTC ISO timestamp ending Z, `<private>` |
| `DOMAIN`, `EDGE_SUBNET`, `TRUST_PROXY_IP` | Public host and trusted proxy | Production | `<hostname>`, 172.29.61.0/24, 172.29.61.250 |
| `HTTP_PORT`, `HTTPS_PORT`, `BIND_IP`, `IMAGE_TAG` | Published ports and release | Defaults | 80, 443, 0.0.0.0, local |
| `NGINX_TEMPLATE`, `CERTS_PATH`, `ACME_PATH` | TLS bootstrap and renewal | Defaults | default.conf, /etc/letsencrypt, /var/www/acme |

</details>

Set **`AI_OUTBOX_START_AT` once before the first production delivery**. Preserve it across redeployments. Moving it forward can skip pending jobs and moving it back can admit historical work. Use dedicated storage and a unique production namespace. Compose constructs private connection URLs from service names and credentials.

## 8. API reference

Send JSON with `Content-Type: application/json`. Protected routes use `Authorization: Bearer <token>`. Tables show response fields, with selected nested fields omitted. Success is 200 unless specified. Expect 400 for invalid input, 401 for bad credentials or missing authentication, 403 for insufficient role and 404 for missing resources.

| Method and path | Access and body | Result |
|---|---|---|
| `GET /api/health` | Public | `{"status":"ok"}` |
| `GET /api/ready` | Public | `{status,database,redis}`, 503 on dependency failure |
| `POST /api/auth/signup` | Public `{email,password,name}` | 201 `{token,user}`, 409 duplicate |
| `POST /api/auth/login` | Public `{email,password}` | `{token,user}` |
| `GET /api/auth/me` | Bearer | `{user}` |
| `GET /api/matches` | Public | `{matches:[...]}` |
| `GET /api/matches/:id` | Public | `{match,currentMatchRunId,currentInnings,currentSeq,...}` |

The following paths append to **`/api/matches/:id`**. Replace `:id` with `demo`. Replay returns every committed ball strictly after the cursor.

| Method and suffix | Access and input | Result |
|---|---|---|
| `GET /balls?since=<seq>` | Public, default 0 | `{balls:[...]}` |
| `GET /scorecard` | Public | `{matchId,matchRunId,innings,...}` |
| `GET /analytics` | Public | `{matchId,matchRunId,asOfSequence,keyEvents,...}` |
| `GET /predictions/current` | Public | `{innings,over,isOpen,availableBuckets,...}` |
| `POST /predictions` | Bearer `{innings,over,bucket}` | 201 `{prediction}`, 409 locked or duplicate |
| `GET /predictions/me` | Bearer | `{matchId,matchRunId,predictions}` |
| `GET /leaderboard` | Public | `{matchId,matchRunId,leaderboard}` |
| `GET /leaderboard/me` | Bearer | `{userId,rank,totalPoints,...}` |
| `GET /chat` | Public, optional `limit`, `before` | `{messages,nextCursor,hasMore}` |
| `POST /chat` | Bearer `{text}` | 201 `{message}`, 422 rejected, 429 limited, 503 unavailable |
| `POST /ask` | Public `{question}` | `{answer}`, 429 limited, 503 limiter unavailable |
| `POST /ai/ask` | Public `{question}` | `{answer,source,evidence,asOfSequence,cached,...}` |
| `GET /summaries` | Public | `{matchId,summaries}` |
| `GET /innings/:inningsId/summary` | Public | `{id,inningsId,type,status,keyHighlights,...}` |
| `POST /simulate` | Admin `{}` | Serialized ball, 403 for a fan |

**Example requests** use placeholder credentials. Read `/predictions/current` first and substitute the open innings and over. Valid buckets are `0-5`, `6-10` and `11+`.

```http
POST /api/auth/login
Content-Type: application/json

{"email":"<your email>","password":"<your password>"}

POST /api/matches/demo/predictions
Authorization: Bearer <token>
Content-Type: application/json

{"innings":1,"over":4,"bucket":"6-10"}

POST /api/matches/demo/ask
Content-Type: application/json

{"question":"Who is the top scorer?"}
```

**WebSocket** examples use the last contiguous delivery processed. A shortened illustrative event follows.

```text
wss://kriklive.duckdns.org/ws?matchId=demo&since=102
{"type":"ball","matchId":"demo","seq":103,"innings":1,"over":17,"batterRuns":1,"extraRuns":0,"isLegal":true,"isWicket":false}
```

The [serializer](server/src/services/delivery.serializer.ts) also includes run identity, players, score, commentary and timestamp. Only `ball` events advance the delivery cursor. To check replay manually, record the last processed sequence, disconnect for a few balls and reconnect with that value. Compare the first frames with `GET /api/matches/demo/balls?since=102`, substituting your cursor. Both should begin at the next sequence.

## 9. AI usage log

### A. AI used during software development

The developer used ChatGPT and Codex throughout the project. These are representative prompt summaries, grouped by work area. They describe assistance and available checks without attributing individual lines of code.

| Tool | Area | Representative request | Verification performed |
|---|---|---|---|
| ChatGPT and Codex | Requirements and architecture | Map challenge contracts to storage, scoring and replay responsibilities | Contract tests and compliance audit |
| Codex | Scoring and backend implementation | Handle illegal deliveries, innings transitions and prediction races | Cricket unit tests and PostgreSQL integration tests |
| ChatGPT and Codex | Frontend and design refinement | Refine the mobile dashboard, voice interaction and offline scorecard | Responsive browser checks and manual use |
| Codex | Debugging and test generation | Investigate stuck summaries, retry identity and smoke-script shutdown | BullMQ recovery tests, full simulated match and reconnect runs |
| Codex | Infrastructure | Prepare isolated Compose services, trusted proxy and HTTPS | Local builds, restart checks and Chromium over WSS |
| ChatGPT and Codex | Documentation | Explain data flow, trade-offs, limitations and evaluator setup | Comparison against source, schema and recorded reports |

### B. AI used inside the application

| Feature and input | Gemini responsibility and checks | Failure and quota controls |
|---|---|---|
| Delivery and score context | Short commentary, strict JSON and length checks | Immediate deterministic line survives failure. Queue limits and bounded retries |
| Chat text | Classify safe or abusive with a validated verdict | Reject abuse with 422, unavailable moderation with 503. Five submissions per ten seconds |
| Question and selected match facts | Explain qualitative analysis. Server computes numbers, rejects numeric model prose and supplies evidence | Deterministic replies, refusals or unavailable response. Rate limit, cache and shared in-flight work |
| Completed innings or match facts | Narrative with exactly three highlights and validated turning-point references | Separate queue, timeout, bounded attempts and deterministic fallback |

**Deployed policy** uses `AI_COMMENTARY_ENABLED=true` and `AI_COMMENTARY_MODE=KEY_EVENTS`. Every ball receives immediate deterministic text. Boundaries, wickets, selected score milestones and over or innings endings qualify for enhancement. `OFF` skips generation. `ALL_EVENTS` makes every delivery eligible and raises request volume, cost and quota pressure. Eligibility cannot guarantee provider success.

This policy **partially satisfies M6(a)**. The [pipeline report](docs/ai-pipeline.md) verifies success and failure with mocked Gemini responses against real local infrastructure. It does not establish live provider quality, capacity or token consumption.

## 10. Testing and performance

Use running local PostgreSQL and Redis. Create the isolated database once with the example username. Skip creation if it already exists. Confirm `TEST_DATABASE_URL` points to this local database ending in `_test`. The test bootstrap isolates Redis keys and removes provider credentials.

```sh
docker compose exec postgres createdb -U krikbuzz krikbuzz_test
cd server
```

Apply migrations to the test database only. Choose one shell.

```powershell
# PowerShell in server/
$env:DATABASE_URL = node --env-file=.env -p "process.env.TEST_DATABASE_URL"
try { npx prisma migrate deploy }
finally { Remove-Item Env:DATABASE_URL }
```

```bash
# Bash in server/
DATABASE_URL="$(node --env-file=.env -p 'process.env.TEST_DATABASE_URL')" npx prisma migrate deploy
```

```sh
# From server/
npm test
npm run typecheck
npm run build
npm run smoke:fanout
npm run smoke:reconnect
cd ../client
npm test
npm run typecheck
npm run build
cd ..
```

**Latest recorded regression run** — 334 backend and 173 frontend tests passed, **507 total**. The earlier [compliance audit](docs/final-compliance-audit.md) recorded 506 and supplies the separate local timing measurements below. The two smoke scripts use an instrumented local hub. The audit describes the separate two-process experiment.

| Local experiment | Observed / expected | Missing / duplicates | Maximum live latency |
|---|---:|---:|---:|
| 50 clients, ten deliveries | 500 / 500 | 0 / 0 | 15.72 ms |
| Replay overlap, 20 returning clients | 1,500 / 1,500 | 0 / 0 | 41.12 ms |
| Two API processes, 50 then 30 clients | 680 / 680 | 0 / 0 | 22.21 ms |

Timings start at publication after commit and end at local socket receipt. They exclude scoring, internet transit and UI rendering. The maximum replay completion time in the overlap test was 198.21 ms.

## 11. Deployment

The reported deployment runs on one AWS EC2 **t3.small** with 2 vCPUs and 2 GiB RAM. Docker Compose runs Nginx, the API, one looping simulator, dedicated commentary and summary workers, PostgreSQL, Redis and a one-shot migration job. Nginx serves the production client over HTTPS and proxies WSS. PostgreSQL and Redis use persistent volumes. See the [deployment guide](docs/deployment.md) for certificates, backups, redeployment and rollback.

## 12. Known limitations

- Gemini quota and the selected policy limit commentary coverage. Speech recognition depends on browser support, permissions and sometimes network access.
- Redis Pub/Sub is best effort. PostgreSQL replay repairs the delivery sequence. Other views may need a refresh.
- Win probability is an uncalibrated heuristic. The offline card shows a saved snapshot until synchronization succeeds.
- One host remains a shared failure point. The public 50-client latency target still needs independent measurement.

## 13. Further documentation

[Architecture and trade-offs](ARCHITECTURE.md) · [Challenge](PROBLEM_STATEMENT.md) · [Deployment](docs/deployment.md) · [Analytics](docs/analytics.md) · [AI pipeline](docs/ai-pipeline.md) · [Voice](docs/voice.md) · [Compliance audit](docs/final-compliance-audit.md) · [Dashboard gallery](docs/dashboard-redesign.md)
