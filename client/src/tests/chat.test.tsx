// @vitest-environment jsdom
import { act } from "react";
import { createRoot, type Root } from "react-dom/client";
import { Provider } from "react-redux";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import App from "../App";
import { createAppStore } from "../app/store";
import { setCredentials } from "../features/auth/authSlice";
import { CHAT_LIMIT, historyLoaded, messageReceived } from "../features/chat/chatSlice";
import { selectMessages } from "../features/chat/chatSelectors";
import { connectToMatch } from "../middleware/websocketMiddleware";
import { baseApi } from "../services/baseApi";
import type { ChatMessage } from "../services/chatApi";
import { ball, snapshot } from "./fixtures";

function row(n: number, fields: Partial<ChatMessage> = {}): ChatMessage {
  return { id: "m" + n.toString().padStart(3, "0"), matchId: "demo", text: "Message " + n,
    createdAt: new Date(Date.UTC(2026, 10, 1, 12, 0, n)).toISOString(),
    user: { id: "other", name: "Meera Nair" }, ...fields };
}
function frame({ matchId, ...message }: ChatMessage) {
  return { type: "chat_message", matchId, message };
}
function page(messages: ChatMessage[], more = false) {
  return Response.json({ messages, hasMore: more, nextCursor: more ? messages[0].id : null });
}
function pendingResponse() {
  let resolve!: (value: Response) => void;
  const response = new Promise<Response>((done) => { resolve = done; });
  return { response, resolve };
}

class Socket {
  onopen?: () => void;
  onmessage?: (event: MessageEvent) => void;
  constructor() { sockets.push(this); queueMicrotask(() => this.onopen?.()); }
  close() {}
  emit(value: unknown) { this.onmessage?.(new MessageEvent("message", { data: JSON.stringify(value) })); }
}
let store: ReturnType<typeof createAppStore>;
let host: HTMLDivElement;
let root: Root;
let sockets: Socket[];
let posts: Request[];
let gets: Request[];
let history: (request: Request) => Promise<Response>;
let post: (request: Request) => Promise<Response>;
const user = { id: "mine", name: "Asha", email: "asha@example.test", role: "fan" as const };
const button = (text: string) => Array.from(host.querySelectorAll("button")).find((b) => b.textContent?.includes(text))!;
const input = () => host.querySelector<HTMLTextAreaElement>("textarea")!;
const send = () => host.querySelector<HTMLButtonElement>('[aria-label="Send message"]')!;
const rows = () => Array.from(host.querySelectorAll<HTMLElement>("[data-message-id]"));
const ids = () => rows().map((li) => li.dataset.messageId);
const emit = async (event: unknown) => { await act(async () => sockets.at(-1)!.emit(event)); };
const click = async (node: HTMLElement) => { await act(async () => node.click()); };
async function finishSend() {
  await act(async () => {
    await Promise.all(store.dispatch(baseApi.util.getRunningMutationsThunk()));
    // RTK batches the final mutation notification until the next frame.
    if (vi.isFakeTimers()) await vi.advanceTimersByTimeAsync(32);
    else await new Promise((resolve) => requestAnimationFrame(resolve));
  });
}
const enter = (init: KeyboardEventInit = {}) => {
  const key = new KeyboardEvent("keydown", { key: "Enter", bubbles: true, cancelable: true, ...init });
  input().dispatchEvent(key);
  return key.defaultPrevented;
};
async function type(value: string) {
  await act(async () => {
    Object.getOwnPropertyDescriptor(HTMLTextAreaElement.prototype, "value")!.set!.call(input(), value);
    input().dispatchEvent(new Event("input", { bubbles: true }));
  });
}
async function mount(auth = true, open = true) {
  if (auth) store.dispatch(setCredentials({ user, token: "test-session" }));
  await act(async () => root.render(<Provider store={store}><App /></Provider>));
  if (open) await click(button("Fan Chat"));
}
beforeEach(() => {
  vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true);
  vi.stubGlobal("WebSocket", Socket);
  localStorage.clear();
  store = createAppStore();
  sockets = [];
  gets = [];
  posts = [];
  host = document.createElement("div");
  document.body.append(host);
  root = createRoot(host);
  history = async () => page([]);
  post = async (req) => Response.json({
    message: row(10, { text: (await req.json()).text, user: { id: user.id, name: user.name } }),
  }, { status: 201 });
  vi.stubGlobal("fetch", async (req: Request) => {
    const path = new URL(req.url).pathname;
    if (path.endsWith("/chat")) {
      if (req.method === "POST") { posts.push(req.clone()); return post(req); }
      gets.push(req.clone());
      return history(req);
    }
    const scope = { matchId: path.split("/")[3], matchRunId: "run1" };
    if (path.endsWith("/predictions/current")) return Response.json({ ...scope, isOpen: false });
    if (path.endsWith("/predictions/me")) return Response.json({ ...scope, predictions: [] });
    if (path.endsWith("/leaderboard")) return Response.json({ ...scope, leaderboard: [] });
    if (path.endsWith("/leaderboard/me")) return Response.json({ ...scope, userId: user.id, rank: null });
    if (path.endsWith("/scorecard")) return Response.json({ ...scope, innings: [] });
    return Response.json(snapshot(40, scope.matchId));
  });
});
afterEach(async () => {
  await act(async () => root.unmount());
  host.remove();
  store.dispatch(baseApi.util.resetApiState());
  vi.useRealTimers();
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
});

describe("fan chat", () => {
  it("opens the latest 30 publicly and gates writing through the existing modal on one socket", async () => {
    history = async () => page([row(1)]);
    await mount(false);
    expect(gets).toHaveLength(1);
    expect(gets[0].url).toMatch(/demo\/chat\?limit=30$/);
    expect(gets[0].headers.has("authorization")).toBe(false);
    expect(ids()).toEqual(["m001"]);
    expect(input()).toBeNull();
    await click(button("Sign in to chat"));
    expect(host.querySelector('[role=dialog]')?.textContent).toContain("join the fan chat");
    expect(host.querySelector(".hero-score")).toBeTruthy();
    expect(sockets).toHaveLength(1);
    expect(posts).toHaveLength(0);
  });

  it("renders markup as text, keeps distinct IDs, and formats local times", async () => {
    const text = '<img src="x" onerror="throw 42"> क्या शॉट 🏏';
    history = async () => page([row(2, { text, user: { id: user.id, name: user.name } }), row(1, { text })]);
    await mount();
    expect(ids()).toEqual(["m001", "m002"]);
    expect(rows()[0].querySelector("img")).toBeNull();
    expect(rows()[0].textContent).toContain(text);
    expect(rows()[1].textContent).toContain("You");
    expect(rows()[0].querySelector("time")?.dateTime).toBe(row(1).createdAt);
  });

  it("posts only trimmed text with the bearer token on Enter and merges an HTTP-first echo", async () => {
    await mount();
    await type("  Great innings  ");
    await act(async () => { expect(enter()).toBe(true); });
    await finishSend();
    expect(posts).toHaveLength(1);
    expect(posts[0].headers.get("authorization")).toBe("Bearer test-session");
    expect(await posts[0].json()).toEqual({ text: "Great innings" });
    expect(input().value).toBe("");
    expect(ids()).toEqual(["m010"]);
    await emit(frame(row(10, { text: "Great innings", user: { id: user.id, name: user.name } })));
    expect(ids()).toEqual(["m010"]);
    expect(gets).toHaveLength(1);
    expect(sockets).toHaveLength(1);
  });

  it("blocks empty, whitespace and excessive Unicode input and accepts 500 code points", async () => {
    await mount();
    for (const text of ["", "   ", "🏏".repeat(501), "ok\u0001"]) {
      await type(text);
      expect(send().disabled).toBe(true);
      await act(async () => { enter(); });
    }
    expect(posts).toHaveLength(0);
    await type("🏏".repeat(500));
    expect(host.textContent).toContain("500/500");
    await click(send());
    expect(posts).toHaveLength(1);
  });

  it("respects composition and Shift+Enter, then sends line breaks as spaces", async () => {
    await mount();
    await type("नमस्ते");
    await act(async () => {
      expect(enter({ isComposing: true })).toBe(false);
      expect(enter({ shiftKey: true })).toBe(false);
    });
    expect(posts).toHaveLength(0);
    await type("नमस्ते\nteam");
    await click(send());
    expect(await posts[0].json()).toEqual({ text: "नमस्ते team" });
  });

  it("keeps unchecked messages private, prevents duplicate sends, and retains edits through a socket-first echo", async () => {
    const pending = pendingResponse();
    post = () => pending.response;
    await mount();
    await type("Hello");
    await act(async () => { enter(); enter(); });
    expect(send().disabled).toBe(true);
    expect(host.textContent).toContain("Checking your message");
    expect(posts).toHaveLength(1);
    expect(rows()).toHaveLength(0);
    await type("Next message");
    const message = row(5, { text: "Hello", user: { id: user.id, name: user.name } });
    await emit(frame(message));
    expect(ids()).toEqual(["m005"]);
    await act(async () => pending.resolve(Response.json({ message }, { status: 201 })));
    expect(ids()).toEqual(["m005"]);
    expect(input().value).toBe("Next message");
    expect(store.getState().chat.pending).toBeNull();
  });

  it.each([
    [400, "Check your message"], [404, "Match unavailable."],
    [422, "Your message doesn't meet our community guidelines."],
    [503, "Chat is temporarily unavailable. Please try again."],
  ] as const)("shows safe feedback and retains drafts on %s", async (status, label) => {
    post = async () => Response.json({ message: "provider-secret" }, { status });
    await mount();
    await type("A draft");
    await click(send());
    await finishSend();
    expect(input().value).toBe("A draft");
    expect(host.textContent).toContain(label);
    expect(host.textContent).not.toContain("provider-secret");
    expect(rows()).toHaveLength(0);
    expect(posts).toHaveLength(1);
  });

  it("prompts on an expired session and restores the unsent draft only to its author", async () => {
    post = async () => Response.json({}, { status: 401 });
    await mount();
    await type("Try again later");
    await click(send());
    await finishSend();
    expect(host.querySelector("[role=dialog]")?.textContent).toContain("session expired");
    expect(input()).toBeNull();
    await act(async () => { store.dispatch(setCredentials({ user, token: "renewed" })); });
    expect(input().value).toBe("Try again later");
    await act(async () => { store.dispatch(setCredentials({ user: { ...user, id: "new" }, token: "different" })); });
    expect(input().value).toBe("");
    expect(sockets).toHaveLength(1);
  });

  it("uses the Retry-After header and expires the cooldown without resending", async () => {
    post = async () => Response.json({}, { status: 429, headers: { "Retry-After": "3" } });
    await mount();
    vi.useFakeTimers({ toFake: ["Date", "setInterval", "clearInterval", "requestAnimationFrame", "cancelAnimationFrame"] });
    await type("Try once");
    await click(send());
    await finishSend();
    expect(host.textContent).toContain("Try again in 3s");
    expect(input().value).toBe("Try once");
    await act(async () => { await vi.advanceTimersByTimeAsync(2000); enter(); });
    expect(send().disabled).toBe(true);
    expect(host.textContent).toContain("Try again in 1s");
    await act(async () => { await vi.advanceTimersByTimeAsync(1000); });
    expect(send().disabled).toBe(false);
    expect(posts).toHaveLength(1);
  });

  it("retains a live message during the first read and never overwrites it with a stale copy", async () => {
    const pending = pendingResponse();
    history = () => pending.response;
    await mount();
    expect(host.querySelector('[aria-label="Loading chat"]')).toBeTruthy();
    await emit(frame(row(3)));
    await act(async () => pending.resolve(page([row(1), row(3, { text: "stale" })])));
    expect(ids()).toEqual(["m001", "m003"]);
    expect(host.textContent).not.toContain("stale");
  });

  it("paginates with the server cursor and merges a concurrent live message", async () => {
    history = async () => page([row(3), row(4)], true);
    await mount();
    const pending = pendingResponse();
    history = () => pending.response;
    await click(button("Load older"));
    expect(new URL(gets[1].url).searchParams.get("before")).toBe("m003");
    await emit(frame(row(5)));
    await act(async () => pending.resolve(page([row(1), row(2)])));
    expect(ids()).toEqual(["m001", "m002", "m003", "m004", "m005"]);
    expect(button("Load older")).toBeUndefined();
  });

  it("retries a history failure without a new socket", async () => {
    history = async () => Response.json({}, { status: 503 });
    await mount();
    expect(host.textContent).toContain("Couldn’t refresh chat");
    history = async () => page([row(1)]);
    await click(button("Retry"));
    expect(ids()).toEqual(["m001"]);
    expect(sockets).toHaveLength(1);
  });

  it("disables sending offline and recovers across pages including ties at the last known timestamp", async () => {
    history = async () => page([row(1), row(2)]);
    await mount();
    await type("still here");
    await act(async () => { window.dispatchEvent(new Event("offline")); });
    expect(send().disabled).toBe(true);
    await act(async () => { enter(); });
    expect(posts).toHaveLength(0);
    history = async (req) => {
      const cursor = new URL(req.url).searchParams.get("before");
      if (!cursor) return page([row(4), row(5)], true);
      if (cursor === "m004") return page([row(2), row(3, { createdAt: row(2).createdAt })], true);
      return page([row(1)]);
    };
    await act(async () => { window.dispatchEvent(new Event("online")); });
    expect(sockets).toHaveLength(2);
    expect(gets).toHaveLength(4);
    expect(ids()).toEqual(["m001", "m002", "m003", "m004", "m005"]);
    expect(input().value).toBe("still here");
    expect(posts).toHaveLength(0);
    expect(store.getState().match.lastProcessedSeq).toBe(40);
  });

  it("ignores malformed and foreign frames and isolates chat from the ball cursor and standings", async () => {
    await mount();
    await emit({ type: "leaderboard_update", matchId: "demo", matchRunId: "run1", throughSeq: 40, leaderboard: [] });
    const board = store.getState().leaderboard.latest;
    expect(board?.throughSeq).toBe(40);
    for (const event of [
      frame(row(1, { matchId: "another" })), frame(row(2, { createdAt: "today" })),
      frame(row(3, { text: " " })), frame(row(4, { text: "x".repeat(501) })),
      frame(row(5, { user })), { ...frame(row(6)), seq: 41 },
      { type: "chat_message", matchId: "demo", message: { id: "bad" } },
    ]) await emit(event);
    expect(ids()).toEqual([]);
    await emit(frame(row(7)));
    expect(store.getState().leaderboard.latest).toBe(board);
    expect(store.getState().match.lastProcessedSeq).toBe(40);
    await emit(ball(41, { matchRunId: "run2" }));
    expect(store.getState().match.lastProcessedSeq).toBe(41);
    expect(ids()).toEqual(["m007"]);
    expect(sockets).toHaveLength(1);
  });

  it("discards a previous match's late history request and socket", async () => {
    const pending = pendingResponse();
    history = () => pending.response;
    await mount();
    await emit(frame(row(1)));
    history = async () => page([row(4, { matchId: "next" })]);
    await act(async () => { store.dispatch(connectToMatch("next")); });
    await act(async () => { sockets[0].emit(frame(row(3))); pending.resolve(page([row(2)])); });
    expect(ids()).toEqual(["m004"]);
    expect(store.getState().chat.matchId).toBe("next");
  });

  it("counts unseen IDs once on the tab and clears the badge when viewed", async () => {
    await mount(false, false);
    await emit(frame(row(1)));
    await emit(frame(row(1)));
    await emit(frame(row(2)));
    expect(button("Fan Chat").textContent).toContain("2");
    await click(button("Fan Chat"));
    expect(store.getState().chat.unread).toBe(0);
  });

  it("leaves a reader in place and offers a jump to unread messages", async () => {
    history = async () => page([row(1)]);
    await mount();
    const list = host.querySelector<HTMLElement>('[aria-label="Chat messages"]')!;
    Object.defineProperties(list, { scrollHeight: { value: 1000 }, clientHeight: { value: 250 } });
    list.scrollTop = 100;
    await act(async () => { list.dispatchEvent(new Event("scroll")); });
    await emit(frame(row(2)));
    expect(list.scrollTop).toBe(100);
    expect(store.getState().chat.unread).toBe(1);
    await click(button("New messages"));
    expect(list.scrollTop).toBe(1000);
    expect(store.getState().chat.unread).toBe(0);
  });

  it("limits retained messages and ignores duplicate socket deliveries", async () => {
    await mount(true, false);
    await act(async () => {
      store.dispatch(historyLoaded({ messages: Array.from({ length: CHAT_LIMIT }, (_, n) => row(n)), nextCursor: null, hasMore: false }));
      store.dispatch(messageReceived({ message: row(CHAT_LIMIT), mine: false }));
    });
    const messages = selectMessages(store.getState());
    expect(messages).toHaveLength(CHAT_LIMIT);
    expect(messages[0].id).toBe(row(1).id);
    expect(messages.at(-1)?.id).toBe(row(CHAT_LIMIT).id);
  });
});
