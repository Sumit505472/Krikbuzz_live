# Krikbuzz Live

Krikbuzz Live is a real-time cricket match centre. The repository has
independent npm packages in `client` and `server`.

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
waits for the active delivery, then releases the advisory lock.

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

## Start the web client

In another terminal:

```powershell
Push-Location client
npm install
npm run dev
```

Vite prints the local client URL (normally `http://localhost:5173`). The client
is currently a placeholder; product functionality will be added in later
implementation steps.

## Verify

From `server`:

```powershell
npm test
npm run typecheck
npm run build
```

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

An over ending because an innings ended early is stored as `COMPLETED` with its
actual run and legal-ball totals; `legalBalls < 6` distinguishes this terminal
partial over from a completed prediction over. The next innings is initialized
in the same transaction after the first innings, while a completed second
innings closes the current `MatchRun`. No automatic next run is created.

Run the persistence integration tests from `server` with:

```powershell
npx vitest run tests/simulator/delivery.test.ts
```
