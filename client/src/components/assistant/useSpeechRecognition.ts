import { useEffect, useRef, useState } from "react";

// Only the subset of the browser API used by the single-utterance composer.
interface SpeechResult {
  isFinal: boolean;
  0: { transcript: string };
}

interface Recognition {
  lang: string;
  continuous: boolean;
  interimResults: boolean;
  onresult: ((event: { results: ArrayLike<SpeechResult> }) => void) | null;
  onerror: ((event: { error: string }) => void) | null;
  onend: (() => void) | null;
  start(): void;
  stop(): void;
  abort(): void;
}

type Constructor = new () => Recognition;
type SpeechWindow = Window & { SpeechRecognition?: Constructor; webkitSpeechRecognition?: Constructor };
type Phase = "idle" | "listening" | "processing";

const errors: Record<string, string> = {
  "not-allowed": "Microphone permission denied. Allow microphone access in site settings, then retry.",
  "service-not-allowed": "Speech recognition is blocked by your browser settings.",
  "audio-capture": "No microphone is available. Check your input device.",
  "no-speech": "No speech detected. Try speaking closer to the microphone.",
  network: "The speech service could not connect. Check your connection.",
  aborted: "Voice input was interrupted.",
  "language-not-supported": "Your browser cannot recognize Indian English.",
};

export function useSpeechRecognition(scope: string, onFinal: (text: string) => void) {
  const browser: SpeechWindow | undefined = typeof window === "undefined" ? undefined : window;
  const Engine = browser?.SpeechRecognition ?? browser?.webkitSpeechRecognition;
  const unavailable = browser?.isSecureContext === false ? "Voice input requires HTTPS or localhost."
    : !Engine ? "Voice input is unavailable in this browser." : "";
  const [phase, setPhase] = useState<Phase>("idle");
  const [transcript, setTranscript] = useState("");
  const [error, setError] = useState("");
  const session = useRef<Recognition | null>(null);
  const timer = useRef<number | undefined>(undefined);

  function release(abort: boolean) {
    const current = session.current;
    session.current = null;
    window.clearTimeout(timer.current);
    if (!current) return;
    current.onend = current.onerror = current.onresult = null;
    if (abort) {
      try {
        current.abort();
      } catch (cause) {
        // Some engines have already closed the session after an error.
        if (!(cause instanceof Error && cause.name === "InvalidStateError")) {
          console.warn("Browser could not abort speech recognition.");
        }
      }
    }
  }

  useEffect(() => {
    setPhase("idle");
    setError("");
    setTranscript("");
    return () => release(true);
  }, [scope]);

  function finish(message = "", abort = false) {
    release(abort);
    setTranscript("");
    setError(message);
    setPhase("idle");
  }

  function processing() {
    setPhase("processing");
    window.clearTimeout(timer.current);
    timer.current = window.setTimeout(() => finish("Voice input timed out.", true), 10000);
  }

  function start() {
    if (!Engine || unavailable || session.current) return;
    setError("");
    setTranscript("");
    try {
      const current = new Engine();
      session.current = current;
      current.lang = "en-IN";
      current.continuous = false;
      current.interimResults = true;
      let final = "";
      current.onresult = ({ results }) => {
        if (session.current !== current) return;
        // Each event contains the full result list, including interim revisions.
        const parts = Array.from(results);
        const join = (rows: SpeechResult[]) => rows.map(row => row[0].transcript.trim()).join(" ").trim();
        final = join(parts.filter(part => part.isFinal));
        setTranscript(join(parts));
        if (final && parts.every(part => part.isFinal)) processing();
      };
      current.onerror = ({ error: code }) => {
        if (session.current === current) finish(errors[code] ?? "Speech recognition failed.", true);
      };
      current.onend = () => {
        if (session.current !== current) return;
        if (!final) return finish("Listening ended without a final transcript.");
        finish();
        onFinal(final);
      };
      setPhase("listening");
      current.start();
    } catch (cause) {
      const name = cause instanceof DOMException || cause instanceof Error ? cause.name : "";
      const reason = ["NotAllowedError", "SecurityError"].includes(name) ? errors["not-allowed"]
        : ["NotFoundError", "NotReadableError"].includes(name) ? errors["audio-capture"]
        : "Could not start voice input.";
      finish(reason, true);
    }
  }

  function stop() {
    if (!session.current || phase !== "listening") return;
    processing();
    try {
      session.current.stop();
    } catch {
      finish("Could not finish voice input.", true);
    }
  }

  return { phase, transcript, error, unavailable, start, stop, cancel: () => finish("", true) };
}
