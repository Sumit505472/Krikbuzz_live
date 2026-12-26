# Krikbuzz Live dashboard · Step 14A.3

## Browser gallery

The earlier captures are archived project screenshots. The new captures show live local simulator deliveries, so scores change between views. The Summary tab shows the completed run retained in the test database.

| Layout | Earlier dashboard | Redesigned dashboard |
| --- | --- | --- |
| Desktop | [Earlier](screenshots/match-desktop.png) | [1440 × 900](screenshots/ui-desktop.png) |
| Tablet | — | [768 × 1024](screenshots/ui-tablet.png) |
| Phone | [Earlier](screenshots/match-mobile.png) | [390 × 844](screenshots/ui-mobile.png) |

Additional sizes include [1920 × 1080](screenshots/ui-1920.png), [1366 × 768](screenshots/ui-1366.png), [1024 × 768](screenshots/ui-1024.png), [430 × 932](screenshots/ui-430.png), [360 × 800](screenshots/ui-360.png) and [320 × 568](screenshots/ui-320.png).

Open the [More menu](screenshots/ui-more.png), [Fan Chat](screenshots/ui-chat.png), [Analytics](screenshots/ui-analytics.png), [Assistant](screenshots/ui-assistant.png), [Summary](screenshots/ui-summary.png), [prediction selection](screenshots/ui-prediction.png) or [login dialog](screenshots/ui-login.png).

## Design and behavior

- The dashboard uses a 1600 px maximum shell, a 24 px desktop column gap, 16 px panels and a single column below 1024 px. Below 700 px, Analytics and Assistant move into More and Fan Chat becomes Chat.
- Inter uses tabular numerals. Scores scale between 72 and 88 px on desktop and 48 and 64 px on mobile. The page uses `#070D17`, header `#0B1220`, panel `#101927`, border `#29394D`, primary `#16D96B` and foreground `#F8FAFC`. Muted text uses `#A4B4CA` for legibility.
- The original generated night stadium is a text-free local WebP. ImageMagick resized the 1942 × 809 source to 1600 px wide at quality 84. The 115,768-byte image sits behind a CSS overlay. Live match data, team crests and the brand remain independent.
- More supports arrow keys, Home, End, Escape and outside dismissal. Selecting a secondary section marks More and the active item. Predictions and the full leaderboard remain available there. The sidebar retains the current over and leaderboard below Quick Ask.
- Quick Ask and Assistant share one conversation and RTK Query mutation. Only one input location is rendered at a time. The send icon submits a typed question. [Step 14A.4](voice.md) added optional voice input.
- Sorting changes the visible commentary order while preserving the Redux delivery sequence. Colour-coded badges also have outcome labels. The live score is a polite region. Score and badge effects require consecutive fresh events in live state. Reduced motion disables the effects.

## Verification

The running simulator used local PostgreSQL, Redis and an isolated test database with external AI disabled. Chromium loaded the production frontend against the real API and WebSocket hub. The live dashboard fit all nine viewports without horizontal page overflow. All ten sections were also checked at widths 320, 390, 768 and 1024 px. Tab changes kept a single socket. A Quick Ask score question produced one HTTP request and displayed the deterministic answer with evidence.

The automated tests cover menu breakpoints, keyboard focus and dismissal, sorting, single submission, sign-in controls, prediction choices and score rendering. Browser checks included the mobile popover, prediction selection, login dialog, keyboard dismissal and analytics. No physical devices or screen readers were used.

With local dependencies and the isolated test database configured, run from the repository root.

```powershell
npm --prefix client run typecheck
npm --prefix client run build
npm --prefix client test -- --maxWorkers=3
npm --prefix server run typecheck
npm --prefix server run build
npm --prefix server test -- --maxWorkers=2
```

For manual review, start the API, simulator and client in separate terminals with the usual local configuration. Keep provider credentials disabled for offline testing. Open Live, switch delivery order, try a prediction, and ask “What is the current score?”. Resize the page, navigate More with the keyboard and confirm one WebSocket remains open in DevTools.

## Files for this step

| File under `client/` | Responsibility |
| --- | --- |
| `public/stadium.webp` | Original optimized stadium background |
| `public/inter.woff2`, `public/inter-LICENSE.txt` | Locally hosted Inter variable Latin font from Fontsource and its SIL Open Font License |
| `src/index.css` | Tokens, layout, responsive stadium, menu, tables, motion and feed styling |
| `src/pages/MatchPage.tsx` | Responsive Quick Ask placement and shared conversation lifetime |
| `src/components/layout/Header.tsx`, `src/components/common/ConnectionIndicator.tsx` | Mobile site menu, authentication controls and last-update tooltip |
| `src/components/auth/AuthModal.tsx`, `src/components/auth/UserMenu.tsx` | Dialog palette and mobile account menu positioning |
| `src/components/match/LiveScoreboard.tsx`, `MatchHeader.tsx`, `ScoreMetrics.tsx`, `DeliveryBadge.tsx` | Dynamic score, motion, teams, projection and outcome colours |
| `src/components/match/MatchTabs.tsx` | Responsive primary navigation and More disclosure |
| `src/components/commentary/CommentaryFeed.tsx`, `CommentaryItem.tsx` | Sorting, over summaries and delivery presentation |
| `src/components/predictions/PredictionOptions.tsx` | Consistent selected state |
| `src/components/assistant/MatchAssistant.tsx` | Shared request, draft, pending question and conversation |
| `src/tests/dashboard.test.tsx`, `src/tests/predictions.test.tsx` | Regression checks for layout, controls and interaction |

This guide and the 16 `docs/screenshots/ui-*.png` files record the redesign. Earlier analytics and pipeline work remains in the workspace.
