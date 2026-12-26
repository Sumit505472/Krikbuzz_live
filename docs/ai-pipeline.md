# Step 14A.2 · AI pipeline reliability

## What failed

- BullMQ 6.9.1 rejected `ai-summary:demo:INNINGS_1:innings1:summary1` with `Error: Custom Id cannot contain :` in `Job.validateOptions` at `bullmq/dist/cjs/classes/job.js:922`. The producer attempted a five-part custom ID. Redis never accepted the job and the outbox stayed pending. The old three-part commentary IDs happened to pass the installed version's compatibility check for repeatable jobs.
- Scoring created a second-innings summary without an outbox. The final job could only copy its result to that row if it carried an innings ID, which was null. Reusing a nullable final row also overwrote the sequence on later simulator runs. The old worker read the most recent scorecard for historical work.
- The worker startup check constructed the wrong Windows file URL. A one-time scan of pending records missed interrupted jobs and jobs lost from Redis. Separate writes to the outbox and summary could disagree after interruption.
- Importing the delivery service opened two Redis connections through its BullMQ producers. Both WebSocket smoke scripts delivered the expected messages, then hit their 60-second watchdogs because those connections were still open.
- Summary updates have no ball cursor. A reconnect could miss the last update with no later ball to trigger a read. The innings summary route also passed both route parameters to a strict single-ID validator, producing HTTP 400.

## How the repair works

1. Scoring commits each delivery and eligible outboxes in PostgreSQL. The end of innings one stages one summary. The end of innings two stages its own summary and a final result. This allows up to three independent generation requests per match before retries. The final row uses the second innings ID internally so the existing composite unique index protects each run. The API keeps `inningsId: null` for the final summary.
2. After commit, dispatch uses the job kind and base64url encoding of the immutable outbox ID. The same outbox always has the same BullMQ ID. Existing commentary jobs are reused when their payload identifies the same row. Development queue names and prefix are unchanged. Tests use an isolated Redis prefix.
3. Workers check due rows on startup and every ten seconds without overlapping scans. A queued or processing claim becomes eligible for a Redis check after 30 seconds. Waiting, active and delayed jobs stay under BullMQ control. An absent job can be recreated. A retained finished job is retried only if PostgreSQL still shows the unfinished claim. A completed summary is never generated again.
4. Recovery restores missing outboxes and the missing final for a pending second innings. The final delivery sequence identifies the original run for legacy records with a null innings ID. No migration, reset, Redis flush or removal of existing data is required.
5. A worker claims work and persists its attempt count in a transaction. Conditional updates prevent stale attempts from overwriting a later result. Exponential backoff and a durable attempt budget bound generation. A permanent provider error saves a deterministic summary with an error note, or keeps the original ball commentary with an explicit failed generation status. A terminal failure to build the underlying facts marks the summary failed.
6. After the result and outbox commit together, Redis Pub/Sub carries the update to the WebSocket hub. The Summary tab refreshes via RTK Query on notification, reconnect and mount. The assistant uses the current run and sequence for recent deliveries and derives evidence on the server.
7. Producers open lazily and BullMQ owns their Redis connections. Worker shutdown stops the scan timer, awaits any scan and drains active work. Standalone workers close their producer, publisher and database. Smoke scripts own no workers. Their cleanup closes clients, the hub and its subscriber and timers, the HTTP listener, publisher, both producers and Prisma. The child-process regressions deliberately open both producers and require each script to finish by itself.

## Development data recovery

The local `demo` was at sequence **1878** throughout. Before recovery, five summaries and three outboxes were pending. Two second-innings records lacked outboxes. With Gemini disabled, the summary worker preserved all five IDs, restored the missing final at sequence 1481 and completed the following rows. A second dispatch returned zero.

| Sequence | Summary | Actual result | Summary / outbox | Attempts |
| --- | --- | --- | --- | --- |
| 1481 | INNINGS_2 | Delhi 192/4 | COMPLETED / COMPLETED | 1 |
| 1481 | MATCH | Mumbai won by 23 runs | COMPLETED / COMPLETED | 1 |
| 1610 | INNINGS_1 | Mumbai 198/6 | COMPLETED / COMPLETED | 1 |
| 1733 | INNINGS_2 | Delhi 193/7 | COMPLETED / COMPLETED | 1 |
| 1733 | MATCH | Mumbai won by 5 runs | COMPLETED / COMPLETED | 1 |
| 1859 | INNINGS_1 | Mumbai 211/2 | COMPLETED / COMPLETED | 1 |

All six used `DETERMINISTIC`. There were zero outstanding summaries. The existing 299 queued development commentary records were left intact to keep synthetic commentary out of the user's match. Recovery targets outstanding work and associated missing finals. It does not generate a full historical archive.

## Complete T20 browser verification

The production builds ran locally with PostgreSQL in the isolated test database, Redis, BullMQ, the real scoring simulator, Express, native WebSockets and Chromium. A temporary browser runner intercepted the Gemini SDK transport locally before any external request. It returned responses derived from the supplied facts and injected provider failures. No real key, paid service or deployment was used.

**Mumbai Mavericks 189/8 beat Delhi Titans 185/5 by four runs.** Both teams played 20 overs. The target was 190. The 250 deliveries included 240 legal balls. The following three unique results remained in PostgreSQL after the test suite.

| Type | Sequence | Source | Attempts | Highlights | Summary / outbox |
| --- | --- | --- | --- | --- | --- |
| INNINGS_1 | 128 | AI (mock) | 1 | 3 | COMPLETED / COMPLETED |
| INNINGS_2 | 250 | DETERMINISTIC (injected failure) | 2 | 3 | COMPLETED / COMPLETED |
| MATCH | 250 | AI (mock) | 1 | 3 | COMPLETED / COMPLETED |

- The desktop client received 250 ball events, 250 commentary updates and three summary updates. The open Summary tab made four reads including the initial empty state. The first summary appeared during the chase. There were no duplicate or unresolved summaries.
- With all-event commentary enabled, 249 outboxes completed. The forced failure at sequence 2 exhausted two attempts, retained the original deterministic line and published it. That one outbox was `FAILED`. No commentary was pending, queued or processing for this run.
- The assistant answered a score question deterministically at 9/0, returned mocked analysis at 10/0, and showed the temporary-unavailability response on a forced failure. All three answers rendered with three pieces of database evidence.
- A mobile client disconnected before scoring and recovered all three summaries after the final ball. A desktop reload also recovered them. Both viewports refetched with HTTP 200 on another reconnect. The summary list and every innings-specific GET returned the expected IDs in both databases.
- Analytics reached sequence 250 with status `completed` and the final 100% / 0% result for Mumbai and Delhi. Chromium recorded no page errors. Disconnecting during an unrelated leaderboard stream produced a server-side `Cannot call write after a stream was destroyed` log. The leaderboard handler is outside this change.

[Desktop Summary tab, 1440 px](screenshots/summaries-desktop.png) · [Mobile Summary tab, 390 px](screenshots/summaries-mobile.png)

## Regression checks

| Check | Observed result |
| --- | --- |
| Fan-out | 50 clients, 500/500 deliveries, max 20.88 ms, natural exit 0 |
| Reconnect | 50 clients, 20/20 rejoined, 1,500/1,500 unique observations, max live 27.23 ms, natural exit 0 |
| Delivery anomalies | Zero missing, duplicate, invalid or out-of-order events in both checks |
| Server | 328 tests passed in 29 files, up from 316 |
| Client | 139 tests passed in 9 files, up from 138 |
| TypeScript and production builds | Passed in both projects |

The integration suite covers invalid and legacy IDs, uniqueness, competing producers, separate simulator runs, interrupted processing, a retained finished Redis job, an actual worker replacement during a delayed retry, mocked assistant evidence, provider failures and natural smoke shutdown. Browser verification was a separate local run.

### Manual checks

With local Redis and migrated PostgreSQL available, set `TEST_DATABASE_URL` in `server/.env` to an isolated database ending in `_test`. From the repository root run the following PowerShell commands. The test setup clears Gemini credentials.

```powershell
npm --prefix server test -- tests/summary/pipeline.test.ts tests/realtime/shutdown.test.ts
npm --prefix server run smoke:fanout
npm --prefix server run smoke:reconnect
npm --prefix server test
npm --prefix client test
npm --prefix server run typecheck
npm --prefix client run typecheck
npm --prefix server run build
npm --prefix client run build
```

To run the deterministic summary worker against the configured local database, use a separate PowerShell session. This processes due summary work. Stop with Ctrl+C.

```powershell
$env:AI_SUMMARY_ENABLED = "false"
npm --prefix server run start:summary-worker
```

With the local API running, inspect the persisted results. Use the configured API port if it differs.

```powershell
$api = "http://localhost:5000/api/matches/demo"
$rows = (Invoke-RestMethod "$api/summaries").summaries
$rows | Format-Table type, asOfSequence, status, source, headline
$rows | Where-Object inningsId | ForEach-Object {
  Invoke-RestMethod "$api/innings/$($_.inningsId)/summary" | Select-Object id, type, status
}
```

In the browser open **Summary**, go offline, reconnect and verify that the persisted cards return even without a new delivery. Compare the scores and outcome with **Analytics**.

## Original challenge audit

The [challenge](../PROBLEM_STATEMENT.md) lists three explicit bonuses. The evaluation line awards +30 for “Any bonus feature, working live”. G1 (two hubs using Redis) and G2 (three-highlight innings summaries) are listed separately under “Good to have”. No bonus was implemented. Estimates assume one developer and include focused testing.

| Recommended order | Exact requirement | Existing implementation | Missing work | Estimate |
| --- | --- | --- | --- | --- |
| 1 | Voice "Ask the match". | Text assistant, API and evidence exist. | Microphone consent, speech input, editable transcript and unsupported-browser handling. | 0.5–1 day |
| 2 | A PWA that works offline for the scorecard. | The latest scoreboard is cached and live sessions can reconnect. | Manifest, service worker, cached app shell and full scorecard, freshness labels and refresh on reconnect. | 1.5–2 days |
| 3 | Push notifications for wickets. | Connected clients receive wicket events. | Opt-in, service worker, subscription storage, Web Push delivery, per-wicket deduplication and expiry handling. | 2–3 days |

## Files changed in this step

Paths below exclude earlier analytics work already in the workspace.

| File | Change and responsibility |
| --- | --- |
| `server/src/queue/aiQueue.ts` | New shared ID encoder, lazy producer, retry checks and due-row filter. |
| `server/src/queue/commentary.queue.ts`, `server/src/queue/summary.queue.ts` | Configure each queue and expose its lifecycle. |
| `server/src/queue/commentary.dispatch.ts` | Reuse compatible legacy commentary jobs and guard against races. |
| `server/src/queue/summary.dispatch.ts` | Reconcile due work, preserve the event sequence and skip completed output. |
| `server/src/workers/runtime.ts` | New shared worker startup, recovery scheduling and shutdown. |
| `server/src/workers/commentary.worker.ts` | Bound retries, scope context and save commentary before publication. |
| `server/src/workers/summary.worker.ts` | Claim, generate, fall back, commit and publish summary results. |
| `server/src/services/summaryOutbox.service.ts` | New idempotent staging and recovery for older records. |
| `server/src/services/summary.service.ts` | Resolve the original run and generate accurate targets, results and highlights. |
| `server/src/services/scorecard.service.ts` | Support reads for an explicit match run. |
| `server/src/services/matchAssistant.service.ts` | Scope evidence and recent deliveries, including on failure. |
| `server/src/controllers/match.controller.ts` | Preserve final-summary API shape, order history and validate innings requests. |
| `server/src/simulator/delivery.service.ts` | Stage all three outboxes with scoring and dispatch after commit. |
| `server/src/simulator/simulator.runner.ts`, `server/src/server.ts` | Close owned producers on shutdown. |
| `server/tests/realtime/fanout.smoke.ts`, `server/tests/realtime/reconnect.smoke.ts` | Close producers in cleanup and remove forced exits. |
| `server/tests/realtime/shutdown.test.ts` | New child-process shutdown regressions. |
| `server/tests/summary/pipeline.test.ts` | New PostgreSQL and BullMQ integration coverage with mocked generation. |
| `client/src/middleware/websocketMiddleware.ts` | Refresh summaries after reconnect. |
| `client/src/components/summary/MatchSummary.tsx` | Refresh on mount and show terminal failure explicitly. |
| `client/src/tests/websocket.test.tsx` | Verify updates and reconnect without a new ball. |
| `README.md`, `docs/analytics.md` | Correct the operating instructions and link the earlier findings to the fixes. |
| `docs/ai-pipeline.md` | New recovery guide, verification record and audit. |
| `docs/screenshots/summaries-desktop.png`, `docs/screenshots/summaries-mobile.png` | New browser captures of the completed T20. |
