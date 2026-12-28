// @vitest-environment jsdom
import { IDBFactory } from "fake-indexeddb";
import { act, type ReactElement } from "react";
import { createRoot, type Root } from "react-dom/client";
import { Provider } from "react-redux";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import App from "../App";
import { createAppStore } from "../app/store";
import { Header } from "../components/layout/Header";
import { initializeMatch } from "../features/match/matchSlice";
import { loadScorecard, makeSnapshot, saveScorecard } from "../features/match/scorecardStore";
import { connectToMatch, disconnectFromMatch } from "../middleware/websocketMiddleware";
import { UpdateNotice } from "../pwa/UpdateNotice";
import { baseApi } from "../services/baseApi";
import type { Scorecard } from "../services/contracts";
import { matchApi } from "../services/matchApi";
import { ball, snapshot } from "./fixtures";

const update = vi.hoisted(() => vi.fn(async () => {}));
vi.mock("virtual:pwa-register/react", () => ({
  useRegisterSW: () => ({ needRefresh: [true, vi.fn()], updateServiceWorker: update }),
}));

let store: ReturnType<typeof createAppStore>;
let root: Root;
let host: HTMLDivElement;
let online: boolean;
beforeEach(() => {
  online = false;
  vi.spyOn(navigator, "onLine", "get").mockImplementation(() => online);
  vi.stubGlobal("indexedDB", new IDBFactory());
  vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true);
  store = createAppStore();
  host = document.createElement("div");
  root = createRoot(host);
});
afterEach(() => {
  act(() => root.unmount());
  store.dispatch(disconnectFromMatch());
  store.dispatch(baseApi.util.resetApiState());
  localStorage.clear();
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
});
function render(view: ReactElement) {
  act(() => root.render(<Provider store={store}>{view}</Provider>));
}
const button = (text: string) => Array.from(host.querySelectorAll("button"))
  .find(b => b.textContent?.startsWith(text));

function fixture(seq = 40, run = "run1", id = "demo", chase = false) {
  const head = snapshot(seq, id);
  const { teamA, teamB } = head.match;
  head.currentMatchRunId = run;
  const innings = head.currentInnings!;
  Object.assign(innings, chase ? { inningsNumber: 2, battingTeam: teamB, bowlingTeam: teamA,
    target: 101, requiredRunRate: 4.24 } : {});
  const score = { totalRuns: 41, wickets: 0, legalBalls: 35, overs: "5.5", runRate: 7.03 };
  Object.assign(innings, score);
  head.last12Deliveries = [ball(seq, { score, innings: innings.inningsNumber, matchRunId: run, matchId: id })];
  const card: Scorecard = { matchId: id, matchRunId: run, ballsFacedConvention: "legal",
    innings: Array.from({ length: innings.inningsNumber }, (_, i) => ({
      inningsNumber: i + 1, battingTeam: i ? teamB : teamA, bowlingTeam: i ? teamA : teamB,
      batting: [{ playerId: "a", name: i ? "Chaser" : "Opener", runs: 41, ballsFaced: 35,
        fours: 3, sixes: 1, strikeRate: 117.14, dismissalStatus: "not_out" as const }],
      bowling: [{ playerId: "b", name: i ? "Spinner" : "Seamer", legalBalls: 12,
        overs: "2.0", runsConceded: 17, wickets: 0, economyRate: 8.5 }],
      summary: { ...score, totalRuns: chase && !i ? 100 : 41, target: i ? 101 : null,
        extras: { total: 0, wides: 0, noBalls: 0 } },
    })) };
  const scratch = createAppStore();
  scratch.dispatch(initializeMatch(head));
  return { head, card, state: scratch.getState().match, saved: makeSnapshot(scratch.getState().match, card, [])! };
}

it("projects only public fields and reads a full snapshot by match", async () => {
  const { state, card } = fixture();
  Object.assign(card.innings[0].batting[0], { token: "private" });
  const saved = makeSnapshot(state, card, [])!;
  expect(await saveScorecard(saved)).toBe(true);
  expect(await loadScorecard("demo")).toEqual(saved);
  expect(JSON.stringify(saved)).not.toContain("private");
  expect(await loadScorecard("different")).toBeNull();
});

it("rejects malformed totals, incomplete wickets and mismatched runs", async () => {
  const { saved, state, card } = fixture();
  expect(makeSnapshot(state, { ...card, matchRunId: "other" }, [])).toBeNull();
  card.innings[0].summary.totalRuns++;
  expect(makeSnapshot(state, card, [])).toBeNull();
  saved.card.innings[0].summary.wickets++;
  expect(await saveScorecard(saved)).toBe(false);
  expect(await loadScorecard("demo")).toBeNull();
});

it("keeps the newest sequence across tabs, duplicate writes and simulator runs", async () => {
  const older = fixture().saved;
  const next = fixture(41, "run2").saved;
  await Promise.all([saveScorecard(next), saveScorecard(older)]);
  expect(await saveScorecard(next)).toBe(false);
  expect(await loadScorecard("demo")).toEqual(next);
});
it("retains only the four latest matches", async () => {
  for (let i = 0; i < 5; i++) {
    await saveScorecard({ ...fixture(40, "run", String(i)).saved, cachedAt: i + 1 });
  }
  expect(await loadScorecard("0")).toBeNull();
  expect(await loadScorecard("1")).toBeTruthy();
});
it("tolerates storage denial without blocking the live store", async () => {
  vi.spyOn(console, "warn").mockImplementation(() => {});
  vi.spyOn(indexedDB, "open").mockImplementation(() => { throw new DOMException("Denied"); });
  expect(await saveScorecard(fixture().saved)).toBe(false);
  expect(await loadScorecard("demo")).toBeNull();
});
it("explains how to get started without a saved match", () => {
  render(<App />);
  expect(host.textContent).toContain("Open this match online first");
  expect(host.textContent).not.toContain("LIVE");
});
it("opens both saved innings offline with a timestamp and disabled account controls", async () => {
  const saved = fixture(150, "chase", "demo", true).saved;
  await saveScorecard(saved);
  render(<App />);
  await act(async () => { await vi.waitFor(() => expect(store.getState().match.savedCard).toBeDefined()); });
  expect(host.textContent).toContain("You're offline — showing the last saved scorecard.");
  expect(host.querySelector("time")?.dateTime).toBe(new Date(saved.cachedAt).toISOString());
  expect(host.textContent).toContain("41/0");
  expect(host.textContent).not.toContain("LIVE");
  expect(button("Sign in")?.disabled).toBe(true);
  const panel = host.querySelector("#match-panel")!;
  expect(panel.textContent).toMatch(/Chaser.*Spinner/);
  act(() => button("1st innings")!.click());
  expect(panel.textContent).toMatch(/Opener.*Seamer/);
});
it("rejects offline mutations without a fetch or a deferred submission", async () => {
  const fetch = vi.fn();
  vi.stubGlobal("fetch", fetch);
  const result = await store.dispatch(matchApi.endpoints.askMatch.initiate({ matchId: "demo", question: "Score?" }));
  expect(result.error).toMatchObject({ status: "CUSTOM_ERROR" });
  expect(fetch).not.toHaveBeenCalled();
});
it("replaces an offline card with the latest run before opening a single socket", async () => {
  const { saved } = fixture();
  const next = fixture(41, "run2");
  await saveScorecard(saved);
  const sockets: Socket[] = [];
  class Socket {
    onopen?: () => void;
    onmessage?: (event: { data: string }) => void;
    close() {}
    constructor(readonly url: string) { sockets.push(this); }
  }
  vi.stubGlobal("WebSocket", Socket);
  const fetch = vi.fn(async () => Response.json(next.head));
  vi.stubGlobal("fetch", fetch);
  store.dispatch(connectToMatch("demo"));
  await vi.waitFor(() => expect(store.getState().match.initialization).toBe("cached"));
  expect(sockets).toHaveLength(0);
  online = true;
  window.dispatchEvent(new Event("online"));
  window.dispatchEvent(new Event("online"));
  await vi.waitFor(() => expect(sockets).toHaveLength(1));
  expect(fetch).toHaveBeenCalledTimes(1);
  expect(sockets[0].url).toContain("since=41");
  expect(store.getState().match.matchRunId).toBe("run2");
  expect(store.getState().match.savedCard).toBeUndefined();
  sockets[0].onopen!();
  const event = { data: JSON.stringify(next.head.last12Deliveries[0]) };
  sockets[0].onmessage!(event);
  sockets[0].onmessage!(event);
  expect(store.getState().connection.status).toBe("LIVE");
  expect(store.getState().match.recentDeliveries).toHaveLength(1);
  expect(sockets).toHaveLength(1);
});

it("never renders stale storage online or waits for IndexedDB before fetching the head", async () => {
  const old = fixture(12, "past").saved;
  await saveScorecard(old);
  localStorage.setItem("krikbuzz:score:v1:demo", JSON.stringify({ ...old, score: old.card.innings[0].summary }));
  const open = vi.spyOn(indexedDB, "open");
  const next = fixture(36542, "now");
  const urls: string[] = [];
  vi.stubGlobal("WebSocket", class {
    constructor(url: string) { urls.push(url); }
    close() {}
  });
  const fetch = vi.fn(async () => Response.json(next.head));
  vi.stubGlobal("fetch", fetch);
  const seen = new Set<string | null>();
  const unsubscribe = store.subscribe(() => seen.add(store.getState().match.matchRunId));
  online = true;
  store.dispatch(connectToMatch("demo"));
  await vi.waitFor(() => expect(urls).toHaveLength(1));
  unsubscribe();
  expect(open).not.toHaveBeenCalled();
  expect(fetch).toHaveBeenCalledTimes(1);
  expect(urls[0]).toContain("since=36542");
  expect(seen).toEqual(new Set([null, "now"]));
});
it("uses the install event only on request and hides the action after installation", () => {
  render(<Header compact={false} />);
  const prompt = vi.fn();
  act(() => { window.dispatchEvent(Object.assign(new Event("beforeinstallprompt"), { prompt })); });
  expect(prompt).not.toHaveBeenCalled();
  act(() => button("Install app")!.click());
  expect(prompt).toHaveBeenCalledOnce();
  act(() => { window.dispatchEvent(new Event("appinstalled")); });
  expect(button("Install app")).toBeUndefined();
});
it("offers an intentional update instead of interrupting the match", () => {
  render(<UpdateNotice />);
  expect(host.textContent).toContain("update available");
  expect(update).not.toHaveBeenCalled();
  act(() => button("Refresh app")!.click());
  expect(update).toHaveBeenCalledWith(true);
});
