# Krikbuzz Live

Krikbuzz Live is a real-time cricket match centre. The repository has
independent npm packages in `client` and `server`.

See the [production deployment guide](docs/deployment.md) for the isolated
Docker Compose stack, local verification, HTTPS and rollback.

## Requirements

- Node.js 20.19+ or 22.12+
- npm
- Docker Desktop with Docker Compose

## Prepare local environment files

Run these commands from the repository root. They preserve any existing local
environment files:

```powershell
if (-not (Test-Path .env)) { Copy-Item .env.example .env }
if (-not (Test-Path server\.env)) { Copy-Item server\.env.example server\.env }
```

The root `.env` is read by Docker Compose and contains the PostgreSQL
container's database/user/password and published ports. `server\.env` is read
by dotenv in the Node process and contains `DATABASE_URL`, `REDIS_URL`, HTTP
settings, and simulator settings. Compose does not automatically pass its root environment into
the separately run Express process, so both files are needed. Both are ignored
by Git; commit only the example files. The server file also contains JWT
settings and the isolated `TEST_DATABASE_URL` used by backend integration
tests.

The example PostgreSQL username and password are for local development only.
Do not use them in a deployed environment. Docker binds PostgreSQL to
`localhost:5433` while PostgreSQL listens on `5432` inside the container. The
server's `DATABASE_URL` uses the matching host port `5433`, leaving an existing
local PostgreSQL service on `5432` untouched.

The server environment also requires `JWT_SECRET` (at least 32 characters)
and defaults `JWT_EXPIRES_IN_SECONDS` to `86400` (24 hours). Generate a local secret and append it to the ignored `server\.env` without
printing the value:

```powershell
$jwtSecret = node -e "process.stdout.write(require('node:crypto').randomBytes(64).toString('hex'))"
Add-Content server\.env "JWT_SECRET=$jwtSecret"
Remove-Variable jwtSecret
```

Only run this if `JWT_SECRET` is not already set in `server\.env`. Never commit
the secret. The `TEST_DATABASE_URL` example targets a separate `krikbuzz_test`
database.

## Start PostgreSQL and Redis

From the repository root:

```powershell
docker compose --env-file .env up -d
docker compose ps
```

Inspect both container health checks:

```powershell
$postgresId = docker compose ps -q postgres
$redisId = docker compose ps -q redis
docker inspect --format='{{.State.Health.Status}}' $postgresId
docker inspect --format='{{.State.Health.Status}}' $redisId
```

Connect to PostgreSQL:

```powershell
docker compose exec postgres sh -c 'psql -U "$POSTGRES_USER" -d "$POSTGRES_DB"'
```

Enter `\q` to exit `psql`. Test Redis:

```powershell
docker compose exec redis redis-cli ping
```

PostgreSQL and Redis data are stored in named Docker volumes. Stopping or
recreating containers does not remove those volumes. Do not use `docker compose
down -v` unless you intentionally want to delete local data.

## Prisma

Run Prisma commands from `server`:

```powershell
Push-Location server
npm install
npm run db:validate
npm run db:generate
npm run db:migrate
npm run db:seed
Pop-Location
```

`db:migrate` applies the checked-in development migrations. `db:seed` creates
the fictional Mumbai Mavericks and Delhi Titans squads and initializes the
`demo` match only when those records do not already exist. Re-running it does
not reset match scores, sequence numbers, or active innings state.

To open Prisma Studio, run `npm run db:studio` from `server`.

### Seed an administrator

The admin seed is separate from the development match seed. It validates
`ADMIN_NAME`, `ADMIN_EMAIL`, and `ADMIN_PASSWORD` only when invoked. Existing
admin accounts are left unchanged; an email already owned by a fan is reported
as a conflict and is never promoted.

From the repository root, enter the admin credentials for this PowerShell
session and run the seed. The password prompt is masked:

```powershell
$env:ADMIN_NAME = Read-Host "Admin name"
$env:ADMIN_EMAIL = Read-Host "Admin email"
$securePassword = Read-Host "Admin password" -AsSecureString
$passwordPointer = [Runtime.InteropServices.Marshal]::SecureStringToBSTR($securePassword)
try {
  $env:ADMIN_PASSWORD = [Runtime.InteropServices.Marshal]::PtrToStringBSTR($passwordPointer)
  Push-Location server
  npm run db:seed:admin
  Pop-Location
} finally {
  [Runtime.InteropServices.Marshal]::ZeroFreeBSTR($passwordPointer)
  Remove-Item Env:ADMIN_NAME, Env:ADMIN_EMAIL, Env:ADMIN_PASSWORD -ErrorAction SilentlyContinue
  Remove-Variable securePassword, passwordPointer -ErrorAction SilentlyContinue
}
```

Do not store admin credentials in committed files or pass them as command-line
arguments.

## AI innings and match summaries

The completed-inning pipeline writes a durable `MatchSummary` and
`SummaryOutbox` record in the same PostgreSQL transaction as the delivery.
A standalone BullMQ summary worker processes completed innings and match
finishes without blocking scoring or WebSocket ball updates.

Each innings has its own summary job. The end of the second innings also
queues a final match summary. Each of these three jobs uses a stable outbox
ID, so replaying a dispatch preserves its identity. The summary worker
checks overdue work at startup and every ten seconds, including missing
legacy second-innings jobs. Historical summaries use the original run's
scorecard even after the simulator loops. See the
[pipeline verification and recovery guide](docs/ai-pipeline.md).

- `GET /api/matches/:id/summaries`
- `GET /api/matches/:id/innings/:inningsId/summary`

Configure `AI_SUMMARY_ENABLED`, `AI_SUMMARY_TIMEOUT_MS`,
`AI_SUMMARY_CONCURRENT_JOBS`, and `AI_SUMMARY_RETRY_ATTEMPTS` in
`server/.env`. Start the summary worker from `server` with:

```powershell
npm run dev:summary-worker
```

For production builds use `npm run start:summary-worker` in a separate process.
After bounded retries, a provider failure produces a persisted deterministic
summary. Set `AI_SUMMARY_ENABLED=false` to use verified match data directly
without a provider call. Tests use mocks and remove local provider keys.
Real Gemini requests require explicit approval and a configured key and model.

## AI Match Assistant

Quick Ask and the full Assistant support [voice questions](docs/voice.md)
on compatible browsers over HTTPS or localhost. Select the microphone,
review the transcript and press Send. Your browser may process speech
through its provider. Krikbuzz receives only the submitted question text.
Typing remains available without microphone permission. Read aloud is opt-in.

The match assistant answers with verified PostgreSQL match context. It uses
deterministic classification and statistics for factual questions, while
Gemini is used only for bounded explanatory or analytical responses.

- `POST /api/matches/:id/ai/ask` — primary assistant endpoint.
- `POST /api/matches/:id/ask` returns exactly `{ "answer": "..." }` for the challenge.
  The dashboard uses `/ai/ask` for evidence and cache metadata.
- Request body: `{ "question": "What is the current match situation?" }`.

Examples of deterministic questions include current score, runs and balls
remaining, run rates, highest run scorer, and best bowling economy. Gemini
responses use structured JSON validation and are never allowed to provide
authoritative evidence; evidence cards are generated by the server from the
selected match snapshot.

Validated model explanations are cached in Redis by match, current sequence, normalized question,
Gemini model, and prompt version. The TTL is `AI_ASK_CACHE_TTL_SECONDS`
(default `30`). Per-IP or authenticated-user assistant requests are limited
by `AI_ASK_RATE_LIMIT_MAX` within `AI_ASK_RATE_LIMIT_WINDOW_MS`.
Redis and provider failures fall back to deterministic or unavailable-state
responses without affecting scoring, commentary, predictions or chat.

Use `GEMINI_MODEL`, `GEMINI_TIMEOUT_MS`, `AI_ASK_CACHE_TTL_SECONDS`,
`AI_ASK_RATE_LIMIT_WINDOW_MS`, and `AI_ASK_RATE_LIMIT_MAX` in `server/.env`.
Automated tests must mock Gemini. No real Gemini request is made unless a
credential and model are explicitly configured.

## Start the backend

From the repository root, in a terminal:

```powershell
Push-Location server
npm install
npm run dev
```

The API listens on `http://localhost:5000`. Check liveness and dependency
readiness from another terminal:

```powershell
Invoke-RestMethod http://localhost:5000/api/health
Invoke-RestMethod http://localhost:5000/api/ready
```

`/api/health` reports that the HTTP process is alive. `/api/ready` performs
bounded PostgreSQL and Redis checks and returns HTTP 503 until both are
available.

## AI commentary worker

The API writes each eligible delivery and a durable commentary outbox row in the
same PostgreSQL transaction. A separate BullMQ worker generates AI commentary
after the commit and publishes only the persisted result through Redis Pub/Sub.
The existing ball feed remains deterministic and is never blocked by Gemini.
The worker recognizes already queued legacy commentary jobs. It preserves
the original line and publishes the deterministic result if retries run out.

Configure `AI_COMMENTARY_ENABLED`, `AI_COMMENTARY_MODE`, `GEMINI_MODEL`,
`GEMINI_TIMEOUT_MS`, `AI_COMMENTARY_CONCURRENT_JOBS`,
`AI_COMMENTARY_RETRY_ATTEMPTS`, `AI_COMMENTARY_QUEUE_MAX_WAITING`, and
`AI_COMMENTARY_QUEUE_RATE_LIMIT` in `server/.env`. The default generation mode
is `KEY_EVENTS`. It limits quota use and leaves the every-ball AI requirement
partially met. `OFF` keeps commentary deterministic and `ALL_EVENTS` queues
every delivery. Never add a real API key to committed files.

Read the [deployment readiness audit](docs/final-compliance-audit.md) before
starting production processes. Use a fresh production database and Redis,
an HTTPS `CLIENT_URL` origin, a private JWT secret and a single fixed UTC
`AI_OUTBOX_START_AT` set before the first delivery. Preserve that value on
every restart. Production workers use a separate BullMQ namespace.

Start the worker after PostgreSQL and Redis are healthy:

```powershell
Push-Location server
npm run dev:ai-worker
Pop-Location
```

For a production build, use `npm run build` and
`npm run start:ai-worker` in a separate process.

## Run the standalone simulator

The simulator is a separate process from Express. It starts immediately,
persists one delivery on the configured interval, and continues without
connected clients. It uses a dedicated PostgreSQL connection to hold a
match-specific advisory lock; another simulator process for the same match
exits rather than creating duplicate automatic deliveries. The development
seed is not run during startup.

The defaults are `SIMULATION_MATCH_ID=demo` and
`SIMULATION_INTERVAL_MS=2000`. Start it from another terminal after PostgreSQL
has been migrated and seeded:

```powershell
Push-Location server
npm run dev:simulator
```

In production, build the backend and run the compiled entry point:

```powershell
Push-Location server
npm run build
npm run start:simulator
```

On restart, the simulator resumes the active persisted innings and sequence.
When a run completes, the next run is initialized transactionally on the next
scheduled tick, preserving prior runs and balls. Stop with Ctrl+C; shutdown
waits for the active delivery, then releases the advisory lock and closes
the publisher and database connections.

## Watch a live match

Start PostgreSQL, Redis, the seeded API and the standalone simulator as
described above. From a third terminal in `server`, run this native WebSocket
client. Press Ctrl+C to stop watching.

```powershell
node --input-type=module -e "import WebSocket from 'ws'; const ws = new WebSocket('ws://localhost:5000/ws?matchId=demo&since=0'); ws.on('message', data => console.log(data.toString())); ws.on('error', console.error)"
```

The public endpoint shares Express's HTTP port. An upgrade to `/ws` checks
the match in PostgreSQL before switching protocols with HTTP 101. No bearer
token is required. Supply one `matchId` using letters, digits, underscores,
periods or hyphens. The optional `since` is a non-negative safe integer and
defaults to zero. Malformed, unknown or duplicate parameters return HTTP
400. Unknown matches and unsupported paths return 404. The inbound message
limit is 8 KiB.

Use the last **contiguous sequence processed by the client** as `since`.
For example, `/ws?matchId=demo&since=102` starts at 103. A cursor equal to
the current sequence waits for the next ball. A cursor ahead of the match
closes the upgraded connection with code 1008 and a reason asking the
client to reconnect with `since=0`. Clear the incorrect local cursor first.
Server-side `lastSentSeq` only tracks successful WebSocket enqueueing.
The client owns its progress and can safely request a ball again.

The hub sends historical and new deliveries as individual JSON objects with
the same shape as each item
in the REST `balls` array, including `type` set to `ball`, `matchId`,
`matchRunId`, `seq`, players, runs, extras, dismissal, `score` and `timestamp`.
The timestamp comes from the persisted ball.

### How a delivery reaches fans

1. Both the standalone simulator and the admin endpoint call
   `simulateAndPublishDelivery`. The transaction selects the inserted ball
   and uses the shared REST serializer. Only a successful commit reaches
   the publisher. There is no Redis I/O inside the transaction.
2. The producer publishes the ball once on `krikbuzz:match:<id>`. Each API process
   waits for its own Redis `PSUBSCRIBE krikbuzz:match:*` acknowledgement
   before listening. Subscription, publication and ordinary Redis commands
   use separate connections. The subscriber reconnects and subscribes again
   after a disconnect. New upgrades receive HTTP 503 while it recovers.
3. The subscriber validates JSON, the event type and schema, and the channel match. It
   encodes one frame per room. Contiguous live events go straight to open
   sockets without a database read. Each socket has one ordered sender.

### Ordered replay and live handoff

1. The socket joins its room in `REPLAYING` mode before reading the committed
   `Match.currentSeq`. That value fixes the replay high-water mark. Redis
   ball events arriving during the read or replay enter a bounded map keyed by
   sequence number.
2. PostgreSQL returns ascending pages with `seq > lastSentSeq` and
   `seq <= highWaterMark`, using the unique `(matchId, seq)` index. The
   sequence spans match runs. Each page uses the REST serializer and its own
   bounded read. No database transaction stays open while a socket drains.
3. Each successful enqueue removes any matching buffered copy. The sender
   ignores old sequences and checks the next contiguous key before sending.
   For example, receiving 103 after 100 buffers 103 and fetches 101 and 102
   before sending 103. Additional arrivals extend the same recovery task.
4. Checking that all work is drained and entering `LIVE` happen in one
   synchronous turn. Any new gap returns the connection to `REPLAYING`.
   Closing the socket cancels waits, clears its pending map and removes it
   from the room. An already issued shared database read can finish for
   other sockets.

| Server variable | Default | Purpose |
| --- | --- | --- |
| `REDIS_CHANNEL_PREFIX` | `krikbuzz` | Use the same prefix on every API and simulator in one environment. |
| `WS_HEARTBEAT_INTERVAL_MS` | `30000` | Ping clients and terminate any still missing the previous pong. |
| `WS_MAX_BUFFERED_BYTES` | `262144` | Pause sends while this many bytes are queued on the socket. |
| `WS_BACKPRESSURE_TIMEOUT_MS` | `2000` | Maximum continuous wait for the socket queue to drain. |
| `WS_REPLAY_BATCH_SIZE` | `100` | Maximum balls per page and buffered flush chunk, up to 1,000. |
| `WS_MAX_PENDING_EVENTS` | `256` | Maximum unique live frames queued per connection. |
| `WS_MAX_PENDING_BYTES` | `524288` | Maximum encoded bytes in that pending map. |
| `WS_RECONCILE_INTERVAL_MS` | `500` | Periodic comparison of all active rooms against PostgreSQL. |

Replay yields between pages. A full pending map, sustained backpressure,
write failure or unavailable history triggers retryable close code 1013.
Reconnect with backoff using the last processed sequence. If the transport
cannot finish the close handshake within a second, the server terminates it
and the client may observe an abnormal disconnect.

On shutdown, the API stops upgrades, reconciliation and heartbeats, sends close code 1001,
and terminates remaining sockets after two seconds. It unsubscribes and
closes dedicated Redis connections as well as the existing HTTP, database
and Redis resources.

### Delivery gaps and recovery

PostgreSQL is authoritative. A process can crash after commit and before
publication. A publisher connection attempt and the publish command each
have a 750 ms wait limit. A failure logs the sequence and leaves the
committed result intact. No transaction or publish is retried. A timeout can
also occur after Redis accepted the message.

Redis Pub/Sub has no history or per-fan acknowledgement. Disconnected
subscribers can miss balls, and independent publishers can reach Redis in a
different order from their database commits. Each API instance checks all
active match IDs in one `SELECT id, currentSeq` via Prisma per interval.
At the default interval this costs about two checks per second per instance
while rooms are active, with zero checks when all rooms are empty.
The scan compares each local cursor with its match's committed sequence and
repairs lag even if the missing delivery was the last one. A successful
Redis resubscription requests an immediate check. Scans never overlap.
Concurrent readers of the same match and page share the in-flight query
and encoded frames. The hub retains no history cache after the read.

Recovery depends on intact PostgreSQL history. A gap in persisted records
closes the connection before any later delivery can be sent. Database
outages, long backlogs and slow clients can exceed the one-second target.
If a client reconnects from an older cursor it can see previously processed
balls again. Deduplicate by match ID and sequence in that case.

### Manually test reconnect

Keep the simulator running. In the watcher above, note the last printed
`seq` and stop the watcher with Ctrl+C. Let several more balls commit. From
`server`, run the following and enter the last processed sequence. The first
line should be that sequence plus one. Check the catch-up against the REST
history and leave the watcher open to see new deliveries.

```powershell
$since = Read-Host "Last processed sequence"
(Invoke-RestMethod "http://localhost:5000/api/matches/demo/balls?since=$since").balls.seq
node --input-type=module -e "import WebSocket from 'ws'; const ws = new WebSocket('ws://localhost:5000/ws?matchId=demo&since=$since'); ws.on('message', data => console.log(JSON.parse(data.toString()).seq)); ws.on('close', (code, reason) => console.log(code, reason.toString())); ws.on('error', console.error)"
```

## Match REST API

The public match endpoints expose a lightweight match list, a consistent
current scoreboard, ordered ball replay, and the scorecard for the latest
match run:

```text
GET /api/matches
GET /api/matches/:id
GET /api/matches/:id/balls?since=<sequence>
GET /api/matches/:id/scorecard
```

Ball replay defaults `since` to `0` and returns
`{ "balls": [...] }`, ordered by the match-wide sequence. Pass the last
sequence already received to replay only later committed deliveries:

```powershell
$matches = Invoke-RestMethod http://localhost:5000/api/matches
Invoke-RestMethod http://localhost:5000/api/matches/demo
Invoke-RestMethod "http://localhost:5000/api/matches/demo/balls?since=5"
Invoke-RestMethod http://localhost:5000/api/matches/demo/scorecard
```

The `since` value must be one non-negative safe integer; negative, fractional,
malformed, and repeated values are rejected with HTTP 400. Replay includes all
match runs and each delivery's stored post-delivery score snapshot.

Administrators can generate exactly one additional delivery. The endpoint
requires an admin bearer token and accepts no caller-selected outcome:

```powershell
$headers = @{ Authorization = "Bearer $env:KRIKBUZZ_ADMIN_TOKEN" }
Invoke-RestMethod -Method Post `
  -Uri http://localhost:5000/api/matches/demo/simulate `
  -Headers $headers
```

The scorecard derives batting, bowling, and extras statistics from persisted
deliveries in the latest match run. Wides do not count as balls faced. For this
engine's simplified convention, a no-ball counts as a ball faced, and any
batter runs off it are credited to the batter.

## Predictions and leaderboard

Predictions require a valid Bearer token and are accepted only for the
immediate next prepared `UPCOMING` over in the active innings and MatchRun.
The current live over is already locked as soon as its first delivery starts,
including a wide or no-ball. A completed over opens its prepared successor.
`GET /api/matches/:id/predictions/current` is public and returns `isOpen`,
the eligible innings/over when available, and `availableBuckets`. A closed
opportunity includes `closedReason` (`MATCH_NOT_ACTIVE` or
`NO_UPCOMING_OVER`); submit requests are revalidated in a transaction and
return HTTP 409 if the window closes or changes.

Submit exactly one of the bucket strings `0-5`, `6-10`, or `11+`:

```powershell
$headers = @{ Authorization = "Bearer $env:KRIKBUZZ_FAN_TOKEN" }
$window = Invoke-RestMethod http://localhost:5000/api/matches/demo/predictions/current
if (-not $window.isOpen) { throw $window.closedReason }
$predictionBody = @{ innings = $window.innings; over = $window.over; bucket = "6-10" } | ConvertTo-Json
Invoke-RestMethod -Method Post `
   -Uri http://localhost:5000/api/matches/demo/predictions `
   -Headers $headers -ContentType "application/json" -Body $predictionBody
```

Obtain the token through `/api/auth/login` and keep it in the local
`KRIKBUZZ_FAN_TOKEN` environment variable; do not commit credentials or tokens.
`GET /api/matches/:id/predictions/me` uses the same Bearer header and returns
only that user's entries for the latest MatchRun, ordered by innings and over,
with `bucket`, `points`, `status`, `submittedAt`, `scoredAt`, `actualRuns` and
`actualBucket`. Final runs are available for full and partial overs. Only
six-legal-ball overs have an actual bucket. Repeated submissions return
`PREDICTION_ALREADY_EXISTS`. An over that has started returns `PREDICTION_LOCKED`.

### Settlement

The sixth legal delivery scores the over, even if it also ends the innings.
Wides and no-balls add runs without advancing the legal delivery count.
The ordered buckets are `0-5`, `6-10` and `11+`. Guessing one bucket higher
or lower earns the same three points.

| Prediction | Actual 0–5 | Actual 6–10 | Actual 11+ |
| --- | ---: | ---: | ---: |
| 0–5 | 10 | 3 | 0 |
| 6–10 | 3 | 10 | 3 |
| 11+ | 0 | 3 | 10 |

Both the simulator and admin route use the delivery transaction. After locking
the match and over, the transaction persists the final over total from the
scoring engine. A conditional update claims the completed over only if
`Over.scoredAt` is null and returns its persisted total. One parameterized
bulk update sets points and timestamps on pending picks. Even an empty over
gets a marker. Repeating the claim changes nothing. Rollback undoes both
writes together with the ball and sequence. There is no separate user balance.

| Status | Prediction.scoredAt | Prediction.points |
| --- | --- | --- |
| pending | null | null |
| scored | settlement time | 10, 3 or 0 |
| void | settlement time | null |

An innings-ending partial over is void. A separate bulk statement in the
same transaction voids any prepared but unplayed overs of that innings.
Their original start and completion times stay null. This representation
preserves history and distinguishes a miss from a void without a schema change.

For a match played under Step 11A, run `npx tsx prisma/settle-predictions.ts demo`
from `server` once against the intended database, replacing `demo` with the
match ID. This optional upgrade uses the same settlement code across that
match's historical runs. It skips active windows and finalized predictions,
can safely resume after interruption and emits no historical live events.

### Standings

`GET /api/matches/:id/leaderboard` is public. It returns the full standings
for both innings of the latest MatchRun. A completed run stays visible until
the next run starts. No settled predictions gives an empty array. An unknown
match returns HTTP 404. PostgreSQL aggregates picks and assigns sequential
ranks by points descending, exact picks descending, then user ID ascending.
The API streams batches of 256 rows from one consistent database snapshot.

```json
{
  "matchId": "demo",
  "matchRunId": "run-id",
  "leaderboard": [
    {
      "rank": 1, "userId": "fan-id", "name": "Sumit", "totalPoints": 79,
      "correctPredictions": 7, "adjacentPredictions": 3,
      "totalPredictions": 12, "accuracy": 58.33
    }
  ]
}
```

`GET /api/matches/:id/leaderboard/me` requires a Bearer token. The response
includes the authenticated user's global rank and statistics plus
`incorrectPredictions`, `pendingPredictions` and `voidPredictions`. A user
with no scored picks has a null rank and zero accuracy. Only scored picks
count toward `totalPredictions`. Accuracy is the percentage of those picks
that were exact, rounded to two decimal places.

```powershell
$match = "http://localhost:5000/api/matches/demo"
Invoke-RestMethod "$match/leaderboard" | ConvertTo-Json -Depth 4
Invoke-RestMethod "$match/leaderboard/me" -Headers $headers
Invoke-RestMethod "$match/predictions/me" -Headers $headers | ConvertTo-Json -Depth 4
```

### Live standings

After commit the producer publishes the ball first. When an over settles,
it queries up to 20 leaders for that specific run through the committed
ball and publishes a second event on the same Redis match channel.

```json
{"type":"leaderboard_update","matchId":"demo","matchRunId":"run-id","throughSeq":125,"leaderboard":[]}
```

Entries use the same public fields as REST. Each socket keeps only the
newest pending standings snapshot and waits for the corresponding ball
before sending it. A leaderboard event cannot advance `lastSentSeq`, request
replay or enter the ball buffer. Older or duplicate updates are ignored.
Redis failure leaves committed points intact. Updates can be missed during
disconnection or congestion. Clients should reload standings from REST on
reconnect and on MatchRun changes, ignore other runs and discard stale
`throughSeq` values. Only balls participate in ordered replay.

Run `npm test -- tests/predictions` from `server` for settlement, ranking,
the isolated 500-pick measurement and WebSocket integration tests.

## Fan chat

### Configure Gemini

Use the official [Google Gen AI SDK](https://github.com/googleapis/js-genai).
In the ignored `server/.env`, set `GEMINI_API_KEY` to a server-side key.
Choose `GEMINI_MODEL` from the [models available to that key](https://ai.google.dev/api/models)
and confirm it supports `generateContent` with
[structured JSON output](https://ai.google.dev/gemini-api/docs/structured-output).
There is no default model. After installing dependencies, this optional PowerShell
command from `server` lists model names and supported actions without printing the key.

```powershell
@'
import "dotenv/config";
import { GoogleGenAI } from "@google/genai";
if (!process.env.GEMINI_API_KEY) throw new Error("Set GEMINI_API_KEY in server/.env");
try {
  const ai = new GoogleGenAI({ apiKey: process.env.GEMINI_API_KEY, httpOptions: { timeout: 10000, retryOptions: { attempts: 1 } } });
  for await (const model of await ai.models.list()) console.log(model.name, model.supportedActions);
} catch {
  console.error("Model listing failed. Check the key and network access.");
  process.exitCode = 1;
}
'@ | node --input-type=module
```

`GEMINI_TIMEOUT_MS` sets the local time limit and defaults to 8000 milliseconds
(range 1 to 120000). The SDK sends a separate server deadline of at least
10 seconds because Gemini rejects shorter deadlines. The API still aborts
the request at the configured local limit.
Restart the API after editing the file. The SDK client is created on demand.
Missing credentials leave history, matches and other endpoints available.
Keep the key out of client environment variables, logs and source control.

### Submit a fan message

`POST /api/matches/:id/chat` requires a Bearer token and exactly
`{"text":"What a beautiful six!"}` with your own text. After trimming, the
message must contain 1 to 500 Unicode code points. Control characters,
invalid surrogate characters and extra properties return 400.
The authenticated account supplies the user ID and display name. The server
masks recognizable pasted email addresses, Bearer tokens, JWTs, Google API
keys and bcrypt hashes before moderation and storage. Avoid sharing secrets
in chat. This masking cannot recognize every possible private value.

On success, HTTP 201 returns the persisted ID and server timestamp.

```json
{"message":{"id":"message-id","matchId":"demo","user":{"id":"fan-id","name":"Sumit"},"text":"What a beautiful six!","createdAt":"2026-01-01T12:00:00.000Z"}}
```

1. Authentication, body validation and the match lookup happen before charging
   a slot. Missing or invalid authentication returns 401. A missing match returns 404.
2. One Redis Lua script uses `TIME` and a sorted set per user across all matches
   and API instances. The default key is `krikbuzz:ratelimit:chat:<userId>`.
   Tests use an isolated `REDIS_CHANNEL_PREFIX`. The script drops scores at
   or before ten seconds ago, counts the survivors and admits at most five
   attempts. Each admitted attempt adds a unique UUID scored in microseconds
   and refreshes the ten-second TTL. No other request can interleave those steps.
3. `RateLimit-Remaining` reports available slots. HTTP 429 with
   `CHAT_RATE_LIMITED` and `Retry-After` in rounded-up seconds uses the oldest
   surviving score. A 429 neither adds a score nor extends the expiry. Redis
   failure returns 503 with `CHAT_RATE_LIMIT_UNAVAILABLE` before any AI call.
   Moderation rejections and provider failures consume their admitted slots.
4. Gemini gets only the sanitized message as untrusted data, separate from
   the moderation policy for English, Hindi and Hinglish. The policy allows
   cricket criticism and harmless banter while screening for direct or disguised
   abuse, harassment, hate, threats and sexual abuse. Zod accepts only matching
   boolean and category pairs. A valid abuse verdict returns HTTP 422.

```json
{"status":"error","code":"MESSAGE_REJECTED","message":"This message violates community guidelines."}
```

A missing key or model, timeout, incomplete or invalid result, or provider error
returns HTTP 503 with `MODERATION_UNAVAILABLE`. The server makes one attempt
with automatic continuation disabled. No database transaction is held during
moderation. Only an approved message is inserted in PostgreSQL.

### Realtime delivery and recovery

After the insert commits, the API publishes once on the existing Redis
match channel. Each hub validates both the payload and channel, then sends
the event only to sockets in the corresponding room on the existing connection.

```json
{"type":"chat_message","matchId":"demo","message":{"id":"message-id","user":{"id":"fan-id","name":"Sumit"},"text":"What a beautiful six!","createdAt":"2026-01-01T12:00:00.000Z"}}
```

During ball replay, chat waits in a separate queue bounded by the existing
event and byte limits. Chat never moves the ball cursor, triggers gap repair
or replaces a leaderboard snapshot. Slow sockets and full queues can miss
notifications. A publication failure logs only the saved message ID and
preserves the 201 response. The database insert is never retried.

`GET /api/matches/:id/chat?limit=30&before=<cursor>` is public. Omit
`before` for the newest page. The limit defaults to 30 and ranges from 1 to 100.
Each page displays messages in ascending `(createdAt, id)` order, using the
same public fields as POST. Pass `nextCursor` unchanged to fetch the preceding
page. It identifies the oldest displayed message and excludes it from that
page. Invalid, missing-row and cross-match cursors return 400.

```json
{"messages":[],"nextCursor":null,"hasMore":false}
```

On reconnect, buffer incoming chat events on the match socket first, then
fetch the newest history page. Follow `before` backwards until you overlap
the last saved history and cover all rows sharing its timestamp, or reach
`hasMore: false`. Merge buffered events, history and local sends by persisted
message ID and sort by timestamp then ID. Refresh history on focus or
periodically to cover lost notifications even without a socket disconnect.
The WebSocket `since` parameter remains exclusively for balls.

### Manual checks

Start Docker services, seed the demo match and start the API as above.
Use a fan token from `POST /api/auth/login` in `KRIKBUZZ_FAN_TOKEN`.
The POST below calls Gemini when configured and saves an approved message.

```powershell
$chat = "http://localhost:5000/api/matches/demo/chat"
$headers = @{ Authorization = "Bearer $env:KRIKBUZZ_FAN_TOKEN" }
$body = @{ text = "What a beautiful six!" } | ConvertTo-Json
Invoke-RestMethod -Uri $chat -Method Post -Headers $headers -ContentType "application/json" -Body $body
$page = Invoke-RestMethod -Uri "${chat}?limit=30"
$page | ConvertTo-Json -Depth 5
if ($page.hasMore) { Invoke-RestMethod -Uri "${chat}?limit=30&before=$($page.nextCursor)" | ConvertTo-Json -Depth 5 }
```

From `server`, run `npm test -- tests/chat` for isolated PostgreSQL, Redis,
HTTP and WebSocket checks. The automated suite mocks the Gemini SDK.
For a separate optional real-provider check after configuration, run the
following from `server`. It requests at most two decisions, uses real quota
and writes no chat rows. Inspect the returned verdicts for ordinary banter
and a synthetic threat.

```powershell
npm run build
@'
import { moderateChatMessage } from "./dist/services/moderation.service.js";
for (const text of ["Kya six tha! Great batting!", "I will hurt you after this match."]) {
  try {
    console.log(await moderateChatMessage(text));
  } catch {
    console.error("Moderation unavailable. Check the key, model, quota and timeout.");
    process.exitCode = 1;
    break;
  }
}
'@ | node --input-type=module
```

## Start the web client

In another terminal:

```powershell
Push-Location client
npm install
npm run dev
```

Open `http://localhost:5173` with the API and one simulator running. The public
`demo` match opens on **Live** with the current innings, latest six deliveries,
batters, bowler and current over. On phones, scrolling past the scoreboard
pins a compact score below the header. The first-innings projection is an
estimate using the current run rate and scheduled overs. The second innings
shows the first score, target and chase requirements when available.

Guests can watch the public match. Sign in and account creation are available
from the header; the account menu shows the signed-in profile and sign-out
control. **Scorecard** shows batting and bowling figures for each available
innings, including the first innings during the chase. Authentication is held
in memory only: refreshing the page requires signing in again. An expired
session is cleared and prompts the fan to sign in again without interrupting
the public match stream.

### Live analytics

Open **Analytics** to compare both innings, inspect the chase estimate and
run rates, or switch innings for partnerships and match phases. Hover, tap,
or focus a chart and use the arrow keys to inspect a delivery or over.
The public `GET /api/matches/:id/analytics` endpoint uses the current match
run and committed sequence. It requires no AI key or additional worker.
See [match analytics](docs/analytics.md) for the formula, API examples,
verification commands and screenshots.

### Fan Chat in the browser

**Fan Chat** shares the scoreboard's WebSocket. Guests can read messages
and use **Sign in to chat** without leaving the match. The desktop tab keeps
the scoreboard and stats alongside chat. On smaller screens a compact score
stays above the conversation and the composer follows the visible viewport.

Enter sends a message. Shift+Enter adds a line to the draft. The composer
converts line breaks to spaces before submission because the API rejects
control characters. The limit is 500 Unicode code points after trimming.
Only approved messages appear in the timeline. A failed attempt keeps the
draft, and a 429 starts a countdown based on `Retry-After`. Nothing is
automatically resubmitted. Drafts live in memory and disappear on reload.

The first connection loads 30 public messages. **Load older messages**
keeps the current row in place. Scroll up to pause automatic following and
use **New messages** to jump back. The badge counts unseen messages from
other fans. On reconnect the client fetches pages back through the last known
timestamp, including ties, up to the 300-message display limit. It merges
by saved ID in chronological order. This limit bounds browser memory even
across long disconnects. Older rows remain in PostgreSQL. A new MatchRun
keeps the same chat. Switching matches clears it.

For a manual check, open the match in separate browser profiles, sign in
as two fans and send a cricket comment. Both sessions should show it once.
Take one profile offline in DevTools, send from the other, then reconnect.
Check that the missed message appears once and the score and rankings update.
Each real submission can consume Gemini quota. For quota-free tests run
`npm test -- src/tests/chat.test.tsx` in `client` and
`npm test -- tests/chat/rateLimit.test.ts` in `server`.

[Desktop fan chat](docs/screenshots/fan-chat-desktop.png) ·
[Mobile fan chat](docs/screenshots/fan-chat-mobile.png)

### Predictions and leaderboard in the browser

**Predictions** shows the next eligible over, the scoring rules, your rank
and your prediction history. On desktop the prediction card also appears
above the player tables. Select a runs range and submit it once. Guests can
choose before signing in. The client checks the window again after login
and keeps a selection only for the same run, innings and over. Signing in
never submits automatically. Confirmed picks stay locked.

**Leaderboard** uses server ranks and shows 20 fans at a time. Use **Show
more** for additional rows. The desktop sidebar shows the first five.
The single match socket delivers live leaders separately from balls. An
early update waits for its ball. Each settlement refreshes the full REST
standings, personal rank and history. The client keys responses by run,
connection and update sequence so late responses cannot replace newer data.
Private requests require a session. Changing accounts clears private data.

To check recovery, open two browser sessions, submit different picks for
the same over and take one session offline in DevTools. The last standings
stay visible with a warning. Submissions are disabled and never queued.
Reconnect after settlement and compare both ranks and prediction histories
with the REST responses above.

[Desktop leaderboard](docs/screenshots/leaderboard-desktop.png) ·
[Mobile predictions and history](docs/screenshots/predictions-mobile.png) ·
[Mobile leaderboard](docs/screenshots/leaderboard-mobile.png)

**Commentary** expands the newest-first timeline. **Show more** reveals
earlier deliveries held in memory. The initial snapshot supplies up to 12,
and the browser retains up to 200 from the same match run. Delivery numbers
include wides and no-balls. An over summary needs consecutive deliveries
from the start of the over through its sixth legal ball. Pending commentary
uses the delivery facts until text arrives. **Match Info** shows the teams,
format and innings details. Use the arrow keys, Home or End to switch tabs.

[Step 10C desktop screenshot](docs/screenshots/step-10c-desktop.png) ·
[Step 10C mobile screenshot](docs/screenshots/step-10c-mobile.png)

| Public client setting | Development default | Production default |
| --- | --- | --- |
| `VITE_API_URL` | `http://localhost:5000/api` | `/api` |
| `VITE_WS_URL` | `ws://localhost:5000/ws` | Same origin at `/ws` |

Copy `client/.env.example` to `client/.env.local` only when overriding
development settings. Leave both variables unset for a same-origin build.
HTTPS pages use secure WebSockets. The production server must forward the
`/ws` upgrade and `/api` requests. Vite exposes `VITE_*` values to browsers,
so keep secrets in the backend environment.

### Install Krikbuzz Live and read a scorecard offline

Open the production site online once. Wait for **Connected** and for the
player tables to load. The app fetches the full scorecard even if you stay on
**Live**. Choose **Install app** in the desktop header or mobile site menu.
Accept the browser prompt if offered. On iPhone or iPad, use Safari's
**Share → Add to Home Screen**. Installation is optional. The action disappears
in standalone mode.

When offline, use **Scorecard** to switch between available innings, inspect
batting, bowling, extras and fall of wickets, or use **Live** to read recent
deliveries. The amber banner shows the save time and **Retry**. Reloading
offline opens the saved scorecard. Signing in, sending messages, predictions
and assistant questions require connectivity. No submissions are queued.

#### Storage and updates

- The production Workbox worker precaches the HTML, built JS and CSS including
  split chunks, Inter font, stadium, icons and manifest under
  `krikbuzz-shell-v1`. Only navigations to `/` or `/index.html` use the app
  shell fallback. API requests use the network with `cache: no-store`.
  The worker has no API, authentication, mutation or WebSocket cache routes.
- IndexedDB database `krikbuzz-public` v1 has a `scorecards` store keyed by
  `match.id` with a `saved` index on `cachedAt` (epoch milliseconds).
  Each version 1 record holds the run ID, last processed sequence, teams,
  active players, current innings, both available innings' tables and scores,
  overs, legal balls, rates, extras, target, result, up to 20 wickets and
  12 deliveries. A bounded public ball read fills missing wicket details.
  The writer selects public fields and verifies the totals against Redux.
  It validates on read too. A single transaction rejects older or duplicate
  sequences and retains the four most recently saved matches, one run per match.
- IndexedDB is optional for online play. If storage is denied or evicted,
  only the smaller saved scoreboard may survive. A first visit without network
  cannot install the shell. Private browsing, clearing site data or changing
  origin or browser profile can remove access to the saved copy. Browser
  support for native installation prompts varies.
- New builds wait for **Refresh app** or for old tabs to close. **Dismiss**
  keeps the current match open. Activation removes obsolete precache entries
  and keeps IndexedDB intact. The Vite development server skips registration.

#### Serve and check the production build

Serve the entire `client/dist` at the HTTPS origin root. Localhost and
loopback work for testing. Serve `/sw.js` and `/workbox-*.js` as JavaScript,
`/manifest.webmanifest` as a web manifest and icons as images. Revalidate
`/sw.js` and `/index.html` on each visit. Hashed assets can be immutable.
Forward `/api` and WebSocket upgrades on `/ws` to the backend. Keep missing
assets, API errors and worker requests out of SPA HTML rewrites.

For local PowerShell testing with configured PostgreSQL, Redis and an existing
demo match, run these blocks in separate terminals from the repository root.
Keep the preview origin separate from the development server.

```powershell
$env:CLIENT_URL = "http://localhost:4173"
npm --prefix server run dev
```

```powershell
$env:AI_COMMENTARY_ENABLED = "false"
$env:AI_SUMMARY_ENABLED = "false"
npm --prefix server run dev:simulator
```

```powershell
$env:VITE_API_URL = "http://localhost:5000/api"
$env:VITE_WS_URL = "ws://localhost:5000/ws"
npm --prefix client run build
Push-Location client
.\node_modules\.bin\vite.cmd preview --port 4173 --strictPort
Pop-Location
```

Open `http://localhost:4173/`. Check the active worker, Cache Storage and
the saved sequence in DevTools → Application. Go offline before opening
**Scorecard**, switch innings and reload. To check reopening, keep the
browser or device offline across restart and use the same profile. Let the
simulator advance, reconnect, then compare the new saved card to
`GET /api/matches/demo/scorecard`. Check that one socket resumes at the
saved cursor and the missed sequences arrive in order.

[Install](docs/screenshots/pwa-install.png) · [Online](docs/screenshots/pwa-online.png) ·
[Offline](docs/screenshots/pwa-offline.png) · [Refresh](docs/screenshots/pwa-refresh.png) ·
[Reopen](docs/screenshots/pwa-reopened.png) · [Mobile](docs/screenshots/pwa-mobile.png) ·
[Reconnecting](docs/screenshots/pwa-reconnecting.png) · [Synchronized](docs/screenshots/pwa-synchronized.png)

### Client synchronization

RTK Query handles health, authentication, match requests, scorecards, REST
replay and admin simulation. Protected requests use the in-memory bearer
token. Logging out clears the session and RTK Query cache. The live match
remains public; logout and authentication expiry do not disconnect its socket.
The JWT is never persisted. A page refresh discards credentials and requires a
new sign-in.

1. On page load, the client checks for a validated IndexedDB scorecard.
   With a complete card, it confirms reachability via `GET /api/matches/demo`
   and opens one socket at the saved sequence. The server head is the replay
   boundary. With only a partial localStorage score or no card, the client
   starts from the fresh server snapshot's `currentSeq`.
2. The match slice owns the live scoreboard. It accepts only the next ball,
   stores the supplied score and advances the cursor in the same action.
   It keeps up to 200 recent deliveries from the current run. A new run clears
   previous-run data and continues the match-wide sequence.
3. Ball events describe the players involved in a delivery. Changes to
   players, innings, match runs and chase details trigger a coalesced snapshot
   refresh. Only a response for the selected match at the processed sequence
   can update these details. The browser never calculates the official score.
4. During reconnect, the middleware resumes from the last processed sequence.
   A fresh snapshot provides a catch-up boundary. The client waits for the
   ordered messages to reach that boundary. No completion frame is required.
   A sequence gap first requests WebSocket replay. Repeating the same gap
   triggers a REST replay from the processed cursor, checked one ball at a time.
5. The scoreboard remains visible offline. Unexpected disconnects and code
   1013 use exponential backoff with jitter capped at 30 seconds. Code 1008
   reloads an authoritative cursor once. A repeated rejection stops automatic
   retries until the user retries manually. Automatic reconnects stop after
   eight retries. Saved-card recovery verifies the authoritative scorecard
   against the replayed match and attempts persistence before showing
   **Connected**. Switching matches or unmounting
   removes old socket handlers, browser listeners, network requests and timers.

The live tables and **Scorecard** share an RTK Query request to
`GET /api/matches/demo/scorecard`. The client coalesces rapid deliveries during
catch-up and checks the match run before using the response. Innings selection
uses the innings present in the server response; active batters and bowler are
highlighted only when that innings is current. A dash marks a figure that is
unavailable, such as economy before the bowler's first legal delivery.

The optional `localStorage` entry `krikbuzz:score:v1:<matchId>` contains a
public score, the batting team ID, any chase target, the matching cursor
and the save time in one write. Invalid entries are
discarded. The application works without browser storage. Tokens, passwords
and historical delivery lists stay out of this cache.

### Check browser recovery

Open the browser Network panel and filter WebSockets by `/ws?matchId=demo`.
Note the latest ball frame's `seq` in DevTools and select **Offline**.
Confirm the score stays visible, the live label disappears and the banner
offers **Retry**. Keep the simulator running for several balls, then restore
the network. Check that one match socket resumes from the recorded sequence
and receives the intervening balls in order. Confirm the commentary and player
figures update. Compare the score at the same sequence with the API from PowerShell.

```powershell
$snapshot = Invoke-RestMethod http://localhost:5000/api/matches/demo
$snapshot.currentSeq
$snapshot.currentInnings | Select-Object totalRuns, wickets, overs, runRate
```

## Verify

From `server`:

```powershell
npm test
npm run typecheck
npm run build
```

For realtime integration tests and the bounded local fan-out check, start
Redis and migrate the isolated test database as described below. From
`server`, run

```powershell
npm test -- tests/websocket tests/realtime
npm run smoke:fanout
npm run smoke:reconnect
```

Each run uses a random Redis prefix for channels and BullMQ queues, and
isolated match records.
The fan-out script opens a loopback HTTP server on an ephemeral port, waits
for subscription and 50 native `ws` clients, then commits and publishes ten
deliveries. It tracks each client's sequences independently. Latency uses
the same monotonic clock immediately before publication and on receipt,
excluding transaction time. The report includes missing, duplicate and
out-of-order counts, mean, P95, P99 and maximum latency. Any delivery
anomaly or maximum latency of at least 1,000 ms fails the check. Both scripts
close the sockets, hub, HTTP listener, publisher, queue producers and Prisma
in cleanup, then exit naturally. Only the generated test fixtures are removed.
The shutdown regression test also runs each command in a child process with
both producers open.

The reconnect check uses 50 clients and 30 deliveries. It disconnects 20
fans after ball 10 and rejoins them after ball 20. It holds the first
historical page until ball 21 has reached the continuous watchers and is
buffered during replay. The report shows this controlled overlap separately.
Replay time runs from the reopened socket to receipt of ball 20, including
the hold. Live latency excludes the 200 historical observations. The check
expects 1,500 unique observations, including 900 for the 30 continuous fans.
It also samples three active-room checks with 50 connected sockets.
Query time includes the local Prisma round trip and excludes fan-out and
any extra page reads needed for repair.

Backend integration tests use `TEST_DATABASE_URL`, which must point to an
isolated database whose name ends in `_test`. Create it once in the Docker PostgreSQL
container if it does not exist, then apply migrations to that database without
resetting it:

```powershell
docker compose exec postgres psql -U krikbuzz -d postgres -c "CREATE DATABASE krikbuzz_test;"
Push-Location server
$testDatabaseUrl = (Get-Content .env | Where-Object { $_ -like "TEST_DATABASE_URL=*" } | Select-Object -First 1).Substring("TEST_DATABASE_URL=".Length)
$env:DATABASE_URL = $testDatabaseUrl
npx prisma migrate deploy
Remove-Item Env:DATABASE_URL
npm test
Pop-Location
```

If `krikbuzz_test` already exists, skip the `CREATE DATABASE` command. Tests
create isolated records and do not clear or reset either database.

From `client`:

```powershell
npm test
npm run typecheck
npm run build
```

## Cricket scoring engine

The backend scoring engine is pure TypeScript: it applies supported deliveries
to an immutable input state and returns scoring, over, innings, and match
events. It currently supports legal batter runs, one-run wides, one-run
no-balls, and standard striker wickets; complex dismissals, byes, leg-byes, and
free hits are intentionally out of scope. The weighted generator accepts an
injectable random source, and bowler selection limits each bowler to
`ceil(innings overs / 5)` overs while avoiding consecutive overs and preserving
a feasible remaining allocation.

Run its focused tests from `server` with:

```powershell
npx vitest run tests/cricket/scoring.test.ts
```

## Transactional delivery persistence

`simulateNextDelivery(matchId, options?)` restores the active innings and over
from PostgreSQL, generates and scores exactly one ball, then saves the ball,
scoreboard state, and match-wide sequence number in one Prisma transaction.
The match row is locked before the active over row so concurrent requests for
the same match cannot allocate duplicate sequences or overwrite scores.
The Prisma PostgreSQL adapter enables `pg` pipelining because Prisma can
issue several related reads on a single transaction connection at once.
This avoids the deprecated implicit query queue in `pg` 8.23.

An over ending because an innings ended early is stored as `COMPLETED` with its
actual run and legal-ball totals; `legalBalls < 6` distinguishes this terminal
partial over from a completed prediction over. The next innings is initialized
in the same transaction after the first innings, while a completed second
innings closes the current `MatchRun`. No automatic next run is created.

Run the persistence integration tests from `server` with:

```powershell
npx vitest run tests/simulator/delivery.test.ts
```
