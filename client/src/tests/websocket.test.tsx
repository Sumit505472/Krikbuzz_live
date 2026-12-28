// @vitest-environment jsdom
import { StrictMode, act } from "react";
import { createRoot } from "react-dom/client";
import { Provider } from "react-redux";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import App from "../App";
import { createAppStore } from "../app/store";
import { loadScore } from "../features/match/matchCache";
import {
  connectToMatch, disconnectFromMatch, reconnectDelay, reconnectToMatch,
} from "../middleware/websocketMiddleware";
import { baseApi } from "../services/baseApi";
import { matchApi } from "../services/matchApi";
import { ball, snapshot } from "./fixtures";

class MockSocket {
  static all: MockSocket[] = [];
  url: URL;
  onopen: (() => void) | null = null;
  onerror: (() => void) | null = null;
  onclose: ((event: { code: number }) => void) | null = null;
  onmessage: ((event: { data: string }) => void) | null = null;
  closed = false;

  constructor(url: string) {
    this.url = new URL(url);
    MockSocket.all.push(this);
  }
  close() { this.closed = true; }
  drop(code = 1006) {
    this.closed = true;
    this.onclose?.({ code });
  }
  send(value: unknown) { this.onmessage?.({ data: JSON.stringify(value) }); }
  get since() { return Number(this.url.searchParams.get("since")); }
}

let store: ReturnType<typeof createAppStore>;
let online = true;
const fetchMock = vi.fn<typeof fetch>();
const latest = () => MockSocket.all.at(-1)!;
const state = () => store.getState();
const waitForSockets = (count: number) =>
  vi.waitFor(() => expect(MockSocket.all).toHaveLength(count), { interval: 5 });

async function connect() {
  store.dispatch(connectToMatch("demo"));
  await waitForSockets(1);
  latest().onopen?.();
  return latest();
}

beforeEach(() => {
  vi.useFakeTimers({ toFake: ["Date", "setTimeout", "clearTimeout"] });
  vi.spyOn(navigator, "onLine", "get").mockImplementation(() => online);
  online = true;
  localStorage.clear();
  MockSocket.all = [];
  vi.stubGlobal("WebSocket", MockSocket);
  fetchMock.mockReset().mockImplementation(async () => Response.json(snapshot()));
  vi.stubGlobal("fetch", fetchMock);
  store = createAppStore();
});

afterEach(() => {
  store.dispatch(disconnectFromMatch());
  store.dispatch(baseApi.util.resetApiState());
  vi.useRealTimers();
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
});

describe("snapshot, connection and application cursor", () => {
  it("refreshes subscribed summaries after a worker update and reconnect without a new ball", async () => {
    const socket = await connect();
    let summaries = 0;
    fetchMock.mockImplementation(async (input) => {
      if ((input as Request).url.endsWith("/summaries")) {
        summaries++;
        return Response.json({ matchId: "demo", summaries: [{ id: "s", headline: `Update ${summaries}` }] });
      }
      return Response.json(snapshot());
    });
    const subscription = store.dispatch(matchApi.endpoints.getSummaries.initiate({ matchId: "demo" }));
    await subscription.unwrap();
    const headline = () => matchApi.endpoints.getSummaries.select({ matchId: "demo" })(state()).data?.summaries[0].headline;
    try {
      socket.send({ type: "summary_update", matchId: "demo", summaryId: "s",
        summaryType: "INNINGS_1", source: "AI", status: "COMPLETED" });
      await vi.waitFor(() => expect(headline()).toBe("Update 2"));
      online = false;
      window.dispatchEvent(new Event("offline"));
      online = true;
      window.dispatchEvent(new Event("online"));
      await waitForSockets(2);
      latest().onopen?.();
      await vi.waitFor(() => expect(headline()).toBe("Update 3"));
      expect(state().match.lastProcessedSeq).toBe(40);
    } finally {
      subscription.unsubscribe();
    }
  });

  it("fetches a public snapshot first and connects once from its currentSeq", async () => {
    const socket = await connect();
    store.dispatch(connectToMatch("demo"));
    expect(fetchMock).toHaveBeenCalledTimes(1);
    const request = fetchMock.mock.calls[0][0] as Request;
    expect(request.url).toBe("http://localhost:5000/api/matches/demo");
    expect(request.headers.has("Authorization")).toBe(false);
    expect(socket.url.href).toBe("ws://localhost:5000/ws?matchId=demo&since=40");
    expect(MockSocket.all).toHaveLength(1);
    expect(state().connection.status).toBe("LIVE");
    expect(state().match.score?.totalRuns).toBe(41);
  });

  it("ignores malformed, non-ball, foreign and duplicate frames", async () => {
    const socket = await connect();
    socket.onmessage?.({ data: "{" });
    socket.send({ type: "chat", seq: 41 });
    socket.send({ ...ball(41), score: {} });
    socket.send(ball(41, { matchId: "other" }));
    expect(state().match.lastProcessedSeq).toBe(40);
    socket.send(ball(41));
    socket.send(ball(41));
    expect(state().match.recentDeliveries).toHaveLength(2);
    expect(state().connection.lastDeliveryAt).toEqual(expect.any(Number));
    expect(loadScore("demo")).toMatchObject({ lastProcessedSeq: 41, score: ball(41).score });
  });

  it("recovers a gap using a single replacement socket and ignores stale events", async () => {
    const first = await connect();
    const late = first.onmessage;
    fetchMock.mockResolvedValueOnce(Response.json(snapshot(43)));
    first.send(ball(43));
    first.send(ball(44));
    await waitForSockets(2);
    expect(first.closed).toBe(true);
    expect(latest().since).toBe(40);
    late?.({ data: JSON.stringify(ball(41)) });
    expect(state().match.lastProcessedSeq).toBe(40);
    latest().onopen?.();
    latest().send(ball(41));
    latest().send(ball(42));
    expect(state().match.lastProcessedSeq).toBe(40);
    expect(state().connection.status).toBe("SYNCING");
    latest().send(ball(43));
    expect(state().connection.status).toBe("LIVE");
    expect(state().match.recentDeliveries.map((item) => item.seq)).toEqual([40, 41, 42, 43]);
  });

  it("uses a bounded snapshot after a repeated gap without an unbounded balls query", async () => {
    const first = await connect();
    fetchMock.mockResolvedValueOnce(Response.json(snapshot(43)));
    first.send(ball(43));
    await waitForSockets(2);
    fetchMock.mockResolvedValueOnce(Response.json(snapshot(43)));
    latest().onopen?.();
    latest().send(ball(43));
    await waitForSockets(3);
    expect(fetchMock.mock.calls.every(([request]) => (request as Request).url.endsWith("/matches/demo"))).toBe(true);
    expect(latest().since).toBe(43);
    expect(state().match.lastProcessedSeq).toBe(43);
  });

  it("batches commits racing the upgrade and marks only the subsequent live ball for animation", async () => {
    const socket = await connect();
    socket.send({ type: "replay", throughSeq: 42 });
    socket.send(ball(41, { isWicket: true }));
    expect(state().match.lastProcessedSeq).toBe(40);
    socket.send(ball(42));
    expect(state().match.recentDeliveries.map(b => b.seq)).toEqual([40, 41, 42]);
    expect(state().match.liveSeq).toBeUndefined();
    socket.send(ball(43));
    expect(state().match.liveSeq).toBe(43);
    expect(MockSocket.all).toHaveLength(1);
  });

  it("rejects late player refreshes after newer frames and coalesces a burst", async () => {
    const socket = await connect();
    let complete!: (response: Response) => void;
    fetchMock.mockImplementationOnce(() => new Promise((resolve) => { complete = resolve; }));
    socket.send(ball(41));
    socket.send(ball(42));
    await vi.advanceTimersByTimeAsync(150);
    expect(fetchMock).toHaveBeenCalledTimes(2);
    socket.send(ball(43));
    complete(Response.json(snapshot(42)));
    await vi.advanceTimersByTimeAsync(50);
    expect(state().match.lastProcessedSeq).toBe(43);
    expect(state().match.score).toEqual(ball(43).score);
  });

  it("ignores outstanding snapshots and listeners when switching matches", async () => {
    let finish!: (response: Response) => void;
    fetchMock.mockImplementationOnce(() => new Promise((resolve) => { finish = resolve; }));
    store.dispatch(connectToMatch("demo"));
    await vi.waitFor(() => expect(fetchMock).toHaveBeenCalledOnce());
    fetchMock.mockResolvedValueOnce(Response.json(snapshot(12, "next")));
    store.dispatch(connectToMatch("next"));
    finish(Response.json(snapshot(99)));
    await waitForSockets(1);
    expect(state().match.match?.id).toBe("next");
    expect(latest().since).toBe(12);
    const old = latest();
    store.dispatch(connectToMatch("demo"));
    await waitForSockets(2);
    expect(old.closed).toBe(true);
    expect(old.onmessage).toBeNull();
    expect(state().match.match?.id).toBe("demo");
  });

  it("survives the real React StrictMode effect cycle with one active connection", async () => {
    vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true);
    const node = document.createElement("div");
    const root = createRoot(node);
    try {
      await act(async () => {
        root.render(<StrictMode><Provider store={store}><App /></Provider></StrictMode>);
      });
      await act(async () => { await waitForSockets(1); });
      expect(fetchMock).toHaveBeenCalledTimes(1);
      await act(async () => {
        latest().onopen?.();
        latest().send(ball(41));
      });
      expect(node.textContent).toContain("45/2");
      expect(node.textContent).toContain("LIVE");
      expect(MockSocket.all.filter((ws) => !ws.closed)).toHaveLength(1);
    } finally {
      await act(async () => root.unmount());
    }
    expect(latest().closed).toBe(true);
    expect(state().connection.status).toBe("DISCONNECTED");
  });
});

describe("connection recovery", () => {
  beforeEach(() => {
    vi.spyOn(Math, "random").mockReturnValue(0.5);
  });
  it("caps exponential backoff and jitters retries", () => {
    expect([1, 2, 3, 4, 5, 6, 20].map(reconnectDelay)).toEqual([1000, 2000, 4000, 8000, 16000, 30000, 30000]);
    vi.mocked(Math.random).mockReturnValue(0);
    expect(reconnectDelay(1)).toBe(800);
  });

  it.each([1006, 1013])("backs off on close %i and resumes from the applied cursor", async (code) => {
    const socket = await connect();
    socket.send(ball(41));
    socket.drop(code);
    expect(state().connection).toMatchObject({ status: "RECONNECTING", attempts: 1 });
    expect(state().match.score).toEqual(ball(41).score);
    await vi.advanceTimersByTimeAsync(999);
    expect(MockSocket.all).toHaveLength(1);
    await vi.advanceTimersByTimeAsync(1);
    await waitForSockets(2);
    expect(latest().since).toBe(41);
    latest().drop(code);
    await vi.advanceTimersByTimeAsync(1999);
    expect(MockSocket.all).toHaveLength(2);
    await vi.advanceTimersByTimeAsync(1);
    await waitForSockets(3);
  });

  it("uses a snapshot boundary to track reconnect progress without skipping missing balls", async () => {
    await connect();
    fetchMock.mockResolvedValueOnce(Response.json(snapshot(42)));
    store.dispatch(reconnectToMatch());
    await waitForSockets(2);
    latest().onopen?.();
    await vi.advanceTimersByTimeAsync(10);
    await vi.waitFor(() => expect(fetchMock).toHaveBeenCalledTimes(2));
    await vi.advanceTimersByTimeAsync(10);
    expect(state().match.lastProcessedSeq).toBe(40);
    latest().send(ball(41));
    expect(state().connection.status).toBe("SYNCING");
    latest().send(ball(42));
    expect(state().connection.status).toBe("LIVE");
    expect(state().match.striker).toEqual(snapshot(42).currentInnings!.striker);
    expect(state().match.liveSeq).toBeUndefined();
    await vi.advanceTimersByTimeAsync(200);
    expect(fetchMock).toHaveBeenCalledTimes(2);
  });

  it("rechecks the head if in-place recovery exceeds the batch limit", async () => {
    const first = await connect();
    fetchMock.mockResolvedValueOnce(Response.json(snapshot(25310)));
    first.send({ type: "replay", throughSeq: 25310 });
    await waitForSockets(2);
    expect(first.closed).toBe(true);
    expect(latest().since).toBe(25310);
    expect(state().match.recentDeliveries.map(b => b.seq)).toEqual([25310]);
  });

  it.each([[36542, "run1"], [41, "run2"]] as const)("jumps to the head for a long gap or run change at %i", async (seq, run) => {
    const first = await connect();
    const head = snapshot(seq);
    head.currentMatchRunId = run;
    head.last12Deliveries = [ball(seq, { matchRunId: run })];
    fetchMock.mockResolvedValueOnce(Response.json(head));
    store.dispatch(reconnectToMatch());
    await waitForSockets(2);
    expect(first.closed).toBe(true);
    expect(latest().since).toBe(seq);
    expect(state().match.recentDeliveries.map(b => b.seq)).toEqual([seq]);
    expect(state().match.liveSeq).toBeUndefined();
    latest().onopen?.();
    expect(state().connection.status).toBe("LIVE");
  });

  it("displays a saved score offline but opens from the fresh server cursor", async () => {
    const socket = await connect();
    socket.send(ball(41));
    store.dispatch(disconnectFromMatch());
    online = false;
    store.dispatch(connectToMatch("demo"));
    expect(state().match).toMatchObject({ lastProcessedSeq: 41, initialization: "cached" });
    expect(state().connection.status).toBe("OFFLINE");
    online = true;
    fetchMock.mockResolvedValueOnce(Response.json(snapshot(50)));
    window.dispatchEvent(new Event("online"));
    await waitForSockets(2);
    expect(latest().since).toBe(50);
  });

  it("never reconnects after an intentional disconnect", async () => {
    const socket = await connect();
    socket.drop();
    store.dispatch(disconnectFromMatch());
    window.dispatchEvent(new Event("online"));
    await vi.advanceTimersByTimeAsync(60000);
    expect(MockSocket.all).toHaveLength(1);
    expect(state().connection.status).toBe("DISCONNECTED");
  });

  it("waits offline and resumes only once when the network returns", async () => {
    const socket = await connect();
    online = false;
    window.dispatchEvent(new Event("offline"));
    expect(socket.closed).toBe(true);
    expect(state().connection.status).toBe("OFFLINE");
    await vi.advanceTimersByTimeAsync(31000);
    expect(MockSocket.all).toHaveLength(1);
    online = true;
    window.dispatchEvent(new Event("online"));
    window.dispatchEvent(new Event("online"));
    await waitForSockets(2);
    expect(latest().since).toBe(40);
  });

  it("rebases once on 1008 and stops a repeated rejection loop", async () => {
    const socket = await connect();
    fetchMock.mockResolvedValueOnce(Response.json(snapshot(5)));
    socket.drop(1008);
    await waitForSockets(2);
    expect(latest().since).toBe(5);
    expect(state().match.lastProcessedSeq).toBe(5);
    latest().onopen?.();
    latest().drop(1008);
    await vi.advanceTimersByTimeAsync(31000);
    expect(MockSocket.all).toHaveLength(2);
    expect(state().connection.status).toBe("ERROR");
  });

  it("retries an unavailable snapshot without opening an uninitialized socket", async () => {
    fetchMock.mockResolvedValueOnce(Response.json({ message: "private failure" }, { status: 503 }));
    store.dispatch(connectToMatch("demo"));
    await vi.waitFor(() => expect(state().connection.status).toBe("RECONNECTING"));
    expect(state().connection.error).not.toContain("private failure");
    expect(MockSocket.all).toHaveLength(0);
    await vi.advanceTimersByTimeAsync(1000);
    await waitForSockets(1);
    expect(latest().since).toBe(40);
  });
});
