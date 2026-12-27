# Krikbuzz Live architecture

[Evaluation and setup](README.md) · [Challenge](PROBLEM_STATEMENT.md) · [Operations](docs/deployment.md)

## 1. Architecture overview

A fan can leave the match during an over, return through a different server and still see the missing deliveries in order. The key design decision is to give every committed delivery a durable position in the match. The live socket, replay API and offline card all refer to that position.

Krikbuzz Live uses a modular TypeScript backend. The HTTP API and WebSocket hub share a process. The simulator and two BullMQ workers run independently from the same backend image. They share a schema and business logic. A slow provider can delay commentary without holding a scoring transaction open.

The challenge calls for a delivery at least every three seconds, fan-out within one second and ordered recovery. The simulator targets two seconds. These are separate from the time required to generate AI text. A correct score, a single settlement per over and a recoverable history take priority over fresh enhancements.

## 2. System architecture

```mermaid
flowchart TB
  subgraph Browser
    UI[React PWA] <--> State[Redux Toolkit and RTK Query]
    UI -->|Offline shell| SW[Service worker]
    State -->|Offline persistence| IDB[(IndexedDB)]
  end
  State <-->|HTTPS and WSS| Proxy[Nginx]
  subgraph Backend
    Proxy -->|HTTPS terminated| API[Express REST]
    Proxy <-->|WSS upgrade| Hub[WebSocket hub]
    API --> Auth[JWT and role checks]
    API -->|Admin delivery| Engine[Cricket scoring engine]
    Sim[Match simulator] --> Engine
  end
  Engine -->|Database transaction| DB[(PostgreSQL)]
  API <--> DB
  DB -->|Replay| Hub
  Engine -->|Post-commit publication| Pub[Redis Pub/Sub]
  Pub --> Hub
  DB --- Out[Transactional outboxes]
  Out -->|Queue dispatch| Jobs[BullMQ on Redis]
  Jobs --> CW[Commentary worker]
  Jobs --> SWK[Summary worker]
  CW -->|AI request| AI[Gemini API]
  SWK -->|AI request| AI
  API -->|Moderation and analysis| AI
```

Arrows show the main data paths. Nginx terminates TLS. The internal hop uses HTTP or upgraded WebSocket. Worker writes and notifications are expanded in section 8.

## 3. Component responsibilities

| Component | Responsibility and source | Dependencies |
|---|---|---|
| Dashboard | [Store](client/src/app/store.ts), [match state](client/src/features/match/matchSlice.ts) and [queries](client/src/services/matchApi.ts) | React, Redux Toolkit |
| Connection | [Socket middleware](client/src/middleware/websocketMiddleware.ts) owns cursor recovery and refreshes | WebSocket, RTK Query |
| HTTP | [Express app](server/src/app.ts) mounts validators, routes and middleware | [Authentication](server/src/middleware/auth.middleware.ts), Prisma |
| Simulator | [Runner](server/src/simulator/simulator.runner.ts) and [ownership](server/src/simulator/advisoryLock.ts) serialize ticks | PostgreSQL session |
| Scoring | [Rules](server/src/cricket/scoring.ts) and [delivery transaction](server/src/simulator/delivery.service.ts) | Cricket state, Prisma |
| Storage | [Schema](server/prisma/schema.prisma) and [migrations](server/prisma/migrations) | PostgreSQL |
| Messaging | [Publisher](server/src/realtime/publisher.ts), [subscriber](server/src/realtime/subscriber.ts) and [hub](server/src/websocket/hub.ts) | ioredis, ws |
| Workers | [Commentary](server/src/workers/commentary.worker.ts), [summary](server/src/workers/summary.worker.ts) and [runtime](server/src/workers/runtime.ts) | BullMQ, Prisma, Gemini |
| Deployment | [Compose](docker-compose.prod.yml) and [routing](deploy/nginx/site.inc) | Docker, Nginx |

## 4. Database design

PostgreSQL can commit a delivery, its resulting score, prediction settlement and pending AI work together. The current score is cheap to read, while the delivery log retains the evidence behind it. Redis can lose a publication without invalidating that evidence.

The diagrams show primary and foreign keys plus selected fields involved in ordering and uniqueness. Repeated entities connect the two views. Role labels group multiple references to the same model.

### Match history

```mermaid
erDiagram
  Team ||--o{ Player : fields
  Team ||--o{ Match : "team A and B"
  Team |o--o{ MatchRun : winner
  Match ||--o{ MatchRun : loops
  MatchRun ||--o{ Innings : contains
  Team ||--o{ Innings : "batting and bowling"
  Player |o--o{ Innings : "active players"
  Innings ||--o{ Over : contains
  Over ||--o{ Ball : contains
  Match ||--o{ Ball : sequences
  Player ||--o{ Ball : "batters and bowler"
  Player |o--o{ Ball : dismissed
  Team {
    String id PK
    String abbreviation UK
  }
  Player {
    String id PK
    String teamId FK
    Int battingOrder
  }
  Match {
    String id PK
    String teamAId FK
    String teamBId FK
    Int currentSeq
  }
  MatchRun {
    String id PK
    String matchId FK
    String winnerId FK "optional"
    Int runNumber
  }
  Innings {
    String id PK
    String matchRunId FK
    String matchId FK
    String battingTeamId FK
    String bowlingTeamId FK
    String strikerId FK "optional"
    String nonStrikerId FK "optional"
    String bowlerId FK "optional"
    Int inningsNumber
  }
  Over {
    String id PK
    String inningsId FK
    String matchId FK
    Int overNumber
    DateTime scoredAt
  }
  Ball {
    String id PK
    String matchId FK
    String overId FK
    String batterId FK
    String nonStrikerId FK
    String bowlerId FK
    String dismissedPlayerId FK "optional"
    Int seq
    Int deliveryNumber
  }
```

`Match.id` stays `demo` across loops. Each `MatchRun` has a unique `(matchId, runNumber)`. Innings numbers are unique per run, over numbers per innings, batting order per team and delivery numbers per over. Composite references include `matchId` along the run → innings → over → ball chain so a row cannot link across matches. Core history uses restricted deletes.

The unique `(matchId, seq)` index supports ordered range reads across runs. A delivery number advances even for an illegal delivery. The over display alone cannot identify a ball. Other indexes support run lookup by match/status and player history by batter or bowler and match.

### Participation and deferred work

```mermaid
erDiagram
  User ||--o{ Prediction : submits
  Over ||--o{ Prediction : targets
  User ||--o{ ChatMessage : writes
  Match ||--o{ ChatMessage : hosts
  Ball ||--o| CommentaryOutbox : stages
  Match ||--o{ CommentaryOutbox : scopes
  Match ||--o{ MatchSummary : collects
  Innings |o--o{ MatchSummary : anchors
  MatchSummary ||--o| SummaryOutbox : stages
  Match ||--o{ SummaryOutbox : scopes
  Innings |o--o{ SummaryOutbox : anchors
  User {
    String id PK
    String email UK
    String passwordHash
  }
  Prediction {
    String id PK
    String userId FK
    String overId FK
    Int points
    DateTime scoredAt
  }
  ChatMessage {
    String id PK
    String userId FK
    String matchId FK
    DateTime createdAt
  }
  CommentaryOutbox {
    String id PK
    String ballId FK, UK
    String matchId FK
    Int seq
  }
  MatchSummary {
    String id PK
    String matchId FK
    String inningsId FK "nullable"
    SummaryType type
    Int asOfSequence
  }
  SummaryOutbox {
    String id PK
    String summaryId FK, UK
    String matchId FK
    String inningsId FK "nullable"
    SummaryType type
  }
```

- `Prediction(userId, overId)` is unique. An index on `overId` supports settlement. The leaderboard is a query over predictions and users. There is no balance or leaderboard table.
- Chat history uses `(matchId, createdAt)` and uses the ID to break timestamp ties. AI records use cascading foreign keys. Both outboxes index `(status, availableAt)` for due scans.
- Commentary is unique by ball and by `(matchId, seq)`. A summary has at most one outbox by `summaryId`. Both summary tables enforce `(matchId, type, inningsId)`. PostgreSQL allows multiple null keys here. [Staging](server/src/services/summaryOutbox.service.ts) anchors new `MATCH` rows to the second innings, distinguishing them from `INNINGS_2` by type. The public final summary exposes `inningsId: null`. The closing sequence identifies legacy finals.

## 5. Ball-by-ball execution

```mermaid
sequenceDiagram
  participant S as Simulator
  participant D as Delivery service
  participant P as PostgreSQL
  participant E as Scoring engine
  participant R as Redis Pub/Sub
  participant H as WebSocket hub
  participant C as Fans
  S->>D: Tick for demo
  D->>P: Begin transaction, lock match then over
  P-->>D: Current innings and players
  D->>E: State and weighted outcome
  E-->>D: Next state and completion flags
  D->>P: Increment seq, persist ball, totals and eligible work
  opt Over or innings ends
    D->>P: Settle picks and persist transitions
  end
  P-->>D: Commit succeeds
  D->>R: Publish serialized ball
  R-->>H: Match event
  H-->>C: Ordered ball frame
  D->>D: Dispatch due jobs after commit
```

The simulator holds a session advisory lock per match. On startup it resumes persisted play or initializes the next run. The admin endpoint takes the same transactional delivery path. Row locks protect the state even if an administrator advances the match during a simulator tick.

The [generator](server/src/cricket/generator.ts) samples weighted outcomes. Given a state and outcome the scoring function is deterministic. A wide adds one extra. A no-ball adds one extra plus any batter runs. Neither consumes a legal ball. A wicket dismisses the striker and brings in the next batter if play continues. Odd batter runs and an over ending each switch strike, so both together cancel. Six legal deliveries finish an over and trigger bowler selection if required.

The [scorecard](server/src/services/scorecard.service.ts) excludes wides from balls faced and counts no-balls for the batter. The innings ends at the legal-ball limit, all out or a successful chase. The first innings sets a target one above its total. The second closes the run with a winner or tie. [Lifecycle logic](server/src/simulator/matchLifecycle.service.ts) starts another run without rewinding the match cursor.

A failed transaction rolls back the sequence increment too. After commit the service publishes the ball before attempting queue dispatch. Dispatch can add time to a tick, but inference runs in separate processes. No provider call determines a run, wicket or winner.

## 6. Real-time delivery and reconnection

```mermaid
sequenceDiagram
  participant F as Fan
  participant H as Hub
  participant P as PostgreSQL
  participant R as Redis
  F->>H: Connect since=101
  H-->>F: Ball 102
  Note over F,H: Network lost after processing 102
  Note over P,R: Simulator commits and publishes 103 to 105
  F->>H: Reconnect since=102
  H->>H: Join room in replay mode
  H->>P: Read committed boundary
  P-->>H: currentSeq = 105
  H->>P: Fetch 102 < seq <= 105 in order
  R-->>H: Live 106 arrives during read
  H->>H: Buffer 106
  P-->>H: 103, 104, 105
  H-->>F: 103 then 104 then 105
  H-->>F: Drain 106 once
  Note over F,H: Continue live from 107
```

The cursor means **last contiguous sequence processed**. The client can safely reconnect behind the server's last write if a frame was lost in transit. [Match rooms](server/src/websocket/rooms.ts) register the socket before [delivery sequencing](server/src/websocket/sequence.ts) reads the high-water mark. This closes the race between reading history and subscribing. A cursor ahead of the match closes with 1008. Omitting `since` starts at zero.

The [replay reader](server/src/websocket/replay.ts) pages the indexed history in batches of 100 by default. Concurrent identical reads share in-flight work. Old frames and duplicate pending keys are ignored. A gap raises the target sequence and triggers catch-up. Even a lost *last* publication is detectable because [reconciliation](server/src/realtime/reconciliation.ts) checks committed heads for active rooms every 500 ms by default.

The hub encodes each ball once per room. Ping/pong heartbeats detect dead peers. Event counts, bytes and transport buffering are bounded. Persistent backpressure or unavailable history closes the connection with 1013 so a client can retry from its cursor. A returning browser uses backoff and can fetch missing balls over REST. Chat, standings, summaries and commentary updates have separate refresh paths. They do not advance the ball cursor.

## 7. Prediction and leaderboard architecture

The server exposes the next prepared, unstarted over of the live innings. [Submission](server/src/services/prediction.service.ts) takes shared locks on the match and over in the same order as the scorer's exclusive locks. It rechecks the run, innings and candidate under lock. A concurrent first delivery, including a wide, closes that window. Duplicate or stale picks return 409.

[Settlement](server/src/services/predictionSettlement.service.ts) claims a completed over only when `scoredAt` is null. In the delivery transaction it scores pending predictions against total runs including extras. Ordered buckets `0-5`, `6-10`, `11+` earn 10 for exact, 3 for adjacent and 0 otherwise. A shortened final over or unplayed target is void with a timestamp and null points. An unscored pick has no timestamp. Retrying the claim cannot award points twice.

[Standings](server/src/services/leaderboard.service.ts) aggregate the latest run across innings, sorting by total points, exact picks and user ID. REST streams the full JSON result. Live updates carry the top 20, run ID and `throughSeq`. A separate authenticated query provides personal rank outside that list.

## 8. AI architecture

```mermaid
flowchart TB
  T[Delivery transaction] --> B[Ball with deterministic commentary]
  T --> O[(PostgreSQL outboxes)]
  O -->|After commit or recovery| D[Dispatchers]
  subgraph Redis
    Q1[BullMQ commentary]
    Q2[BullMQ summaries]
    P[Pub/Sub]
  end
  D --> Q1
  D --> Q2
  Q1 --> C[Commentary worker]
  Q2 --> S[Summary worker]
  C --> G[Gemini]
  S --> G
  G --> V{Valid response}
  V -->|Yes| W[(Persist result and outbox)]
  V -->|No or timeout| R{Attempts left}
  R -->|Yes| J[Retry original job with backoff]
  R -->|No| F[Retain ball text or build factual summary]
  F --> W
  W --> P
  P --> H[WebSocket update to dashboard]
```

Scoring stages eligible commentary work alongside the ball. Closing the first innings stages one summary. Closing the second stages two, one for the innings and one for the match. The outbox records durable intent even if the process dies before contacting Redis. A job published before commit could reference a delivery that rolls back.

[Queue helpers](server/src/queue/aiQueue.ts) derive the BullMQ ID from job kind, a hyphen and the base64url-encoded immutable outbox ID. Retries reuse it without prohibited colon separators. Production uses the `production:<REDIS_CHANNEL_PREFIX>` prefix and a fixed `AI_OUTBOX_START_AT` boundary. Separate queues, concurrency and throughput limits keep summary work independent of the commentary backlog. Both still share provider quota.

Workers scan at startup and every ten seconds. Queued or processing claims become eligible for a Redis check after 30 seconds. Recovery respects active, delayed and waiting jobs, can recreate absent jobs and checks unfinished database claims before retrying retained finished jobs. Summary repair also covers missing legacy outboxes.

Each attempt claims a row conditionally and increments its durable counter. A stale attempt cannot replace a newer result. Exponential backoff with jitter limits immediate retries. Defaults allow four commentary attempts and three summary attempts, with provider deadlines of eight and twelve seconds respectively. A crash after a model call but before persistence can repeat that call. **Database idempotency cannot promise exactly-once provider billing.**

The [provider adapter](server/src/services/ai.service.ts) requests structured JSON, checks completion and enforces a deadline. Commentary receives persisted delivery context and must fit a 500-character field. `KEY_EVENTS` limits requests while preserving the deterministic line on every ball. Failed enhancement leaves that line visible. Summary workers reconstruct facts for the original run, require three highlights and check referenced turning points. Exhausted provider attempts yield a deterministic summary when facts are available. Failure to construct facts can leave an explicit failed result. Schema validation alone cannot prove narrative accuracy.

### AI Match Assistant

The [assistant](server/src/services/matchAssistant.service.ts) screens sensitive requests and classifies the question. It retrieves structured match, current-run scorecard and recent delivery context. Supported statistics such as top scorer come from application calculations. Unrelated or unsupported questions receive a scope or data limitation response.

For qualitative analysis the server checks the output schema and rejects digits and recognized number words in model prose. It builds evidence from stored context even on a cache hit. The extended response includes source and sequence. The challenge endpoint projects only `answer`. These constraints reduce invented statistics, though qualitative interpretation can still be wrong.

Validated analysis is cached in Redis by match, sequence and a hash of normalized question, model and prompt version. A new ball changes the key. Identical concurrent requests within a process share a promise. A cache miss can trigger inference. Provider failure produces an explicit unavailable response. The public routes normally share the caller's IP-based quota.

### AI chat moderation

Posting requires authentication and valid text. An atomic [Redis sliding window](server/src/middleware/chatRateLimit.middleware.ts) admits five attempts per user per ten seconds. Moderation runs before insertion. A rejected verdict returns 422, excess requests return 429 and unavailable moderation or limiting returns 503. Approved messages persist before publication. Cursor-based chat history provides a recovery path independent of ball replay.

## 9. Horizontal scaling

```mermaid
flowchart TB
  A[Fans on A] <-->|WebSocket| H1[API and hub A]
  B[Fans on B] <-->|WebSocket| H2[API and hub B]
  A -.->|Reconnect with since| H2
  H1 -->|Replay| DB[(Shared PostgreSQL)]
  H2 -->|Replay| DB
  S[One simulator] -->|Commit| DB
  S -->|Publish| R[Shared Redis Pub/Sub]
  R --> H1
  R --> H2
```

Each hub keeps local sockets. Redis distributes publications to subscribers. A new hub can reconstruct delivery history from the shared database without access to the old process's memory.

In the [local two-process test](docs/final-compliance-audit.md), 25 clients joined each process. Five moved from A to B after missing three deliveries each. A stopped and 30 clients on B continued. A later disconnect recovered another ten frames. The run observed **680 of 680** expected deliveries, including 25 replayed, with zero gaps, duplicates or ordering errors. The expected count excludes clients left on the stopped process after shutdown. Automatic routing to a healthy alternative would require another instance and routing infrastructure. The deployed host runs one API.

## 10. Offline PWA and voice

The [Vite PWA configuration](client/vite.config.ts) generates the manifest and a Workbox service worker for production. The precache includes the shell, scripts, fonts, icons and stadium artwork. Navigation fallback is limited to the app entry routes. Live API responses and sockets stay outside the shell cache.

A [versioned IndexedDB record](client/src/features/match/scorecardStore.ts) stores public match data, run identity, a consistent scorecard, recent deliveries, wicket details, save time and the processed cursor. Offline restoration validates the snapshot and displays a stale-data notice. A new visitor with no saved match cannot reconstruct one offline.

On reconnect, middleware confirms reachability without advancing the saved cursor to the server head. It replaces the old transport, cancels retries and ignores obsolete asynchronous work using a generation counter. Scorecard refreshes must align with the processed sequence before persistence. An older request cannot jump over replayed balls.

[Recognition](client/src/components/assistant/useSpeechRecognition.ts) uses the browser speech API when available in a secure context. Permission denial and unsupported browsers leave typing available. The fan can cancel, edit and submit the transcript. Krikbuzz receives submitted text. The browser may send audio to its own provider. [Read aloud](client/src/components/assistant/useAnswerSpeech.ts) uses optional speech synthesis on demand.

## 11. Security boundaries

- [Authentication](server/src/services/auth.service.ts) hashes passwords with bcrypt cost 12. Signed, expiring bearer tokens identify users. Middleware loads the database role for protected requests. Signup cannot request admin status. The client holds the token in memory.
- Zod validates request shapes. Chat and Ask have distinct Redis rate limits. CORS uses the configured client origin. The WebSocket upgrade rejects an incorrect supplied Origin. Clients without that header can access the public match feed.
- [Nginx](deploy/nginx/proxy.inc) overwrites forwarded addresses. Express trusts only the configured proxy IPv4 address. A CDN or extra proxy requires a fresh review of this assumption. HTTPS and WSS terminate at Nginx.
- PostgreSQL and Redis have no published production ports. Credentials belong in protected runtime configuration. Vite variables are public. Provider output is parsed as data, and model prose has no authority to write scores or grant permissions.

## 12. Engineering trade-offs

These are comparisons with possible alternatives, without assuming each was prototyped.

| Decision | Reason | Alternative | Limitation | Mitigation |
|---|---|---|---|---|
| PostgreSQL | Commit ball, score and picks together | MongoDB | Hot match row serializes writes | One simulator and indexed reads |
| Native WebSockets | Exact challenge frames and cursor | Socket.IO | Own liveness and replay | Heartbeats and sequence tests |
| Redis Pub/Sub | Low-overhead broadcast | Kafka or Redis Streams | Missed events disappear | Replay committed balls and reconcile |
| BullMQ | Keep provider latency outside scoring | Inline generation | Late prose and backlog | Immediate text, queue caps and retries |
| Transactional outbox | Survive commit-to-enqueue crashes | Direct enqueue | Scans and extra writes | Due indexes and stable IDs |
| Deterministic scoring | Reproduce a state transition | LLM scoring | Explicit rules need maintenance | Separate weighted generator and rule tests |
| KEY_EVENTS | Reduce calls during routine play | ALL_EVENTS | Partial M6 coverage | Every ball has text, mode configurable |
| Structured retrieval | Exact run and player facts | Vector RAG | Narrower supported intents | Evidence and explicit refusals |
| Modular backend | Share contracts and transactions | Microservices | Coupled schema releases | Separate entry points and workers |
| One EC2 host | Small operational footprint | Managed services | Shared failure domain | Persistent volumes and backup runbook |
| IndexedDB | Asynchronous structured snapshots | localStorage | Eviction or incompatible records | Validate versions and refresh online |
| Browser speech | No app audio pipeline | Hosted speech API | Browser and language differences | Editable text and typed fallback |
| Heuristic win probability | Transparent estimate with limited data | Trained predictor | Uncalibrated assumptions | [Document assumptions](docs/analytics.md) and label estimates |

## 13. Failure handling

The table describes existing behavior. Automated failover and the capacity changes in section 14 are proposals.

| Failure | Impact | Detection | Current recovery | Remaining risk |
|---|---|---|---|---|
| PostgreSQL unavailable | Writes and replay stall | Readiness 503, query failures | Transactions roll back, simulator reacquires ownership on restart | Outage until DB returns |
| Redis unavailable | Broadcast, limits and queues disrupted | Readiness 503, connection errors | Reconnect, reconcile balls and rescan work | Chat and Ask may return 503 |
| Socket drops | Live updates pause | Close or heartbeat | Backoff and exclusive replay | Long histories cost time |
| Duplicate delivery | Possible double counting | Sequence comparison | Ignore old or pending keys | Cursor must belong to the match |
| Worker crash | Delayed enhancement | Stalled job or overdue claim | BullMQ and outbox recovery | Provider request may repeat |
| Gemini timeout | Missing text or verdict | Abort deadline | Worker retry, Ask unavailable, chat closed | Delayed fallback |
| Quota exhausted | Multiple AI paths affected | Provider errors, failed attempts | Bounded attempts and deterministic content | No reserved provider capacity |
| Invalid AI response | Unsafe or unsupported output | Schema and feature checks | Reject, retry or fall back by path | Plausible prose can be wrong |
| Lost Pub/Sub message | Gap or stale panel | Sequence gap or head comparison | SQL replay for balls, refresh other views | Secondary events lack full replay |
| Browser offline | No current state or posting | Network event or failed transport | Saved card then online sync | Cache may be missing |
| Simulator restart | Delivery pause | Process exit or static head | Restart, session lock and persisted state | Active lock prevents another owner |
| API failure | Sockets close, HTTP unavailable | Health check or disconnect | Restart on exit and client replay | Health check alone does not restart a hung process |

## 14. Scaling to 100,000 concurrent fans

**Capacity estimate only.** Assume one ball every two seconds, 100,000 connected fans and one 1,024-byte serialized payload per fan. That yields 50,000 messages/s on average, 51.2 MB/s or **409.6 Mbit/s** before WebSocket, TCP and TLS overhead. Each ball creates a burst of 100,000 sends. Delivering the burst inside one second requires over 819 Mbit/s of payload throughput during that second. Chat, heartbeats, commentary, standings and replay add traffic.

Connection memory and file descriptor limits are likely early constraints. Even an assumed 32 KiB per fan consumes about 3.05 GiB before other services on a 2 GiB machine. A proxied connection also occupies client and upstream sockets at Nginx and a socket at Node. Encoding once reduces serialization work, but each destination still requires buffering, writes and TLS processing. The local 50-client benchmark cannot identify the first hard limit at this scale.

**Proposed future architecture.** Put static assets behind a CDN and a load balancer in front of multiple WebSocket gateways and independently scaled REST instances. Distribute match subscriptions, measure Redis subscriber output pressure and keep dedicated AI workers with shared quota budgets. Use managed Redis and PostgreSQL, bounded database pools and read replicas for lag-tolerant analytics. Keep cursor boundaries and fresh replay consistent with primary writes.

A mass reconnect can overwhelm the database before steady-state fan-out does. Add randomized reconnect admission, shared replay pages across gateways and load shedding for optional work. Keep scoring authoritative per match. Monitor socket counts, descriptors, memory, event-loop lag, egress, replay delay, pool saturation, queue age and provider throttling. Validate with staged burst and failure tests before making a capacity claim.

## 15. Production deployment

```mermaid
flowchart TB
  Fan[Browser] -->|DNS lookup| DNS[DuckDNS]
  subgraph Host["AWS EC2 t3.small"]
    Cert[Let's Encrypt certificates] -->|Read only| N
    subgraph Edge["Docker edge network"]
      N[Nginx and React production build] <-->|HTTP and upgraded socket| A[Express API and WebSocket]
    end
    subgraph Data["Internal data network"]
      DB[(PostgreSQL)] --- PGV[pgdata volume]
      R[(Redis and BullMQ)] --- RV[redisdata volume]
      M[One-shot migrate and seed] --> DB
      S[Simulator] --> DB
      S --> R
    end
    A --> DB
    A --> R
    C[Commentary worker] --> DB
    C --> R
    W[Summary worker] --> DB
    W --> R
    A --> E[Outbound network]
    C --> E
    W --> E
  end
  Fan <-->|HTTPS and WSS| N
  E --> G[Gemini]
```

DuckDNS resolves the hostname to the EC2 host. Only Nginx publishes ports 80 and 443, keeping database credentials and internal service protocols behind the application boundary. The API and workers also join the data network. The outbound bridge provides provider access. The simulator has no need to contact Gemini.

PostgreSQL readiness gates migration and idempotent seeding. The four long-running Node processes wait for successful initialization and healthy data services. Nginx waits for the API. Redis uses AOF and `noeviction`. Named volumes survive container replacement, but losing the host disk can lose both stores. The [runbook](docs/deployment.md) covers coordinated backups, restoration, certificate reloads and schema-aware rollback. These procedures require operator action.

## 16. Walkthrough discussion points

**How does a reconnecting fan receive every missed ball?** The browser sends its last contiguous sequence. The hub joins the room, reads a committed boundary, replays the missing SQL range, then drains buffered live frames in sequence. Head reconciliation catches silent losses.

**How do you prevent invented cricket statistics?** Calculate statistics from persisted deliveries, return server-built evidence and refuse unsupported questions. Restrict model analysis to qualitative prose and reject detected numerical claims. Generated commentary never changes the score.

**What breaks first at 100,000 fans?** Connection memory or descriptor ceilings could stop new connections before the first broadcast. If those limits are raised, burst egress, socket writes and reconnect reads become immediate concerns. Measure each under load.
