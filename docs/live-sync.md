# Live dashboard synchronization

## What caused the delay

A new browser already used the committed snapshot sequence. A browser with a valid IndexedDB card restored the old run, waited for storage, fetched the head and used that head only as a replay target. The middleware still opened its socket at the saved sequence. It dispatched a score change and a timestamp update and wrote local storage for each missed ball. A separate scorecard path also requested the replay API to reconstruct earlier wickets.

Online loads now start with the authoritative snapshot. The first render uses its score and at most 12 current-run deliveries. The socket uses the same committed sequence. The hub joins the room before reading the replay boundary, so a delivery committed during the handoff is included. Chat, AI, analytics, standings and scorecard persistence are outside the scoreboard startup path.

For a short outage in an open tab, the browser checks the head, resumes at its last contiguous sequence and applies the ordered batch with matching snapshot details. The limit is 12 balls, the size of the snapshot window. Larger gaps, repeated gaps, restored offline pages and run changes use the latest snapshot. The dashboard opts into replay boundary messages. Standard socket clients and explicit REST requests can still retrieve the entire history.

## Measured locally

The test used the production Vite bundles in headless Chromium, the compiled Express application and real WebSocket hub on loopback, an isolated PostgreSQL 18 cluster and a separate Redis 7 instance. The simulator produced a completed 240-ball game. The fixture copied that completed game into distinct runs with new IDs and contiguous sequences. The simulator then scored the active run. Tests advanced deliveries on demand to control the timing of network interruptions. No external AI requests were made.

At sequence **25,310** the database held 105 completed runs with 25,200 balls and a current run with 110 balls. The visible target was **130/6 at 18.2 overs**. Both bundles received the same data. The stale test restored an actual scorecard and local score saved at sequence 12 from the first run.

| Browser state | Build | Initial since | First current score | Connected | Replayed ball frames | Score changes including first render |
|---|---|---:|---:|---:|---:|---:|
| New visitor | Before | 25310 | 183 ms | 225 ms | 0 | 1 |
| New visitor | After | 25310 | 242 ms | 313 ms | 0 | 1 |
| Current card | Before | 25310 | 70 ms | 194 ms | 0 | 1 |
| Current card | After | 25310 | 106 ms | 114 ms | 0 | 1 |
| Stale card | Before | 12 | 98,526 ms | 98,732 ms | 25,298 | 25,299 |
| Stale card | After | 25310 | 125 ms | 187 ms | 0 | 1 |

Times are individual observations from navigation start to DOM updates for the current score and the Connected indicator. A browser observer counted score and over changes, socket opens, incoming ball frames, score writes and animations. The original stale page first showed 12/0 at 2.0 overs after 40 ms. It opened a replacement socket at 8,498 during catch-up. Of its replay frames, 25,188 belonged to previous runs and 110 to the current one. Snapshot rows and scorecard statistics are excluded from the replay count.

After further recovery checks, the final build was tested at **50,684** with the same score and overs. New, warm and stale loads respectively showed the current score in 219, 104 and 99 ms and reported Connected in 284, 153 and 158 ms. Each opened one socket at 50,684, rendered one score and received zero replay frames. These measurements cover local conditions. EC2, public network latency and the production TLS proxy were not measured.

## Verification

- The browser paged back to delivery 0.1 through five earlier-commentary requests and displayed all 110 deliveries. The dashboard did not request `/balls`.
- An offline reload restored the scorecard, both player tables, six wickets and the offline indicator. Reopening the connection after two deliveries used the new head.
- A three-ball interruption including a wicket and two boundaries recovered in one score update with no animations. The next live four animated. The final run took 59 ms for the short gap and 47 ms for a 24-ball gap spanning innings.
- Two deliveries committed between reading the snapshot and opening the socket arrived in sequence and produced one score change. A separate 25,233-ball outage moved from 25,354 to 50,587 in 39 ms with no intervening replay. The original 25,200 delivery IDs and count were unchanged.
- The next run began automatically at 6/0 with one delivery. The browser checked the scorecard, commentary, analytics, assistant conversation, new answer and separate archive. Prediction and leaderboard responses matched the new run. There was at most one active socket.
- Explicit `since=0` REST and standard WebSocket clients each received every ball in order at 25,310 and again at 50,587 across 213 runs. The full replay paths still scale with the requested history.
- Client tests passed 178/178. Server tests passed 337/337. Both TypeScript checks and production builds passed. The 50-client fan-out test received 500/500 events with 27.51 ms maximum latency. The reconnect test received 1,500/1,500 unique observations with all 20 reconnects successful, 116.76 ms maximum replay completion and 27.38 ms maximum live latency. Neither test reported a gap, duplicate or ordering error.

## Manual checks

Use a running local instance. For HTTPS and service-worker testing with the isolated Compose overlay, follow the [verification setup](deployment.md#windows-powershell-local-verification). Run the server suite only with a dedicated `TEST_DATABASE_URL` ending in `_test` and a test Redis instance.

```powershell
npm --prefix client run typecheck
npm --prefix client test
npm --prefix client run build
npm --prefix server run typecheck
npm --prefix server test -- --maxWorkers=2
npm --prefix server run build
npm --prefix server run smoke:fanout
npm --prefix server run smoke:reconnect
```

With a running development API and simulator, check the current run and the explicit replay cursor.

```powershell
$base = 'http://localhost:5000/api/matches/demo'
$head = Invoke-RestMethod $base
$head.currentInnings | Select-Object totalRuns,wickets,overs
$head | Select-Object currentMatchRunId,currentSeq
if ($head.last12Deliveries.Count) {
  $before = $head.last12Deliveries[0].seq
  Invoke-RestMethod "$base/commentary?runId=$($head.currentMatchRunId)&before=$before"
}
Start-Sleep -Seconds 5
(Invoke-RestMethod "$base/balls?since=$($head.currentSeq)").balls | Select-Object seq,matchRunId
```

In Chromium, compare the first match response with the socket query. Verify **More → Commentary → Show more** and **More → Summary → View previous matches**. Disconnect for three balls with the tab open. Then repeat after an offline reload. The former should recover one batch and the latter should connect at the new snapshot sequence. On the local TLS verification stack, run `node deploy/verify/browser.mjs` for the offline browser assertions.

## EC2 update

Run only after the reviewed source is present in `/opt/krikbuzz` with the existing protected `.env.production`, production domain and `AI_COMMENTARY_MODE=KEY_EVENTS`. Use a unique release image tag as described in the [deployment guide](deployment.md#redeploy-and-roll-back). The API goes first so the new frontend can request commentary and replay boundaries. The frontend is served by Nginx. No schema change or worker restart is required.

```bash
cd /opt/krikbuzz
kb() { docker compose -p krikbuzz-prod --env-file .env.production -f docker-compose.prod.yml "$@"; }
kb config -q &&
kb build api nginx &&
kb up -d --no-deps --no-build --force-recreate --wait api &&
kb up -d --no-deps --no-build --force-recreate --wait nginx &&
kb exec -T nginx nginx -t &&
kb ps api nginx &&
curl -fsS "https://$(kb exec -T nginx printenv DOMAIN)/api/ready"
```

Existing connections may briefly reconnect. Installed PWAs using the previous shell need to accept **Refresh app**. Do not run a stack-wide restart for this change.

## Changed files

All paths below are relative to the repository root. This report is the only new tracked source document.

| File | Responsibility |
|---|---|
| `client/src/middleware/websocketMiddleware.ts` | Online bootstrap, offline-only cache reads, single socket, ordered batch recovery and retry |
| `client/src/features/match/matchSlice.ts` | Atomic replay, live animation sequence, run reset and commentary merge |
| `client/src/features/match/matchSelectors.ts` | Select a timestamp belonging to the displayed delivery |
| `client/src/features/match/scorecardStore.ts` | Validate the saved sequence and card without reconstructing wickets from replay |
| `client/src/features/match/useLiveScorecard.ts` | Share wicket details with the scorecard |
| `client/src/features/match/useOfflineScorecard.ts` | Persist a matching public scorecard from the API |
| `client/src/features/predictions/leaderboardSlice.ts` | Clear stale standings on recovery or run change |
| `client/src/services/contracts.ts` | Types for optional scorecard sequence and wickets |
| `client/src/services/matchApi.ts` | Commentary, expanded scorecard and run-specific summary requests |
| `client/src/components/match/LiveScoreboard.tsx` | Animate only live delivery sequences |
| `client/src/components/commentary/CommentaryFeed.tsx` | Load earlier pages on request and show retry errors |
| `client/src/components/assistant/MatchAssistant.tsx` | Cancel obsolete requests and clear conversation state when the run changes |
| `client/src/components/summary/MatchSummary.tsx` | Separate current summaries from previous matches |
| `client/src/pages/MatchPage.tsx` | Reset the summary selection on rollover |
| `server/src/routes/match.routes.ts` | Register commentary pagination |
| `server/src/validators/match.validator.ts` | Validate run and cursor parameters |
| `server/src/controllers/match.controller.ts` | Handle commentary, optional wicket details and the summary filter |
| `server/src/services/match.service.ts` | Bound indexed delivery reads and isolate the current run |
| `server/src/services/scorecard.service.ts` | Derive wicket records from the existing scorecard transaction |
| `server/src/services/matchAssistant.service.ts` | Scope cached and concurrent answers by run |
| `server/src/websocket/sequence.ts` | Announce SQL replay boundaries to opted-in browsers |
| `client/src/tests/dashboard.test.tsx` | Verify pagination and assistant reset |
| `client/src/tests/pwa.test.tsx` | Verify offline restore and stale-cache isolation |
| `client/src/tests/summary.test.tsx` | Verify current-run filtering |
| `client/src/tests/websocket.test.tsx` | Exercise batch, race, gap and reconnect behavior |
| `server/tests/matches/match.test.ts` | Check query bounds, rollover and optional scorecard fields |
| `server/tests/websocket/replay.test.ts` | Check opt-in replay announcements and unchanged ball frames |
| `deploy/verify/browser.mjs` | Assert initial and restored socket cursors against server snapshots |
| `README.md` | Describe public query options and manual behavior |
| `ARCHITECTURE.md` | Document the recovery protocol, storage and AI cache identity |
| `docs/live-sync.md` | Record measurements, validation and targeted deployment commands |
