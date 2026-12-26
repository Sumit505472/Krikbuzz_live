# Match analytics

Open **Analytics** on the public match dashboard. The live score and other tabs
continue using the existing WebSocket. No Gemini calls, model training, external
cricket feed, new database table or additional worker are involved.

## Reading the charts

- The two percentages refer to the defending team (first innings) and chasing
  team (second innings). Colors follow the scoreboard. A dashed line distinguishes
  the second series. The horizontal axis counts chase deliveries including extras.
  Each point also reports cricket overs and the score.
- Manhattan shows runs per over. A pink dot marks one or more wickets, including
  wicket maidens. Inspect the over for the wicket count. The worm shows cumulative
  runs. Both charts default to the latest over of the chase once it starts.
- The rate chart compares current and required runs per over at the last
  recorded delivery of each chase over. The current over updates in place.
  Incomplete overs use their actual legal-ball counts. A dash means the value
  is unavailable. Current rate is undefined before a legal ball. Required rate
  is zero on reaching the target and undefined after an unsuccessful chase.
- Hover, tap, or focus a chart. Arrow keys move one point, Home and End jump
  to the limits, and Escape returns to the default comparison. A persistent
  readout and accessible value text describe the selected point.
- The innings selector controls both phase totals and partnership cards.
  Partnerships include team extras and the wicket delivery. Only legal balls
  count toward their denominator, even though the individual batting scorecard
  counts a no-ball as a ball faced. Strike changes leave the stand intact.
- A T20 powerplay covers overs 1–6, middle overs 7–15 and death overs 16–20.
  For other lengths, the first 30% and final 25% of overs are rounded to
  the nearest whole over, each with a one-over minimum if space permits.
  Powerplay takes precedence in a one-over match. These are analytical groups.
- Events mark each wicket, the first delivery taking an over to at least 15
  runs, the first 50 runs of a stand and every 50 team runs. They report the
  actual over and delivery ordinal, including illegal deliveries. A single
  delivery can trigger several events. No event implies causation.

## Win probability

This is an **uncalibrated heuristic estimate**. It assumes the same underlying
pace for both teams, without player strength, venue or pitch data. Nothing is
estimated during the first innings or before the first chase delivery. A missing
target gives no estimate. An abandoned match has no current estimate.

For each chase delivery, let `R` be the runs so far, `B` the legal balls used,
`L = 6 × maxOvers − B`, and `W` the wickets lost. Use `r` and `b` for runs and
legal balls in the last **12 deliveries**, or all chase deliveries so far if
fewer. Wides and no-balls contribute all their runs and zero legal balls.
The following constants are design assumptions for this simulator.

```text
base = 9.25 runs/over
current = (6R + 36 × base) / (B + 36)
recent = (6r + 18 × base) / (b + 18)
expectedLosses = min(6, 0.3 × maxOvers) × B / (6 × maxOvers)
resources = 0.45 × (expectedLosses − W)
pace = 0.78 × base + 0.15 × current + 0.07 × recent + resources + phase
required = 6 × (target − R) / L
margin = (pace − required) × L / 6
z = margin / (1.6 × sqrt(L) + 0.5)
chasing = clamp(round(100 / (1 + exp(−z))), 1, 99)
defending = 100 − chasing
```

The phase adjustment moves linearly from +0.1 to −0.2 over the powerplay,
stays at −0.2 in the middle and rises to +0.6 in the death overs. Progress
within a phase is measured in legal balls. Smoothing the two rates toward
the assumed pace limits early swings. The uncertainty scale shrinks as balls
run out, so a late boundary can still matter substantially.

The scoring engine checks the result before this formula runs. A win sets
the winner to 100 and the loser to 0. A tie has its own `tie` kind and a
50/50 chart endpoint solely to preserve normalization. The dashboard says
**Match tied**. These terminal points encode results.

## API and data flow

`GET /api/matches/:id/analytics` is public and takes no query parameters.
The latest run's status is authoritative for a looping match. The match-wide
sequence continues between runs. Here is an example for a scheduled match
with no run.

```json
{
  "matchId": "upcoming",
  "matchRunId": null,
  "asOfSequence": 0,
  "status": "scheduled",
  "probability": null,
  "probabilityHistory": [],
  "innings": [],
  "keyEvents": []
}
```

This is an **abridged** response from the first completed local simulator run.
Only the final history point, the second innings with its last over, stand
and phase, and one event are shown.

```json
{
  "matchId": "demo",
  "matchRunId": "cmy48u3jz0000m0v1rmq7cuci",
  "asOfSequence": 250,
  "status": "completed",
  "probability": { "kind": "win", "defending": 100, "chasing": 0 },
  "probabilityHistory": [
    { "seq": 250, "overs": "20.0", "runs": 174, "wickets": 9, "kind": "win", "defending": 100, "chasing": 0 }
  ],
  "innings": [{
    "inningsNumber": 2,
    "battingTeam": { "id": "team-delhi-titans", "name": "Delhi Titans", "abbreviation": "DT" },
    "target": 187,
    "overs": [
      { "over": 20, "runs": 10, "legalBalls": 6, "runRate": 8.7, "wickets": 0, "cumulativeRuns": 174, "requiredRunRate": null }
    ],
    "partnerships": [
      { "runs": 37, "legalBalls": 26, "runRate": 8.538461538461538, "batters": ["Abeer Dutta", "Ritvik Anand"] }
    ],
    "phases": [
      { "name": "Death", "fromOver": 16, "toOver": 20, "runs": 38, "legalBalls": 30, "runRate": 7.6, "wickets": 2 }
    ]
  }],
  "keyEvents": [
    { "seq": 223, "innings": 2, "over": 16, "deliveryNumber": 5, "type": "wicket", "description": "Vivaan Suri out at 137/9" }
  ]
}
```

At sequence 198 in that run, the live probability field was
`{"kind":"heuristic","defending":76,"chasing":24}`.

1. A short repeatable-read query captures the run, sequence, innings metadata
   and totals. A Redis entry keyed by schema version, match, run, sequence
   and status expires after 30 seconds. Cache failures log a warning and
   trigger computation from the database.
2. On a miss, a bounded Prisma read fetches only that run's delivery fields
   through the captured sequence, with related names and overs loaded in bulk.
   There is no query per delivery. Immutable scoring fields allow this read
   to run outside the metadata transaction. Analytics never runs inside the
   simulator or scoring transaction.
3. Each innings is processed in order. Running totals must match the stored
   after-delivery snapshots and final innings totals. The rolling window
   subtracts an earlier snapshot. Final scores and winners are never inputs
   to earlier points. Work and output size grow linearly with the run.
4. The tab loads its code on demand. RTK Query requests a snapshot on opening
   and coalesces sequence updates over 250 ms with one request in flight.
   The client checks match, run and sequence before display. The chart
   components reuse the server's aggregates. The client had no chart
   dependency, so `@visx/shape` supplies tree-shakable React SVG line and bar
   components in the lazy chunk.

Invalid IDs or query parameters return 400, unknown matches 404 and inconsistent
scoring histories 409. The read checks one extra row and returns 422 for runs
above 2,000 deliveries to avoid silently truncating history.

## Local checks

Use the [project setup](../README.md) to configure and seed the database.
Run these from the repository root in separate PowerShell terminals with
PostgreSQL and Redis running. Set the AI flags in the API and simulator
terminals before starting either process. Leave AI workers stopped for this
check. Avoid provider-backed chat or assistant requests with real keys.

```powershell
# Terminal 1
$env:AI_COMMENTARY_MODE = "OFF"
$env:AI_COMMENTARY_ENABLED = "false"
$env:AI_SUMMARY_ENABLED = "false"
npm --prefix server run dev

# Terminal 2
$env:AI_COMMENTARY_MODE = "OFF"
$env:AI_COMMENTARY_ENABLED = "false"
$env:AI_SUMMARY_ENABLED = "false"
npm --prefix server run dev:simulator

# Terminal 3
npm --prefix client run dev

# Terminal 4
$base = "http://localhost:5000/api/matches/demo"
$analytics = Invoke-RestMethod "$base/analytics"
$analytics.probability
$analytics.innings | ForEach-Object { $_.overs | Format-Table }
$balls = (Invoke-RestMethod "$base/balls?since=0").balls
$balls | Where-Object { $_.matchRunId -eq $analytics.matchRunId -and $_.seq -le $analytics.asOfSequence -and $_.isWicket } |
  Select-Object seq, innings, over, deliveryNumber
```

Open [the dashboard](http://localhost:5173), select Analytics and inspect the
wicket dots against the filtered deliveries. During the chase, save a history
prefix, refresh or go offline briefly, and compare that prefix after recovery
within the same run. The looping simulator starts a fresh run on its next tick
after completion. Stop it at the result to inspect a stable final chart.

```powershell
npm --prefix server test -- tests/matches/analytics.test.ts
npm --prefix client test -- src/tests/analytics.test.tsx
npm --prefix server run typecheck
npm --prefix client run typecheck
npm --prefix server run build
npm --prefix client run build
```

[Desktop screenshot](screenshots/analytics-desktop.png) · [Mobile screenshot](screenshots/analytics-mobile.png)

## Step 14A.1 verification

The regression suites passed 316 server tests (17 new) and 138 client tests
(8 new). Both TypeScript checks and production builds passed. The lazy
analytics chunk measured 7.36 kB gzipped in this build.

Both standalone WebSocket smoke commands printed successful delivery metrics
and then hit their 60-second shutdown watchdogs. Repeating the same scripts
with the existing commentary and summary queue close functions called after
each script let both processes exit successfully. With 50 local clients, the
reruns delivered 500/500 fan-out events and 1,500/1,500 unique reconnect
observations with no missing, duplicate or out-of-order events. All 20
returning clients caught up. These local checks do not measure deployed
latency or concurrent analytics request capacity.

Two local T20 runs used the real simulator with a 190 ms delivery interval,
PostgreSQL, Redis, the production client build and headless Chromium. This
accelerated check used an isolated test database and no Gemini credentials.

| Check | First run | Second run |
| --- | --- | --- |
| Mumbai Mavericks | 186/8 | 162/4 |
| Delhi Titans | 174/9 | 166/4 in 18.4 overs |
| Result | Mumbai won by 12 runs | Delhi won by 6 wickets |
| Deliveries / wickets | 250 / 17 | 244 / 8 |
| Wides / no-balls | 9 / 1 | 11 / 1 |
| Chase history points | 126 | 117 |
| Sequence at browser refresh | 198 | 451 |
| Prediction points awarded | 3 | 10 |

The checks compared over totals, wickets, legal balls, cumulative scores,
rates and history points against saved balls, checked phase and partnership
totals, and compared earlier probability prefixes with later snapshots.
At sequences 193–194 a six moved Delhi from 24% to 33%. At 196–197 a
wicket moved Delhi from 35% to 25%. Both refreshes returned identical
snapshots. The second run replaced the first on the open socket. Chromium
went offline between sequences 379 and 388 and caught up on reconnection.
The screenshots show the second chase at 111/3 after 12 overs.

Commentary was present on all 494 deliveries. The score assistant returned
the current score and the leaderboard reflected the settled picks. Chat
history loaded. With Gemini disabled, posting returned the expected 503
`MODERATION_UNAVAILABLE`. Live AI generation and successful provider-backed
moderation were outside this check. Direct deterministic summary generation
worked, but the existing summary dispatcher used a custom job ID rejected
by BullMQ. Summary rows remained pending. The analytics changes leave
that separate pipeline untouched.

[Step 14A.2](ai-pipeline.md) subsequently fixed the dispatcher and smoke
shutdown issues and verified recovery with a complete T20.

The original challenge awards bonus credit for wicket push notifications,
an offline scorecard PWA or voice Ask the Match. Analytics is a separate
enhancement and makes no claim to those bonus points.

## File map

| File | Change and purpose |
| --- | --- |
| `server/src/services/winProbability.service.ts` | Added the chase heuristic and terminal result mapping. |
| `server/src/services/matchAnalytics.ts` | Added delivery aggregation, phase boundaries, history and event detection. |
| `server/src/services/analytics.service.ts` | Added versioned reads, limits and Redis caching. |
| `server/src/cricket/rules.ts` | Narrowed input types so the existing result rules accept a score snapshot. |
| `server/src/controllers/match.controller.ts` | Validates the analytics request and returns the service result. |
| `server/src/routes/match.routes.ts` | Registers the public route. |
| `server/tests/matches/analytics.test.ts` | Added heuristic, aggregation, database, cache and HTTP tests. |
| `client/package.json`, `client/package-lock.json` | Declare and lock the SVG chart dependency. |
| `client/src/services/contracts.ts` | Types the API response. |
| `client/src/services/matchApi.ts` | Registers the RTK Query read. |
| `client/src/features/match/useLiveAnalytics.ts` | Added bounded refreshes using the scoreboard cursor. |
| `client/src/components/match/MatchTabs.tsx` | Adds the tab to the existing keyboard navigation. |
| `client/src/pages/MatchPage.tsx` | Loads the panel on demand and resets it for a new run. |
| `client/src/components/scorecard/InningsSelector.tsx` | Accepts the shared subset of innings fields. |
| `client/src/components/analytics/AnalyticsPanel.tsx` | Added probability, comparison charts, phase table, stands and timeline. |
| `client/src/components/analytics/AnalyticsChart.tsx` | Added responsive SVG charts with touch, pointer and keyboard readouts. |
| `client/src/tests/analytics.test.tsx` | Added tab, chart, recovery, switching and result tests. |
| `README.md` | Links to the dashboard guide. |
| `docs/analytics.md` | Added the formula, API examples and verification guide. |
| `docs/screenshots/analytics-desktop.png`, `docs/screenshots/analytics-mobile.png` | Added browser captures at 1440 and 390 CSS pixels wide. |
