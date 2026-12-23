// @vitest-environment jsdom
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { createAppStore } from "../app/store";
import { logout, setCredentials } from "../features/auth/authSlice";
import { loadScore, saveScore } from "../features/match/matchCache";
import { initializeMatch } from "../features/match/matchSlice";
import { authApi } from "../services/authApi";
import { baseApi } from "../services/baseApi";
import { matchApi } from "../services/matchApi";
import { snapshot } from "./fixtures";

const credentials = {
  user: { id: "fan", name: "Test Fan", email: "test@example.test", role: "fan" as const },
  token: "unit-test-token",
};
const request = vi.fn<typeof fetch>();
let store: ReturnType<typeof createAppStore>;

beforeEach(() => {
  store = createAppStore();
  localStorage.clear();
  vi.stubGlobal("fetch", request.mockReset());
});

afterEach(() => {
  store.dispatch(baseApi.util.resetApiState());
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
});

describe("authentication", () => {
  it("keeps credentials in memory and sends authorization only on protected endpoints", async () => {
    request.mockResolvedValueOnce(Response.json(credentials));
    await store.dispatch(authApi.endpoints.login.initiate({
      email: credentials.user.email, password: "test-only",
    })).unwrap();
    expect(store.getState().auth).toMatchObject({ ...credentials, status: "authenticated" });
    const user = { ...credentials.user, name: "Updated" };
    request.mockResolvedValueOnce(Response.json({ user }));
    await store.dispatch(authApi.endpoints.getMe.initiate()).unwrap();
    expect(store.getState().auth.user).toEqual(user);
    request.mockResolvedValueOnce(Response.json(snapshot()));
    await store.dispatch(matchApi.endpoints.getMatch.initiate("demo")).unwrap();
    const headers = request.mock.calls.map(([input]) => (input as Request).headers.get("authorization"));
    expect(headers).toEqual([null, "Bearer unit-test-token", null]);
    expect(localStorage.length).toBe(0);
    store.dispatch(logout());
    expect(store.getState().auth.token).toBeNull();
    expect(store.getState().api.queries).toEqual({});
    expect(store.getState().api.mutations).toEqual({});
  });

  it("keeps a public scoreboard on an authenticated 401 and clears the expired session", async () => {
    store.dispatch(initializeMatch(snapshot()));
    store.dispatch(setCredentials(credentials));
    request.mockResolvedValueOnce(Response.json({ status: "error", message: "Unauthorized" }, { status: 401 }));
    await store.dispatch(matchApi.endpoints.simulate.initiate("demo"));
    expect(store.getState().auth.status).toBe("anonymous");
    expect(store.getState().auth.authMessage).toContain("session expired");
    expect(store.getState().match.lastProcessedSeq).toBe(40);
  });

  it("ignores a delayed login after logout", async () => {
    let finish!: (response: Response) => void;
    request.mockImplementationOnce(() => new Promise((resolve) => { finish = resolve; }));
    const pending = store.dispatch(authApi.endpoints.login.initiate({
      email: credentials.user.email, password: "test-only",
    }));
    await vi.waitFor(() => expect(request).toHaveBeenCalled());
    store.dispatch(logout());
    finish(Response.json(credentials));
    await pending;
    expect(store.getState().auth.status).toBe("anonymous");
    expect(store.getState().api.mutations).toEqual({});
  });
});

describe("versioned public match cache", () => {
  it("stores score and cursor together and excludes history and credentials", () => {
    store.dispatch(setCredentials(credentials));
    store.dispatch(initializeMatch(snapshot()));
    saveScore(store.getState().match);
    const saved = loadScore("demo");
    expect(saved).toMatchObject({ score: { totalRuns: 41 }, lastProcessedSeq: 40 });
    expect(loadScore("other")).toBeNull();
    expect(localStorage.length).toBe(1);
    const raw = localStorage.getItem(localStorage.key(0)!)!;
    expect(raw).not.toMatch(/token|password|email|recentDeliveries|commentary/);
    expect(JSON.parse(raw)).toEqual(saved);
  });

  it.each(["{", '{"lastProcessedSeq":99}', '{"score":null}', '[]'])(
    "rejects and clears corrupt input %s", (data) => {
      localStorage.setItem("krikbuzz:score:v1:demo", data);
      expect(loadScore("demo")).toBeNull();
      expect(localStorage.length).toBe(0);
    },
  );

  it("continues when the browser blocks storage", () => {
    vi.spyOn(window, "localStorage", "get").mockImplementation(() => { throw new Error("Denied"); });
    store.dispatch(initializeMatch(snapshot()));
    expect(loadScore("demo")).toBeNull();
    expect(() => saveScore(store.getState().match)).not.toThrow();
  });
});
