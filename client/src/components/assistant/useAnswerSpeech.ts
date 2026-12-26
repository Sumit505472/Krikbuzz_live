import { useEffect, useRef, useState } from "react";

export function useAnswerSpeech(scope: string) {
  const supported = typeof window !== "undefined" && !!window.speechSynthesis &&
    typeof window.SpeechSynthesisUtterance === "function";
  const current = useRef<SpeechSynthesisUtterance | null>(null);
  const [playing, setPlaying] = useState<number | null>(null);
  const [error, setError] = useState("");

  function stop() {
    if (!current.current) return;
    current.current = null;
    window.speechSynthesis.cancel();
    setPlaying(null);
  }

  useEffect(() => () => stop(), [scope]);

  function toggle(id: number, text: string) {
    stop();
    setError("");
    if (!supported || playing === id) return;
    const speech = new window.SpeechSynthesisUtterance(text);
    current.current = speech;
    speech.lang = "en-IN";
    speech.onend = speech.onerror = (event: Event) => {
      if (current.current !== speech) return;
      current.current = null;
      setPlaying(null);
      if (event.type === "error") setError("Unable to read this answer aloud.");
    };
    setPlaying(id);
    window.speechSynthesis.speak(speech);
  }
  return { supported, playing, toggle, stop, error };
}
