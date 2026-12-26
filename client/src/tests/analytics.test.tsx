// @vitest-environment jsdom
import { act } from "react";
import { createRoot, type Root } from "react-dom/client";
import { Provider } from "react-redux";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import App from "../App";
import { createAppStore } from "../app/store";
import AnalyticsPanel from "../components/analytics/AnalyticsPanel";
import { connectionChanged } from "../features/connection/connectionSlice";
import { initializeMatch, receiveBall, resetMatch } from "../features/match/matchSlice";
import { baseApi } from "../services/baseApi";
import type { MatchAnalytics } from "../services/contracts";
import { ball, snapshot } from "./fixtures";

function analytics(): MatchAnalytics {
  const { teamA, teamB } = snapshot().match;
  const probability = { kind: "heuristic" as const, defending: 38, chasing: 62 };
  const over = { over: 1, runs: 10, wickets: 1, legalBalls: 6, cumulativeRuns: 10, runRate: 10, requiredRunRate: null };
  const phases = [{ name: "Powerplay", fromOver: 1, toOver: 6, runs: 10, wickets: 1, legalBalls: 6, runRate: 10 }];
  return {
    matchId: "demo", matchRunId: "run1", asOfSequence: 40, status: "live", probability,
    probabilityHistory: [
      { seq: 39, overs: "0.1", runs: 0, wickets: 0, ...probability, defending: 51, chasing: 49 },
      { seq: 40, overs: "0.2", runs: 6, wickets: 0, ...probability },
    ],
    innings: [
      { inningsNumber: 1, battingTeam: teamA, target: null, overs: [over], phases, partnerships: [] },
      { inningsNumber: 2, battingTeam: teamB, target: 180, phases,
        overs: [{ ...over, runs: 6, wickets: 0, legalBalls: 2, cumulativeRuns: 6, runRate: 18, requiredRunRate: 8.85 }],
        partnerships: [{ batters: ["Nia", "Mia"], runs: 6, legalBalls: 2, runRate: 18 }] },
    ],
    keyEvents: [{ seq: 3, innings: 1, over: 1, deliveryNumber: 3, type: "wicket", description: "Batter out at 4/1" }],
  };
}

let host: HTMLDivElement;
let root: Root;
let store: ReturnType<typeof createAppStore>;
let response: MatchAnalytics;
const fetchMock = vi.fn(async (_request: Request) => Response.json(response));

beforeEach(() => {
  vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true);
  vi.stubGlobal("fetch", fetchMock);
  response = analytics();
  fetchMock.mockReset();
  fetchMock.mockImplementation(async () => Response.json(response));
  host = document.createElement("div");
  root = createRoot(host);
  store = createAppStore();
});

afterEach(async () => {
  await act(async () => root.unmount());
  store.dispatch(baseApi.util.resetApiState());
  vi.unstubAllGlobals();
});

async function show() {
  store.dispatch(initializeMatch(snapshot()));
  store.dispatch(connectionChanged({ status: "LIVE" }));
  await act(async () => root.render(<Provider store={store}><AnalyticsPanel /></Provider>));
}

async function see(text: string) {
  await vi.waitFor(async () => {
    await act(async () => { await new Promise((resolve) => setTimeout(resolve, 20)); });
    expect(host.textContent).toContain(text);
  }, { timeout: 3000 });
}

describe("live match analytics", () => {
  it("only loads on tab selection and reuses the dashboard socket", async () => {
    let sockets = 0;
    vi.stubGlobal("WebSocket", class {
      onopen?: () => void;
      constructor() { sockets++; queueMicrotask(() => this.onopen?.()); }
      close() {}
    });
    fetchMock.mockImplementation(async (req) => {
      if (req.url.endsWith("/analytics")) return Response.json(response);
      if (req.url.endsWith("/demo")) return Response.json(snapshot());
      return Response.json({ matchId: "demo", matchRunId: "run1", innings: [], leaderboard: [], messages: [], isOpen: false });
    });
    await act(async () => root.render(<Provider store={store}><App /></Provider>));
    await see("41/2");
    expect(fetchMock.mock.calls.some(([req]) => req.url.endsWith("/analytics"))).toBe(false);
    const tab = [...host.querySelectorAll<HTMLButtonElement>("[role=tab]")].find((t) => t.textContent === "Analytics")!;
    await act(async () => tab.click());
    await see("Win probability");
    expect(tab.getAttribute("aria-selected")).toBe("true");
    expect(sockets).toBe(1);
  });

  it("shows loading, a recoverable failure, then an unstarted match", async () => {
    fetchMock.mockResolvedValueOnce(new Response(null, { status: 503 }));
    response.innings = [];
    await show();
    expect(host.textContent).toContain("Loading analytics");
    await see("Could not load analytics");
    await act(async () => host.querySelector("button")!.click());
    await see("after the first delivery");
    expect(fetchMock).toHaveBeenCalledTimes(2);
  });

  it("labels heuristic odds, plots real series and supports keyboard inspection and innings selection", async () => {
    await show();
    await see("Heuristic estimate");
    expect(host.textContent).toContain("62%");
    expect(host.textContent).toContain("Nia & Mia");
    expect(host.textContent).toContain("Batter out at 4/1");
    expect(host.querySelectorAll("figure")).toHaveLength(4);
    expect(host.querySelectorAll("figure rect")).toHaveLength(2);
    expect(host.querySelector("figure title")?.textContent).toContain("TA over 1, 1 wicket");
    const sliders = host.querySelectorAll("[role=slider]");
    expect(sliders[2].getAttribute("aria-valuetext")).toContain("TA 10, TB 6");
    expect(sliders[3].getAttribute("aria-valuetext")).toContain("Current 18.00, Required 8.85");
    await act(async () => { sliders[0].dispatchEvent(new KeyboardEvent("keydown", { key: "ArrowLeft", bubbles: true })); });
    expect(host.querySelector("[role=tooltip]")?.textContent).toContain("51%");
    await act(async () => host.querySelector<HTMLButtonElement>("button[aria-pressed=false]")!.click());
    expect(host.querySelector("table")?.getAttribute("aria-label")).toContain("Team A");
    expect(fetchMock).toHaveBeenCalledTimes(1);
  });

  it("withholds estimates and chase rates in the first innings", async () => {
    response.innings.pop();
    response.probability = null;
    response.probabilityHistory = [];
    await show();
    await see("first delivery of the chase");
    expect(host.querySelectorAll("figure")).toHaveLength(2);
    expect(host.textContent).not.toContain("62%");
  });

  it("coalesces replay, refreshes after reconnection and reports a completed win", async () => {
    await show();
    await see("62%");
    await act(async () => {
      store.dispatch(connectionChanged({ status: "SYNCING" }));
      store.dispatch(receiveBall(ball(41)));
      store.dispatch(receiveBall(ball(42)));
    });
    response.asOfSequence = 42;
    response.status = "completed";
    response.probability = { kind: "win", chasing: 100, defending: 0 };
    await act(async () => { store.dispatch(connectionChanged({ status: "LIVE" })); });
    await see("Team B won");
    expect(host.textContent).toContain("100%");
    expect(fetchMock).toHaveBeenCalledTimes(2);
  });

  it("keeps a tie distinct from a live prediction", async () => {
    response.status = "completed";
    response.probability = { kind: "tie", chasing: 50, defending: 50 };
    await show();
    await see("Match tied");
    expect(host.textContent).toContain("Final result");
    expect(host.textContent).not.toContain("Team B won");
  });

  it("reloads public analytics after the session cache resets without a new delivery", async () => {
    await show();
    await see("62%");
    response.probability = { kind: "heuristic", defending: 42, chasing: 58 };
    await act(async () => { store.dispatch(baseApi.util.resetApiState()); });
    await see("58%");
    expect(fetchMock).toHaveBeenCalledTimes(2);
  });

  it("drops old figures immediately on match and run switches", async () => {
    await show();
    await see("62%");
    response.matchId = "another";
    response.probability = null;
    response.innings = [];
    await act(async () => {
      store.dispatch(resetMatch());
      store.dispatch(initializeMatch(snapshot(40, "another")));
    });
    expect(host.textContent).not.toContain("62%");
    await see("after the first delivery");
    expect(fetchMock.mock.calls.at(-1)?.[0].url).toMatch(/another\/analytics$/);
    response = { ...analytics(), matchId: "another", matchRunId: "run2", asOfSequence: 41 };
    await act(async () => { store.dispatch(receiveBall(ball(41, { matchId: "another", matchRunId: "run2" }))); });
    await see("62%");
    expect(fetchMock).toHaveBeenCalledTimes(3);
  });
});
