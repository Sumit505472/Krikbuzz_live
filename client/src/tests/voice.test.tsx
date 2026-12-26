// @vitest-environment jsdom
import { act, useState } from "react";
import { createRoot } from "react-dom/client";
import { Provider } from "react-redux";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { createAppStore } from "../app/store";
import { MatchAssistant, QuickAsk, useMatchAssistant } from "../components/assistant/MatchAssistant";
import { baseApi } from "../services/baseApi";

class Recognition {
  lang = "";
  continuous = true;
  interimResults = false;
  onresult: ((event: { results: { isFinal: boolean; 0: { transcript: string } }[] }) => void) | null = null;
  onerror: ((event: { error: string }) => void) | null = null;
  onend: (() => void) | null = null;
  start = vi.fn();
  stop = vi.fn();
  abort = vi.fn();
  constructor() { sessions.push(this); }
  result(transcript: string, isFinal = true) {
    this.onresult?.({ results: [{ isFinal, 0: { transcript } }] });
    if (isFinal) this.onend?.();
  }
}

let sessions: Recognition[];
let host: HTMLDivElement;
let root: ReturnType<typeof createRoot>;
let store: ReturnType<typeof createAppStore>;
const request = vi.fn(async (_req: Request) => Response.json({
  answer: "Verified answer", source: "DETERMINISTIC", evidence: [{ label: "Runs", value: "42" }], asOfSequence: 0,
}));

function Harness({ id, full }: { id: string; full: boolean }) {
  const assistant = useMatchAssistant(id);
  const [opened, setOpened] = useState(full);
  return opened ? <MatchAssistant assistant={assistant} /> : <QuickAsk assistant={assistant} open={() => setOpened(true)} />;
}
async function mount(full = false, id = "demo") {
  await act(async () => root.render(<Provider store={store}><Harness id={id} full={full} /></Provider>));
}
const input = () => host.querySelector("input")!;
const button = (name: string) => Array.from(host.querySelectorAll("button"))
  .find(b => b.getAttribute("aria-label") === name || b.textContent === name)!;
const click = async (name: string) => act(async () => button(name).click());
const start = () => click("Start voice input");
async function type(text: string) {
  await act(async () => {
    Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, "value")!.set!.call(input(), text);
    input().dispatchEvent(new Event("input", { bubbles: true }));
  });
}

beforeEach(() => {
  sessions = [];
  request.mockClear();
  vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true);
  vi.stubGlobal("isSecureContext", true);
  vi.stubGlobal("SpeechRecognition", Recognition);
  vi.stubGlobal("fetch", request);
  store = createAppStore();
  host = document.body.appendChild(document.createElement("div"));
  root = createRoot(host);
});
afterEach(async () => {
  await act(async () => root.unmount());
  host.remove();
  store.dispatch(baseApi.util.resetApiState());
  vi.unstubAllGlobals();
  vi.useRealTimers();
});

it("detects prefixed recognition and starts only on a user action", async () => {
  vi.stubGlobal("SpeechRecognition", undefined);
  vi.stubGlobal("webkitSpeechRecognition", Recognition);
  await mount();
  expect(sessions).toHaveLength(0);
  await act(async () => { const mic = button("Start voice input"); mic.click(); mic.click(); });
  expect(sessions).toHaveLength(1);
  expect(sessions[0]).toMatchObject({ lang: "en-IN", continuous: false, interimResults: true });
  expect(sessions[0].start).toHaveBeenCalledOnce();
  expect(host.querySelector('[role="status"]')?.textContent).toContain("Listening");
});

it.each([true, false])("keeps typing available with missing recognition or insecure context (secure %s)", async secure => {
  vi.stubGlobal("isSecureContext", secure);
  if (secure) vi.stubGlobal("SpeechRecognition", undefined);
  await mount();
  expect(host.textContent).toContain(secure ? "unavailable" : "HTTPS");
  expect(button("Start voice input")).toBeUndefined();
  await type("Current score?");
  await click("Ask now");
  expect(request).toHaveBeenCalledOnce();
});

it.each([false, true])("reviews, edits and submits exactly once (full assistant %s)", async full => {
  await mount(full);
  await start();
  await act(async () => sessions[0].result("Who is", false));
  expect(host.textContent).toContain("Who is");
  expect(input().value).toBe("");
  expect(button(full ? "Send question" : "Ask now").disabled).toBe(true);
  await click("Stop");
  expect(sessions[0].stop).toHaveBeenCalledOnce();
  expect(host.textContent).toContain("Processing speech");
  await act(async () => sessions[0].result("Who is the top scorer"));
  expect(input().value).toBe("Who is the top scorer");
  expect(request).not.toHaveBeenCalled();
  await type("Who is the highest run scorer?");
  await act(async () => {
    const form = input().form!;
    for (let i = 0; i < 2; i++) form.dispatchEvent(new Event("submit", { cancelable: true, bubbles: true }));
  });
  expect(request).toHaveBeenCalledOnce();
  const [req] = request.mock.calls[0];
  expect(req.url).toMatch(/\/api\/matches\/demo\/ai\/ask$/);
  expect(await req.json()).toEqual({ question: "Who is the highest run scorer?" });
  expect(host.textContent).toContain("Verified answer");
  expect(host.textContent).toContain("Runs42");
});

it.each([
  ["not-allowed", "permission denied"], ["audio-capture", "No microphone"],
  ["no-speech", "No speech"], ["network", "connect"], ["aborted", "interrupted"],
  ["unknown", "recognition failed"],
])("allows retry and preserves the draft after %s", async (error, message) => {
  await mount();
  await type("Original");
  await start();
  await act(async () => sessions[0].onerror?.({ error }));
  expect(host.querySelector('[role="alert"]')?.textContent).toContain(message);
  expect(input().readOnly).toBe(false);
  expect(input().value).toBe("Original");
  await click("Retry voice input");
  expect(sessions).toHaveLength(2);
});

it("restores typing after a synchronous permission rejection", async () => {
  vi.stubGlobal("SpeechRecognition", class extends Recognition {
    start = vi.fn(() => { throw new DOMException("Denied", "NotAllowedError"); });
  });
  await mount(true);
  await start();
  expect(host.textContent).toContain("permission denied");
  expect(input().readOnly).toBe(false);
  await type("Current score?");
  await click("Send question");
  expect(request).toHaveBeenCalledOnce();
});

it("discards cancelled speech and ignores late callbacks", async () => {
  await mount();
  await type("Draft");
  await start();
  const end = sessions[0].onend;
  await act(async () => sessions[0].result("partial", false));
  await click("Cancel");
  expect(sessions[0].abort).toHaveBeenCalledOnce();
  await start();
  await act(async () => end?.());
  expect(input().value).toBe("Draft");
  expect(host.textContent).toContain("Listening");
  expect(request).not.toHaveBeenCalled();
});

it("rejects an unexpected end without a final result", async () => {
  await mount();
  await start();
  await act(async () => sessions[0].onend?.());
  expect(host.textContent).toContain("without a final transcript");
  expect(input().readOnly).toBe(false);
});

it("aborts when switching match or removing the form", async () => {
  await mount();
  await start();
  await mount(false, "other");
  expect(sessions[0].abort).toHaveBeenCalledOnce();
  expect(sessions[0].onresult).toBeNull();
  await start();
  await act(async () => root.render(null));
  expect(sessions[1].abort).toHaveBeenCalledOnce();
});

it("times out an unresponsive stop and releases the draft", async () => {
  vi.useFakeTimers();
  await mount();
  await start();
  await click("Stop");
  await act(async () => vi.advanceTimersByTime(10000));
  expect(input().readOnly).toBe(false);
  expect(sessions[0].abort).toHaveBeenCalledOnce();
});

it("limits a long recognition to the existing question length and warns before sending", async () => {
  await mount();
  await start();
  await act(async () => sessions[0].result("a".repeat(501)));
  expect(input().value).toHaveLength(500);
  expect(host.textContent).toContain("500 characters");
  expect(request).not.toHaveBeenCalled();
});

it("reads only by request and stops playback before recording", async () => {
  const synth = { speak: vi.fn(), cancel: vi.fn() };
  vi.stubGlobal("speechSynthesis", synth);
  vi.stubGlobal("SpeechSynthesisUtterance", class {});
  await mount(true);
  await type("Current score?");
  await click("Send question");
  expect(synth.speak).not.toHaveBeenCalled();
  await click("Read aloud");
  expect(synth.speak).toHaveBeenCalledOnce();
  await click("Stop playback");
  await click("Read aloud");
  await start();
  expect(synth.cancel).toHaveBeenCalledTimes(2);
  expect(synth.cancel.mock.invocationCallOrder[1]).toBeLessThan(sessions[0].start.mock.invocationCallOrder[0]);
});
