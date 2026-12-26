// @vitest-environment jsdom
import { act } from "react";
import { createRoot, type Root } from "react-dom/client";
import { Provider } from "react-redux";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import App from "../App";
import { createAppStore } from "../app/store";
import { logout, setCredentials } from "../features/auth/authSlice";
import { baseApi } from "../services/baseApi";
import type { LeaderboardEntry } from "../services/leaderboardApi";
import type { HistoryEntry, Opportunity } from "../services/predictionApi";
import { ball, snapshot } from "./fixtures";

const scope = { matchId: "demo", matchRunId: "run1" };
const credentials = (id: string) => ({
  token: "token-" + id,
  user: { id, name: "Fan", role: "fan" as const, email: id + "@example.test" },
});
function entry(rank: number, userId = "fan" + rank): LeaderboardEntry {
  return { rank, userId, name: "Sam Lee", totalPoints: 10, correctPredictions: 1,
    totalPredictions: 1, adjacentPredictions: 0, accuracy: 100 };
}
function pick(fields: Partial<HistoryEntry> = {}): HistoryEntry {
  return {
    id: "pick", innings: 1, over: 6, bucket: "0-5", status: "pending", points: null,
    submittedAt: "2026-12-22T10:00:00Z", scoredAt: null, actualRuns: null, actualBucket: null, ...fields,
  };
}
const update = (throughSeq: number) => ({
  ...scope, type: "leaderboard_update", throughSeq, leaderboard: [entry(1)],
});

class Socket {
  onopen?: () => void;
  onmessage?: (message: MessageEvent) => void;
  constructor() { sockets.push(this); queueMicrotask(() => this.onopen?.()); }
  close() {}
  send(value: unknown) { this.onmessage?.(new MessageEvent("message", { data: JSON.stringify(value) })); }
}

let store: ReturnType<typeof createAppStore>;
let sockets: Socket[];
let requests: Request[];
let history: HistoryEntry[];
let board: LeaderboardEntry[];
let opportunity: Opportunity;
let host: HTMLDivElement;
let root: Root;
let post: (req: Request) => Promise<Response>;
let leaderboard: () => Promise<Response>;

const reads = (path: string) => requests.filter((req) => req.url.endsWith(path));
const card = () => host.querySelector<HTMLElement>('[aria-label="Predict next over"]')!;
const radio = (bucket = "6-10") => card().querySelector<HTMLInputElement>(`[value="${bucket}"]`)!;
const button = (text: string) => Array.from(host.querySelectorAll("button")).find((b) => b.textContent === text)!;
const click = async (node: HTMLElement) => { await act(async () => node.click()); };
const emit = async (value: unknown) => { await act(async () => sockets.at(-1)!.send(value)); };
const wait = async () => { await act(async () => { await new Promise((resolve) => setTimeout(resolve, 25)); }); };

beforeEach(() => {
  vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true);
  vi.stubGlobal("WebSocket", Socket);
  localStorage.clear();
  store = createAppStore();
  host = document.createElement("div");
  document.body.append(host);
  root = createRoot(host);
  sockets = [];
  requests = [];
  history = [];
  board = [];
  opportunity = { ...scope, isOpen: true, innings: 1, over: 7, availableBuckets: ["0-5", "6-10", "11+"] };
  post = async (req) => {
    const body = await req.json();
    history = [pick(body)];
    return Response.json({ prediction: { ...body, id: "pick", matchId: "demo", points: null } }, { status: 201 });
  };
  leaderboard = async () => Response.json({ ...scope, leaderboard: board });
  vi.stubGlobal("fetch", async (req: Request) => {
    requests.push(req.clone());
    const path = new URL(req.url).pathname;
    if (path.endsWith("/predictions/current")) return Response.json(opportunity);
    if (path.endsWith("/predictions/me")) return Response.json({ ...scope, predictions: history });
    if (path.endsWith("/predictions")) return post(req);
    if (path.endsWith("/leaderboard")) return leaderboard();
    if (path.endsWith("/leaderboard/me")) {
      const userId = req.headers.get("authorization")?.split("token-")[1];
      const row = board.find((item) => item.userId === userId);
      return Response.json({ ...scope, userId, totalPoints: 0, rank: null, accuracy: 0,
        correctPredictions: 0, adjacentPredictions: 0, incorrectPredictions: 0, pendingPredictions: 0,
        voidPredictions: 0, totalPredictions: 0, ...row });
    }
    if (path.endsWith("/scorecard")) return Response.json({ ...scope, innings: [] });
    return Response.json(snapshot());
  });
});

afterEach(async () => {
  await act(async () => root.unmount());
  host.remove();
  store.dispatch(baseApi.util.resetApiState());
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
});

async function mount(id?: string) {
  if (id) store.dispatch(setCredentials(credentials(id)));
  await act(async () => root.render(<Provider store={store}><App /></Provider>));
  await wait();
}

describe("prediction windows", () => {
  it("loads public opportunities and standings without credentials or private reads", async () => {
    await mount();
    expect(card().textContent).toContain("Innings 1 · Over 7");
    expect(card().querySelectorAll('input[type="radio"]')).toHaveLength(3);
    expect(reads("/predictions/current")).toHaveLength(1);
    expect(reads("/leaderboard")).toHaveLength(1);
    expect(reads("/me")).toHaveLength(0);
    expect(requests.every((req) => !req.headers.has("authorization"))).toBe(true);
  });

  it("opens the existing sign-in gate and keeps a guest selection for the same revalidated target", async () => {
    await mount();
    await click(radio());
    await click(button("Sign in to predict"));
    expect(host.querySelector('[role="dialog"]')?.textContent).toContain("submit your prediction");
    await act(async () => { store.dispatch(setCredentials(credentials("a"))); });
    await wait();
    expect(radio().checked).toBe(true);
    expect(reads("/predictions")).toHaveLength(0);
    expect(reads("/predictions/current")).toHaveLength(2);
    expect(sockets).toHaveLength(1);
  });

  it("discards the guest choice when authentication spans a window change", async () => {
    await mount();
    await click(radio());
    opportunity.over = 8;
    await act(async () => { store.dispatch(setCredentials(credentials("a"))); });
    await wait();
    expect(card().textContent).toContain("Over 8");
    expect(radio().checked).toBe(false);
    expect(button("Submit prediction").disabled).toBe(true);
  });

  it("sends exactly the authenticated target once and locks a confirmed prediction", async () => {
    await mount("a");
    await click(radio());
    const submit = button("Submit prediction");
    await act(async () => { submit.click(); submit.click(); });
    await wait();
    expect(reads("/predictions")).toHaveLength(1);
    const [req] = reads("/predictions");
    expect(req.method).toBe("POST");
    expect(await req.json()).toEqual({ innings: 1, over: 7, bucket: "6-10" });
    expect(req.headers.get("authorization")).toBe("Bearer token-a");
    expect(reads("/me").every((item) => item.headers.get("authorization") === "Bearer token-a")).toBe(true);
    expect(reads("/leaderboard")[0].headers.has("authorization")).toBe(false);
    expect(card().textContent).toContain("Confirmed · 6–10 runs");
    expect(radio().matches(":disabled")).toBe(true);
    expect(reads("/predictions/current")).toHaveLength(2);
    expect(reads("/predictions/me")).toHaveLength(2);
  });

  it.each([
    ["PREDICTION_ALREADY_EXISTS", "already predicted"], ["PREDICTION_LOCKED", "over is locked"],
  ])("explains %s and revalidates", async (code, message) => {
    post = async () => Response.json({ code }, { status: 409 });
    await mount("a");
    await click(radio());
    await click(button("Submit prediction"));
    await wait();
    expect(card().textContent).toContain(message);
    expect(reads("/predictions/current")).toHaveLength(2);
    expect(reads("/predictions/me")).toHaveLength(2);
    expect(radio().checked).toBe(false);
  });

  it("expires a 401 session without disconnecting the scoreboard", async () => {
    post = async () => Response.json({}, { status: 401 });
    await mount("a");
    await click(radio());
    await click(button("Submit prediction"));
    await wait();
    expect(store.getState().auth.user).toBeNull();
    expect(host.querySelector('[role="dialog"]')?.textContent).toContain("session expired");
    expect(sockets).toHaveLength(1);
  });

  it("does not claim success after a failed request", async () => {
    post = async () => { throw new Error("offline"); };
    await mount("a");
    await click(radio());
    await click(button("Submit prediction"));
    await wait();
    expect(card().textContent).toContain("Couldn’t confirm");
    expect(card().textContent).not.toContain("Confirmed ·");
  });

  it.each(["WIDE", "NO_BALL"] as const)("refreshes on completion and a first-ball %s, skipping ordinary attempts", async (extraType) => {
    await mount("a");
    await click(radio());
    await emit(ball(41));
    await wait();
    expect(reads("/predictions/current")).toHaveLength(2);
    opportunity.over = 8;
    const illegal = { isLegal: false, extraType, over: 7, batterRuns: 0, extraRuns: 1, totalRuns: 1 };
    await emit(ball(42, { ...illegal, deliveryNumber: 1 }));
    await wait();
    expect(radio().checked).toBe(false);
    expect(card().textContent).toContain("Over 8");
    await emit(ball(43, { ...illegal, deliveryNumber: 2 }));
    await wait();
    expect(reads("/predictions/current")).toHaveLength(3);
  });

  it("explains a closed window without offering submission", async () => {
    opportunity = { ...opportunity, isOpen: false, over: null, closedReason: "NO_UPCOMING_OVER" };
    await mount("a");
    expect(card().textContent).toContain("No upcoming over");
    expect(card().querySelector("input")).toBeNull();
  });
});

describe("history and personal standings", () => {
  it.each([
    ["scored", 10, "Exact · +10 pts"], ["scored", 3, "Adjacent · +3 pts"],
    ["scored", 0, "Incorrect · 0 pts"], ["void", null, "Void · No points awarded"],
    ["pending", null, "Awaiting result"],
  ] as const)("renders %s with %s points independently of the next pick", async (status, points, label) => {
    history = [pick({ status, points, actualRuns: 6, actualBucket: "6-10" })];
    await mount("a");
    await click(button("More"));
    await click(button("Predictions"));
    expect(card().textContent).toContain(label);
    const list = host.querySelector('[aria-label="Prediction history"]')!;
    expect(list.textContent).toContain("Innings 1 · Over 6");
    expect(list.textContent).toContain("Actual 6 runs");
    expect(list.textContent).toContain("Bucket 6–10");
    await click(radio());
    expect(button("Submit prediction").disabled).toBe(false);
  });

  it("keeps the empty board and unranked card meaningful", async () => {
    await mount("a");
    await click(button("More"));
    await click(button("Leaderboard"));
    expect(host.textContent).toContain("Rankings appear");
    expect(host.textContent).toContain("Unranked");
    expect(host.textContent).not.toMatch(/NaN|undefined/);
  });

  it("uses server ranks and IDs for matching names, even outside the live top 20", async () => {
    board = Array.from({ length: 25 }, (_, i) => entry(i + 1));
    await mount("fan23");
    expect(host.querySelectorAll('[aria-label="Top five"] li')).toHaveLength(5);
    await click(button("More"));
    await click(button("Leaderboard"));
    expect(host.querySelector('[aria-label="Personal rank"]')?.textContent).toContain("#23");
    await click(button("Show more"));
    const rows = host.querySelectorAll("#match-panel li");
    expect(rows).toHaveLength(25);
    expect(rows[22].textContent).toContain("(You)");
    expect(rows[0].textContent).not.toContain("(You)");
  });

  it("removes private history, confirmation and rank on account change and logout", async () => {
    history = [pick({ over: 7 })];
    board = [entry(1, "a")];
    await mount("a");
    await click(button("More"));
    await click(button("Predictions"));
    expect(card().textContent).toContain("Confirmed");
    history = [];
    await act(async () => { store.dispatch(setCredentials(credentials("b"))); });
    await wait();
    expect(card().textContent).not.toContain("Confirmed");
    expect(host.textContent).toContain("Your picks for this match");
    expect(host.querySelector('[aria-label="Personal rank"]')?.textContent).toContain("Unranked");
    await act(async () => { store.dispatch(logout()); });
    expect(host.querySelector('[aria-label="Prediction history"]')).toBeNull();
    expect(host.querySelector('[aria-label="Personal rank"]')).toBeNull();
    expect(sockets).toHaveLength(1);
  });
});

describe("standings on the single match socket", () => {
  it("holds an early update until the ball arrives and refreshes personal data without moving the cursor", async () => {
    await mount("a");
    await emit(update(41));
    expect(store.getState().leaderboard.latest).toBeNull();
    expect(store.getState().match.lastProcessedSeq).toBe(40);
    board = update(41).leaderboard;
    history = [pick({ points: 10, status: "scored" })];
    await emit(ball(41));
    await wait();
    expect(store.getState().leaderboard.latest).toEqual(update(41));
    expect(store.getState().match.lastProcessedSeq).toBe(41);
    expect(reads("/predictions/me")).toHaveLength(2);
    expect(reads("/leaderboard/me")).toHaveLength(2);
    expect(card().textContent).toContain("Exact · +10 pts");
    expect(sockets).toHaveLength(1);
  });

  it.each([
    { matchRunId: "previous" }, { matchId: "other" }, { throughSeq: -1 },
    { leaderboard: [null] }, { leaderboard: Array(21).fill(entry(1)) },
  ])("ignores foreign and malformed frames %#", async (invalid) => {
    await mount();
    await emit({ ...update(40), ...invalid });
    expect(store.getState().leaderboard.latest).toBeNull();
    expect(store.getState().match.lastProcessedSeq).toBe(40);
    expect(sockets).toHaveLength(1);
  });

  it("rejects duplicates and older standings and clears them on a run transition", async () => {
    await mount();
    await emit(ball(41));
    await emit(update(41));
    await emit({ ...update(41), leaderboard: [] });
    await emit({ ...update(40), leaderboard: [] });
    expect(store.getState().leaderboard.latest).toEqual(update(41));
    expect(store.getState().match.lastProcessedSeq).toBe(41);
    await emit(ball(42, { matchRunId: "run2", innings: 1, over: 1 }));
    await emit(update(42));
    expect(store.getState().leaderboard.latest).toBeNull();
    expect(host.textContent).not.toContain("Sam Lee");
    expect(sockets).toHaveLength(1);
  });

  it("retains the complete REST board and prevents an old in-flight response from winning", async () => {
    let finish!: (response: Response) => void;
    leaderboard = () => new Promise((resolve) => { finish = resolve; });
    await mount();
    board = Array.from({ length: 24 }, (_, i) => entry(i + 1));
    leaderboard = async () => Response.json({ ...scope, leaderboard: board });
    await emit({ ...update(40), leaderboard: board.slice(0, 20) });
    await wait();
    await act(async () => { finish(Response.json({ ...scope, leaderboard: [] })); });
    await click(button("More"));
    await click(button("Leaderboard"));
    await click(button("Show more"));
    expect(host.querySelectorAll("#match-panel li")).toHaveLength(24);
    expect(store.getState().match.lastProcessedSeq).toBe(40);
    expect(sockets).toHaveLength(1);
  });

  it("shows live leaders alongside the rest of the table while the full request is delayed", async () => {
    board = Array.from({ length: 25 }, (_, i) => entry(i + 1));
    await mount();
    await click(button("More"));
    await click(button("Leaderboard"));
    await click(button("Show more"));
    let finish!: (response: Response) => void;
    leaderboard = () => new Promise((resolve) => { finish = resolve; });
    board[0] = { ...entry(1), name: "New leader", totalPoints: 20 };
    await emit({ ...update(40), leaderboard: board.slice(0, 20) });
    await wait();
    expect(host.querySelector("#match-panel li")?.textContent).toContain("New leader");
    expect(host.querySelectorAll("#match-panel li")).toHaveLength(25);
    await act(async () => { finish(Response.json({ ...scope, leaderboard: board })); });
  });

  it("retries a failed full leaderboard request", async () => {
    leaderboard = async () => Response.json({}, { status: 503 });
    await mount();
    await click(button("More"));
    await click(button("Leaderboard"));
    expect(host.textContent).toContain("Couldn’t refresh standings");
    leaderboard = async () => Response.json({ ...scope, leaderboard: [entry(1)] });
    await click(button("Retry"));
    await wait();
    expect(host.querySelector("#match-panel li")?.textContent).toContain("Sam Lee");
  });

  it("disables offline picks, retains stale standings and refreshes all four reads on recovery", async () => {
    board = [entry(1, "a")];
    await mount("a");
    await click(radio());
    await act(async () => { window.dispatchEvent(new Event("offline")); });
    expect(card().textContent).toContain("paused");
    expect(button("Submit prediction").disabled).toBe(true);
    await click(button("Submit prediction"));
    expect(host.querySelector('[aria-label="Top five"]')?.textContent).toContain("Sam Lee");
    expect(host.textContent).toContain("out of date");
    await act(async () => { window.dispatchEvent(new Event("online")); });
    await wait();
    await wait();
    for (const path of ["/predictions/current", "/leaderboard", "/leaderboard/me", "/predictions/me"]) {
      expect(reads(path)).toHaveLength(2);
    }
    expect(reads("/predictions")).toHaveLength(0);
    expect(sockets).toHaveLength(2);
    expect(sockets[0].onmessage).toBeNull();
  });
});
