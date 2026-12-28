// @vitest-environment jsdom
import { act, type ReactElement } from "react";
import { createRoot } from "react-dom/client";
import { renderToStaticMarkup } from "react-dom/server";
import { Provider } from "react-redux";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import App from "../App";
import { createAppStore } from "../app/store";
import { CommentaryFeed } from "../components/commentary/CommentaryFeed";
import { ConnectionIndicator } from "../components/common/ConnectionIndicator";
import { ErrorState } from "../components/common/ErrorState";
import { BattingTable } from "../components/match/BattingTable";
import { BowlingTable } from "../components/match/BowlingTable";
import { CurrentOver } from "../components/match/CurrentOver";
import { DeliveryBadge } from "../components/match/DeliveryBadge";
import { MatchTabs } from "../components/match/MatchTabs";
import { LiveScoreboard } from "../components/match/LiveScoreboard";
import { connectionChanged, deliveryProcessed } from "../features/connection/connectionSlice";
import { clearScore, loadScore, saveScore } from "../features/match/matchCache";
import { initializeMatch, receiveBall, resetMatch, showCachedScore, updateCommentary } from "../features/match/matchSlice";
import type { InningsCard } from "../features/match/matchDisplay";
import { reconnectToMatch } from "../middleware/websocketMiddleware";
import { baseApi } from "../services/baseApi";
import type { Ball } from "../services/contracts";
import { ball, snapshot } from "./fixtures";

let store: ReturnType<typeof createAppStore>;

beforeEach(() => {
  store = createAppStore();
  vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true);
});

afterEach(() => {
  clearScore("demo");
  store.dispatch(baseApi.util.resetApiState());
  vi.useRealTimers();
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
});

function render(view: ReactElement) {
  const node = document.createElement("div");
  node.innerHTML = renderToStaticMarkup(<Provider store={store}>{view}</Provider>);
  return node;
}

function seed(data = snapshot()) {
  store.dispatch(initializeMatch(data));
  store.dispatch(connectionChanged({ status: "LIVE" }));
}

function firstInnings(): InningsCard {
  const { teamA, teamB } = snapshot().match;
  return {
    inningsNumber: 1, battingTeam: teamA, bowlingTeam: teamB,
    batting: [{
      playerId: "p1", name: "Batter", runs: 28, ballsFaced: 20, strikeRate: 140,
      fours: 2, sixes: 1, dismissalStatus: "not_out",
    }],
    bowling: [{
      playerId: "p3", name: "Bowler", runsConceded: 17, wickets: 2, economyRate: 8.5,
      legalBalls: 12, overs: "2.0",
    }],
    summary: {
      totalRuns: 161, wickets: 6, overs: "20.0", legalBalls: 120, target: null,
      runRate: 8.05, extras: { total: 3, wides: 2, noBalls: 1 },
    },
  };
}

describe("match presentation", () => {
  it("offers a mobile account popover alongside direct sign in", () => {
    const view = render(<App />);
    const trigger = view.querySelector('[popovertarget="mobile-menu"]');
    expect(trigger?.getAttribute("aria-label")).toBe("Site menu");
    expect(view.querySelector("#mobile-menu")?.textContent).toContain("Create account");
    expect(view.querySelector("header")?.textContent).toContain("Sign in");
  });

  it("keeps the score accessible and the stadium independent of delivery data", () => {
    seed();
    const view = render(<LiveScoreboard />);
    expect(view.querySelector(".stadium [aria-live=polite]")?.textContent).toContain("41/2");
    expect(view.querySelector(".stadium [aria-atomic=true]")).not.toBeNull();
  });

  it("renders the first innings with verified score, remaining balls and labelled estimate", () => {
    seed();
    const view = render(<LiveScoreboard />);
    expect(view.textContent).toContain("Team A");
    expect(view.textContent).toContain("Team B");
    expect(view.textContent).toContain("1st innings");
    expect(view.textContent).toContain("41/2");
    expect(view.textContent).toContain("5.5 / 20 ov");
    expect(view.textContent).toContain("Run rate7.03");
    expect(view.textContent).toContain("Balls left85");
    expect(view.textContent).toContain("Projected (est.)141");
    expect(view.textContent).not.toMatch(/sequence|cursor|attempt/i);
  });

  it("shows the first innings score, target, required rate and chase equation", () => {
    const data = snapshot();
    Object.assign(data.currentInnings!, {
      inningsNumber: 2, battingTeam: data.match.teamB, bowlingTeam: data.match.teamA,
      totalRuns: 120, legalBalls: 96, overs: "16.0", target: 162, requiredRunRate: 10.5,
    });
    seed(data);
    const view = render(<LiveScoreboard first={firstInnings()} />);
    expect(view.textContent).toContain("Team B need 42 runs from 24 balls");
    expect(view.textContent).toContain("Team A · 161/6");
    expect(view.textContent).toContain("Req. rate10.50");
    expect(view.textContent).toContain("Target162");
    expect(view.textContent).not.toContain("Projected");
  });

  it.each([
    [162, "Team B won by 8 wickets"], [161, "Match tied"], [156, "Team A won by 5 runs"],
  ] as const)("shows the completed chase at %i runs", (runs, outcome) => {
    const data = snapshot();
    Object.assign(data.currentInnings!, {
      inningsNumber: 2, battingTeam: data.match.teamB, bowlingTeam: data.match.teamA,
      totalRuns: runs, legalBalls: 120, overs: "20.0", target: 162,
    });
    seed(data);
    const view = render(<LiveScoreboard />);
    expect(view.textContent).toContain(outcome);
    expect(view.textContent).not.toContain("LIVE");
  });

  it("marks strike and uses the server's figures, including a new bowler without a legal ball", () => {
    seed();
    const card = firstInnings();
    const batting = render(<BattingTable loading={false} card={card} />);
    expect(batting.querySelector("tbody th")?.textContent).toContain("Batter on strike");
    expect(Array.from(batting.querySelectorAll("tbody tr:first-child td"), (cell) => cell.textContent))
      .toEqual(["28", "20", "2", "1", "140.0"]);
    expect(render(<BowlingTable loading={false} card={card} />).textContent).toContain("8.50");
    card.bowling = [];
    const table = render(<BowlingTable loading={false} card={card} />);
    expect(table.textContent).toContain("Bowler");
    expect(table.querySelector("tbody td")?.textContent).toBe("—");
  });

  it("clears previous-run summaries and commentary without resetting the global sequence", () => {
    seed();
    store.dispatch(receiveBall(ball(41, { matchRunId: "run2", commentary: "New run" })));
    expect(store.getState().match.lastProcessedSeq).toBe(41);
    const view = render(<CommentaryFeed expanded loading={false} />);
    expect(view.querySelectorAll("li")).toHaveLength(1);
    expect(view.textContent).toContain("New run");
  });

  it.each([
    ["0", { batterRuns: 0 }], ["1", { batterRuns: 1 }], ["2", { batterRuns: 2 }],
    ["3", { batterRuns: 3 }], ["4", { batterRuns: 4 }], ["6", { batterRuns: 6 }],
    ["WD", { extraType: "WIDE", batterRuns: 0 }], ["NB", { extraType: "NO_BALL", batterRuns: 0 }],
    ["NB+4", { extraType: "NO_BALL", batterRuns: 4 }], ["W", { isWicket: true }],
  ] satisfies [string, Partial<Ball>][])("uses a readable %s badge", (label, props) => {
    const view = render(<DeliveryBadge ball={ball(1, props)} />);
    expect(view.textContent).toBe(label);
    expect(view.querySelector("[role=img]")?.getAttribute("aria-label")).toBeTruthy();
  });
});

describe("commentary", () => {
  it("requests earlier deliveries on demand without changing the live cursor", async () => {
    seed();
    const fetch = vi.fn(async () => Response.json({
      balls: [ball(38, { commentary: "Earlier ball" }), ball(39)], hasMore: false,
    }));
    vi.stubGlobal("fetch", fetch);
    const host = document.createElement("div");
    const root = createRoot(host);
    try {
      await act(async () => root.render(<Provider store={store}><CommentaryFeed expanded loading={false} /></Provider>));
      expect(fetch).not.toHaveBeenCalled();
      await act(async () => host.querySelector("button")!.click());
      expect(fetch).toHaveBeenCalledWith(expect.objectContaining({
        url: "http://localhost:5000/api/matches/demo/commentary?runId=run1&before=40",
      }));
      expect(host.textContent).toContain("Earlier ball");
      expect(host.querySelector("button")).toBeNull();
      expect(store.getState().match.lastProcessedSeq).toBe(40);
      expect(store.getState().match.recentDeliveries.map(b => b.seq)).toEqual([38, 39, 40]);
    } finally {
      await act(async () => root.unmount());
    }
  });

  it("uses the factual dismissal until commentary arrives", () => {
    const data = snapshot();
    data.last12Deliveries = [ball(40, { isWicket: true, dismissedPlayer: ball(40).batter })];
    seed(data);
    const feed = <CommentaryFeed expanded loading={false} />;
    expect(render(feed).textContent).toContain("Batter is dismissed.");
    store.dispatch(updateCommentary({ matchId: "demo", seq: 40, commentary: "Confirmed dismissal" }));
    expect(render(feed).textContent).toContain("Confirmed dismissal");
    expect(store.getState().match.lastProcessedSeq).toBe(40);
  });

  it("keeps illegal balls in the same over and omits summaries for partial histories", () => {
    const data = snapshot();
    const deliveries = Array.from({ length: 7 }, (_, index) => ball(34 + index, {
      deliveryNumber: index + 1, isLegal: index !== 1, extraType: index === 1 ? "WIDE" : null,
      totalRuns: 1, batterRuns: index === 1 ? 0 : 1,
    }));
    data.last12Deliveries = deliveries.slice(1);
    seed(data);
    const feed = <CommentaryFeed expanded loading={false} />;
    expect(render(feed).textContent).not.toContain("End of over");
    data.last12Deliveries = deliveries.slice(0, 6);
    seed(data);
    expect(render(<CurrentOver />).querySelectorAll("[role=img]")).toHaveLength(6);
    expect(render(<CurrentOver />).textContent).toContain("1 ball left");
    data.last12Deliveries = deliveries;
    seed(data);
    expect(render(feed).textContent).toContain("End of over 6");
    expect(render(feed).textContent).toContain("7 runs");
  });

  it("shows distinct loading and empty states", () => {
    const app = render(<App />);
    for (const label of ["score", "players", "commentary"]) {
      expect(app.querySelector(`[aria-label="Loading ${label}"]`)).not.toBeNull();
    }
    seed(snapshot(0));
    expect(render(<CommentaryFeed expanded loading={false} />).textContent).toContain("first delivery");
  });
});

describe("connection and navigation", () => {
  it.each([
    ["CONNECTING", "Connecting"], ["SYNCING", "Syncing"], ["LIVE", "Connected"],
    ["RECONNECTING", "Reconnecting"], ["OFFLINE", "Offline"], ["ERROR", "Error"],
  ] as const)("indicates %s in text", (status, label) => {
    store.dispatch(connectionChanged({ status }));
    expect(render(<ConnectionIndicator />).textContent).toContain(label);
  });

  it("preserves the offline score, shows its timestamp and dispatches retry", async () => {
    seed();
    store.dispatch(deliveryProcessed(Date.now()));
    store.dispatch(connectionChanged({ status: "OFFLINE" }));
    const spy = vi.spyOn(store, "dispatch");
    const host = document.createElement("div");
    const root = createRoot(host);
    try {
      await act(async () => root.render(<Provider store={store}><ErrorState /><LiveScoreboard /></Provider>));
      expect(host.textContent).toContain("Offline");
      expect(host.textContent).toContain("41/2");
      expect(host.querySelector("time")).not.toBeNull();
      expect(host.textContent).not.toContain("LIVE");
      await act(async () => host.querySelector("button")!.click());
      expect(spy).toHaveBeenCalledWith(reconnectToMatch());
    } finally {
      await act(async () => root.unmount());
    }
  });

  it("labels a saved chase without suggesting that the innings has yet to start", () => {
    const data = snapshot();
    Object.assign(data.currentInnings!, {
      inningsNumber: 2, battingTeam: data.match.teamB, bowlingTeam: data.match.teamA,
      totalRuns: 120, legalBalls: 96, overs: "16.0", target: 162,
    });
    seed(data);
    saveScore(store.getState().match);
    store.dispatch(resetMatch());
    store.dispatch(showCachedScore(loadScore("demo")!));
    store.dispatch(connectionChanged({ status: "OFFLINE" }));
    const view = render(<App />);
    expect(view.querySelector("time")).not.toBeNull();
    expect(view.textContent).toContain("Saved score");
    expect(view.textContent).toContain("Team B need 42 runs from 24 balls");
    expect(view.textContent).toContain("Req. rate10.50");
    expect(view.textContent).toContain("Reconnect to load the delivery history");
    expect(view.textContent).not.toMatch(/LIVE|first ball|first delivery|0 wickets/);
  });

  it("provides a recovery action for unavailable matches", () => {
    store.dispatch(connectionChanged({ status: "ERROR", error: "Match not found." }));
    const view = render(<App />);
    expect(view.textContent).toContain("Match unavailable");
    expect(Array.from(view.querySelectorAll("button")).find((button) => button.textContent === "Retry")?.textContent).toBe("Retry");
    expect(view.querySelector("[aria-label='Loading score']")).toBeNull();
  });

  it.each([true, false])("keeps secondary sections accessible with keyboard and pointer (mobile %s)", async (mobile) => {
    vi.stubGlobal("matchMedia", () => ({ matches: mobile }));
    const host = document.body.appendChild(document.createElement("div"));
    const root = createRoot(host);
    const change = vi.fn();
    try {
      await act(async () => root.render(<Provider store={store}><MatchTabs active="Summary" onChange={change} /></Provider>));
      expect(host.querySelectorAll("[role=tab]")).toHaveLength(mobile ? 3 : 5);
      const more = host.querySelector<HTMLButtonElement>("[aria-expanded]")!;
      expect(more.getAttribute("aria-current")).toBe("page");
      await act(async () => more.click());
      expect(document.activeElement?.textContent).toBe(mobile ? "Analytics" : "Predictions");
      const press = async (key: string) => act(async () => {
        document.activeElement?.dispatchEvent(new KeyboardEvent("keydown", { key, bubbles: true }));
      });
      await press("End");
      expect(document.activeElement?.textContent).toBe("Summary");
      await press("Escape");
      expect(document.activeElement).toBe(more);
      await act(async () => more.click());
      await act(async () => { document.body.dispatchEvent(new Event("pointerdown", { bubbles: true })); });
      expect(more.getAttribute("aria-expanded")).toBe("false");
      expect(change).not.toHaveBeenCalled();
    } finally {
      await act(async () => root.unmount());
      host.remove();
    }
  });

  it("sorts commentary, submits Quick Ask once and updates live stats without opening another socket", async () => {
    vi.useFakeTimers({ toFake: ["setTimeout", "clearTimeout"] });
    const data = snapshot();
    data.last12Deliveries = Array.from({ length: 12 }, (_, i) => ball(29 + i, { commentary: `Delivery ${29 + i}` }));
    const card = { matchId: "demo", matchRunId: "run1", innings: [firstInnings()] };
    const fetchMock = vi.fn(async (input: Request) => {
      if (input.url.endsWith("/ai/ask")) return Response.json({
        answer: "Verified score", asOfSequence: 40, evidence: [], source: "DETERMINISTIC",
      });
      const scope = { matchId: "demo", matchRunId: card.matchRunId };
      if (input.url.endsWith("/leaderboard")) return Response.json({ ...scope, leaderboard: [] });
      if (input.url.endsWith("/predictions/current")) return Response.json({ ...scope, isOpen: false });
      return Response.json(new URL(input.url).pathname.endsWith("/scorecard") ? card : data);
    });
    const matchReads = () => fetchMock.mock.calls.filter(([req]) => /\/demo(\/scorecard)?$/.test(new URL(req.url).pathname));
    vi.stubGlobal("fetch", fetchMock);
    let sockets = 0;
    class Socket {
      onopen?: () => void;
      constructor() { sockets++; queueMicrotask(() => this.onopen?.()); }
      close() {}
    }
    vi.stubGlobal("WebSocket", Socket);
    const host = document.createElement("div");
    const root = createRoot(host);
    try {
      await act(async () => {
        root.render(<Provider store={store}><App /></Provider>);
      });
      await act(async () => {
        await vi.waitFor(() => expect(sockets).toBe(1));
        await vi.advanceTimersByTimeAsync(200);
      });
      const tabs = host.querySelectorAll<HTMLButtonElement>("[role=tab]");
      expect(host.querySelectorAll("#match-panel li")).toHaveLength(8);
      expect(host.querySelector("#match-panel li")?.textContent).toContain("Delivery 40");
      await act(async () => host.querySelector<HTMLButtonElement>('#match-panel section button')!.click());
      expect(host.querySelectorAll("#match-panel li")).toHaveLength(12);
      const order = host.querySelector("select")!;
      await act(async () => {
        order.value = "oldest";
        order.dispatchEvent(new Event("change", { bubbles: true }));
      });
      expect(host.querySelector("#match-panel li")?.textContent).toContain("Delivery 29");
      const quick = host.querySelector<HTMLInputElement>(".quick-ask input")!;
      await act(async () => {
        Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, "value")!.set!.call(quick, "Current score?");
        quick.dispatchEvent(new Event("input", { bubbles: true }));
      });
      expect(host.querySelectorAll(".quick-ask")).toHaveLength(1);
      await act(async () => {
        quick.form!.dispatchEvent(new Event("submit", { bubbles: true, cancelable: true }));
        await vi.advanceTimersByTimeAsync(20);
      });
      expect(host.querySelector("#match-panel")?.textContent).toContain("Current score?");
      expect(host.querySelector("#match-panel")?.textContent).toContain("Verified score");
      expect(fetchMock.mock.calls.filter(([req]) => req.url.endsWith("/ai/ask"))).toHaveLength(1);
      const more = host.querySelector<HTMLButtonElement>('[aria-controls="match-more"]')!;
      const option = (name: string) => Array.from(host.querySelectorAll<HTMLButtonElement>("#match-more button")).find(b => b.textContent === name)!;
      await act(async () => more.click());
      await act(async () => option("Commentary").click());
      expect(option("Commentary").getAttribute("aria-current")).toBe("page");
      await act(async () => more.click());
      await act(async () => option("Match Info").click());
      expect(host.querySelector("#match-panel")?.textContent).toContain("Overs per innings");
      await act(async () => tabs[0].click());
      expect(sockets).toBe(1);
      expect(matchReads()).toHaveLength(2);
      expect(store.getState().match.lastProcessedSeq).toBe(40);
      await act(async () => {
        store.dispatch(receiveBall(ball(41)));
        store.dispatch(receiveBall(ball(42)));
      });
      await act(async () => { await vi.advanceTimersByTimeAsync(200); });
      expect(matchReads()).toHaveLength(3);
      expect(sockets).toBe(1);
      await act(async () => {
        store.dispatch(receiveBall(ball(43, { matchRunId: "run2", commentary: "Next match" })));
      });
      expect(host.querySelector("#match-panel")?.textContent).toContain("Next match");
      expect(host.querySelector("#match-panel")?.textContent).not.toContain("Delivery 40");
      expect(host.querySelector("table")).toBeNull();
      card.matchRunId = "run2";
      card.innings[0].batting[0].runs = 4;
      await act(async () => { await vi.advanceTimersByTimeAsync(200); });
      expect(host.querySelector("tbody td")?.textContent).toBe("4");
      expect(matchReads()).toHaveLength(4);
      await act(async () => tabs[4].click());
      expect(host.querySelector("#match-panel")?.textContent).not.toContain("Verified score");
      expect(sockets).toBe(1);
    } finally {
      await act(async () => root.unmount());
    }
  });
});
