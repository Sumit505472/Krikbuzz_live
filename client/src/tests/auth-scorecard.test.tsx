// @vitest-environment jsdom
import { act, useState, type ReactElement } from "react";
import { createRoot, type Root } from "react-dom/client";
import { Provider } from "react-redux";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import App from "../App";
import { createAppStore } from "../app/store";
import { AuthModal, type AuthMode } from "../components/auth/AuthModal";
import { UserMenu } from "../components/auth/UserMenu";
import { LoginForm } from "../components/auth/LoginForm";
import { SignupForm } from "../components/auth/SignupForm";
import { Scorecard } from "../components/scorecard/Scorecard";
import { receiveBall } from "../features/match/matchSlice";
import { logout, requestAuthentication } from "../features/auth/authSlice";
import { baseApi } from "../services/baseApi";
import type { Scorecard as ScorecardData } from "../services/contracts";
import { ball, snapshot } from "./fixtures";

const credentials = {
  token: "test-token",
  user: { id: "fan-1", name: "Asha Fan", email: "asha@example.test", role: "fan" as const },
};
const inningsCard: ScorecardData = {
  matchId: "demo", matchRunId: "run1", ballsFacedConvention: "server-defined",
  innings: [
    {
      inningsNumber: 1, battingTeam: snapshot().match.teamA, bowlingTeam: snapshot().match.teamB,
      batting: [
        { playerId: "p1", name: "A Batter", runs: 38, ballsFaced: 24, fours: 4, sixes: 1, strikeRate: 158.3, dismissalStatus: "not_out" },
        { playerId: "p2", name: "B Batter", runs: 12, ballsFaced: 8, fours: 1, sixes: 0, strikeRate: 150, dismissalStatus: "out" },
        { playerId: "p4", name: "C Batter", runs: 0, ballsFaced: 0, fours: 0, sixes: 0, strikeRate: 0, dismissalStatus: "did_not_bat" },
      ],
      bowling: [{ playerId: "p3", name: "A Bowler", legalBalls: 7, overs: "1.1", runsConceded: 9, wickets: 1, economyRate: 7.71 }],
      summary: { totalRuns: 55, wickets: 1, legalBalls: 32, overs: "5.2", runRate: 10.31, target: null, extras: { total: 5, wides: 3, noBalls: 1 } },
    },
    {
      inningsNumber: 2, battingTeam: snapshot().match.teamB, bowlingTeam: snapshot().match.teamA,
      batting: [{ playerId: "p5", name: "Chase Batter", runs: 21, ballsFaced: 15, fours: 2, sixes: 0, strikeRate: 140, dismissalStatus: "not_out" }],
      bowling: [{ playerId: "p1", name: "Chase Bowler", legalBalls: 6, overs: "1.0", runsConceded: 8, wickets: 0, economyRate: 8 }],
      summary: { totalRuns: 21, wickets: 0, legalBalls: 15, overs: "2.3", runRate: 8.4, target: 162, extras: { total: 1, wides: 1, noBalls: 0 } },
    },
  ],
};

let store: ReturnType<typeof createAppStore>;
let fetchMock: ReturnType<typeof vi.fn<typeof fetch>>;
const roots: Array<{ root: Root; host: HTMLDivElement }> = [];

beforeEach(() => {
  store = createAppStore();
  fetchMock = vi.fn<typeof fetch>();
  vi.stubGlobal("fetch", fetchMock);
  vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true);
});

afterEach(async () => {
  for (const { root, host } of roots.splice(0)) {
    await act(async () => root.unmount());
    host.remove();
  }
  store.dispatch(baseApi.util.resetApiState());
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
});

async function mount(element: ReactElement) {
  const host = document.createElement("div");
  document.body.append(host);
  const root = createRoot(host);
  roots.push({ root, host });
  await act(async () => root.render(<Provider store={store}>{element}</Provider>));
  return host;
}

async function click(element: Element | null) {
  expect(element).not.toBeNull();
  await act(async () => (element as HTMLElement).click());
}

async function fill(input: HTMLInputElement | null, value: string) {
  expect(input).not.toBeNull();
  const setter = Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, "value")?.set;
  await act(async () => {
    setter?.call(input, value);
    input?.dispatchEvent(new Event("input", { bubbles: true }));
  });
}

async function submit(form: HTMLFormElement | null) {
  expect(form).not.toBeNull();
  await act(async () => form?.dispatchEvent(new Event("submit", { bubbles: true, cancelable: true })));
}

function formHost(element: ReactElement) {
  return mount(element);
}

describe("authentication UI", () => {
  it("opens the auth dialog and closes it on Escape", async () => {
    function DialogHarness() {
      const [open, setOpen] = useState(false);
      const [mode, setMode] = useState<AuthMode>("login");
      return <><button type="button" onClick={() => setOpen(true)}>Open sign in</button>
        <AuthModal open={open} mode={mode} onClose={() => setOpen(false)} onModeChange={setMode} onSuccess={() => {}} /></>;
    }
    const host = await mount(<DialogHarness />);
    const trigger = host.querySelector("button");
    await act(async () => (trigger as HTMLButtonElement).focus());
    await click(trigger);
    expect(host.querySelector('[role="dialog"]')?.getAttribute("aria-modal")).toBe("true");
    expect(document.activeElement).toBe(host.querySelector('input[name="email"]'));
    await act(async () => document.dispatchEvent(new KeyboardEvent("keydown", { key: "Escape", bubbles: true })));
    expect(host.querySelector('[role="dialog"]')).toBeNull();
  });

  it("opens sign-in with an appropriate expired-session message", async () => {
    const { Header } = await import("../components/layout/Header");
    const host = await mount(<Header compact={false} />);
    await act(async () => store.dispatch(requestAuthentication("Your session expired. Sign in again to continue.")));
    expect(host.querySelector('[role="dialog"]')?.textContent).toContain("Your session expired");
  });

  it("switches between sign-in and signup forms", async () => {
    function AuthHarness() {
      const [mode, setMode] = useState<AuthMode>("login");
      return <AuthModal open mode={mode} onClose={() => {}} onModeChange={setMode} onSuccess={() => {}} />;
    }
    const host = await mount(<AuthHarness />);
    expect(host.querySelector('input[name="email"]')).not.toBeNull();
    await click(host.querySelector('button[aria-pressed="false"]'));
    expect(host.textContent).toContain("Confirm password");
  });

  it("validates malformed email and prevents a login request", async () => {
    const host = await formHost(<LoginForm onSuccess={() => {}} onSwitch={() => {}} />);
    await fill(host.querySelector('input[name="email"]'), "bad-email");
    await fill(host.querySelector('input[name="password"]'), "password1");
    await submit(host.querySelector("form"));
    expect(host.textContent).toContain("Enter a valid email address.");
    expect(fetchMock).not.toHaveBeenCalled();
  });

  it("shows a useful error for invalid credentials", async () => {
    fetchMock.mockResolvedValueOnce(Response.json({ message: "Invalid email or password" }, { status: 401 }));
    const host = await formHost(<LoginForm onSuccess={() => {}} onSwitch={() => {}} />);
    await fill(host.querySelector('input[name="email"]'), credentials.user.email);
    await fill(host.querySelector('input[name="password"]'), "password1");
    await submit(host.querySelector("form"));
    await vi.waitFor(() => expect(host.textContent).toContain("Email or password is incorrect."));
  });

  it("validates password confirmation and prevents signup", async () => {
    const host = await formHost(<SignupForm onSuccess={() => {}} onSwitch={() => {}} />);
    await fill(host.querySelector('input[name="name"]'), "Asha Fan");
    await fill(host.querySelector('input[name="email"]'), "asha@example.test");
    await fill(host.querySelector('input[name="password"]'), "password1");
    await fill(host.querySelector('input[name="confirmPassword"]'), "different1");
    await submit(host.querySelector("form"));
    expect(host.textContent).toContain("Passwords do not match.");
    expect(fetchMock).not.toHaveBeenCalled();
  });

  it("shows a duplicate-email message from the signup endpoint", async () => {
    fetchMock.mockResolvedValueOnce(Response.json({ message: "Email is already registered" }, { status: 409 }));
    const host = await formHost(<SignupForm onSuccess={() => {}} onSwitch={() => {}} />);
    await fill(host.querySelector('input[name="name"]'), "Asha Fan");
    await fill(host.querySelector('input[name="email"]'), "asha@example.test");
    await fill(host.querySelector('input[name="password"]'), "password1");
    await fill(host.querySelector('input[name="confirmPassword"]'), "password1");
    await submit(host.querySelector("form"));
    await vi.waitFor(() => expect(host.textContent).toContain("already exists"));
    expect(store.getState().auth.status).toBe("anonymous");
  });

  it("authenticates after signup and sends no confirmation or role fields", async () => {
    fetchMock.mockResolvedValueOnce(Response.json(credentials));
    const host = await formHost(<SignupForm onSuccess={() => {}} onSwitch={() => {}} />);
    await fill(host.querySelector('input[name="name"]'), " Asha Fan ");
    await fill(host.querySelector('input[name="email"]'), "ASHA@example.test");
    await fill(host.querySelector('input[name="password"]'), "password1");
    await fill(host.querySelector('input[name="confirmPassword"]'), "password1");
    await submit(host.querySelector("form"));
    await vi.waitFor(() => expect(store.getState().auth.status).toBe("authenticated"));
    const request = fetchMock.mock.calls[0][0] as Request;
    const body = await request.clone().json() as Record<string, unknown>;
    expect(body).toEqual({ name: "Asha Fan", email: "asha@example.test", password: "password1" });
  });

  it("authenticates after login and signs out from the user menu", async () => {
    fetchMock.mockResolvedValueOnce(Response.json(credentials));
    const host = await formHost(<LoginForm onSuccess={() => {}} onSwitch={() => {}} />);
    await fill(host.querySelector('input[name="email"]'), credentials.user.email);
    await fill(host.querySelector('input[name="password"]'), "password1");
    await submit(host.querySelector("form"));
    await vi.waitFor(() => expect(store.getState().auth.status).toBe("authenticated"));
    const menuHost = await mount(<UserMenu />);
    await click(menuHost.querySelector('button[aria-haspopup="menu"]'));
    expect(menuHost.textContent).toContain(credentials.user.email);
    expect(menuHost.textContent).toContain("fan");
    await click(menuHost.querySelector('[role="menuitem"]'));
    expect(store.getState().auth.status).toBe("anonymous");
    expect(store.getState().api.queries).toEqual({});
  });
});

describe("detailed scorecard", () => {
  const renderScorecard = (props: Partial<React.ComponentProps<typeof Scorecard>> = {}) => mount(
    <Scorecard card={inningsCard} activeInnings={2} activeBatters={["p5"]} activeBowlerId="p1"
      loading={false} failed={false} onRetry={() => {}} {...props} />,
  );

  it("renders scorecard data and selects first and second innings independently", async () => {
    const host = await renderScorecard();
    expect(host.textContent).toContain("21/0");
    expect(host.textContent).toContain("Chase Batter");
    expect(host.textContent).toContain("current batter");
    const options = host.querySelectorAll('[aria-label="Select innings"] button');
    expect(options).toHaveLength(2);
    await click(options[0]);
    expect(host.textContent).toContain("55/1");
    expect(host.textContent).toContain("A Batter");
    expect(host.textContent).toContain("not out");
    expect(host.textContent).toContain("did not bat");
    expect(host.textContent).toContain("Wd 3, NB 1");
    expect(host.textContent).toContain("1.1");
    expect(host.textContent).toContain("7.71");
  });

  it("shows empty, loading and error states", async () => {
    const loading = await renderScorecard({ card: undefined, loading: true });
    expect(loading.querySelector('[aria-label="Loading players"]')).not.toBeNull();
    const empty = await renderScorecard({ card: { ...inningsCard, innings: [] } });
    expect(empty.textContent).toContain("No innings are available yet");
    const failed = await renderScorecard({ card: undefined, loading: false, failed: true });
    expect(failed.textContent).toContain("Scorecard unavailable right now");
  });

  it("does not render a previous MatchRun scorecard after the run changes", async () => {
    store.dispatch(receiveBall(ball(41, { matchRunId: "run2" })));
    const newRun = { ...inningsCard, matchRunId: "run2", innings: [] };
    const host = await renderScorecard({ card: newRun });
    expect(host.textContent).not.toContain("A Batter");
    expect(host.textContent).toContain("No innings are available yet");
  });

  it("keeps one WebSocket connected while the user signs in", async () => {
    let sockets = 0;
    const instances: MockSocket[] = [];
    class MockSocket {
      onopen?: () => void;
      onmessage?: (event: MessageEvent) => void;
      onerror?: () => void;
      onclose?: () => void;
      constructor() { sockets++; instances.push(this); queueMicrotask(() => this.onopen?.()); }
      close() {}
    }
    vi.stubGlobal("WebSocket", MockSocket);
    fetchMock.mockImplementation(async (input) => {
      const url = input instanceof Request ? input.url : String(input);
      if (url.includes("/chat?")) return Response.json({ messages: [], nextCursor: null, hasMore: false });
      if (url.includes("/auth/login")) return Response.json(credentials);
      if (url.includes("/scorecard")) return Response.json(inningsCard);
      return Response.json(snapshot());
    });
    const host = await mount(<App />);
    await vi.waitFor(() => expect(sockets).toBe(1));
    await click(host.querySelector('button:not([role]):not([aria-haspopup])'));
    await act(async () => instances[0].onmessage?.({ data: JSON.stringify(ball(41)) } as MessageEvent));
    expect(store.getState().match.lastProcessedSeq).toBe(41);
    const email = host.querySelector<HTMLInputElement>('input[name="email"]');
    await fill(email, credentials.user.email);
    await fill(host.querySelector('input[name="password"]'), "password1");
    await submit(host.querySelector('[role="dialog"] form'));
    await vi.waitFor(() => expect(store.getState().auth.status).toBe("authenticated"));
    expect(host.querySelector('[role="dialog"]')).toBeNull();
    expect(sockets).toBe(1);
    expect(store.getState().match.lastProcessedSeq).toBe(41);
    store.dispatch(logout());
    expect(store.getState().auth.status).toBe("anonymous");
    expect(store.getState().match.lastProcessedSeq).toBe(41);
    expect(sockets).toBe(1);
  });
});
