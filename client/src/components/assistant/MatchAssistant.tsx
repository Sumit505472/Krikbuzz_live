import { useState, useId, useLayoutEffect, useRef } from "react";
import { Bot, LoaderCircle, Mic, Send, Sparkles, Square, Trash2, Volume2 } from "lucide-react";
import { useAppSelector } from "../../app/hooks";
import type { MatchAssistantAnswer } from "../../services/contracts";
import { useAskMatchMutation } from "../../services/matchApi";
import { useSpeechRecognition } from "./useSpeechRecognition";
import { useAnswerSpeech } from "./useAnswerSpeech";

const suggestions = [
  "What is the current match situation?",
  "Who is the highest run scorer?",
  "Which bowler has the best economy?",
  "What happened in the last six deliveries?",
];

interface ConversationItem {
  id: number;
  question: string;
  answer: MatchAssistantAnswer;
}

export function useMatchAssistant(matchId: string) {
  const run = useAppSelector(store => store.match.matchRunId);
  const scope = `${matchId}:${run}`;
  const [question, setQuestion] = useState("");
  const [items, setItems] = useState<ConversationItem[]>([]);
  const [ask, state] = useAskMatchMutation();
  const [pending, setPending] = useState("");
  const request = useRef<ReturnType<typeof ask> | null>(null);
  useLayoutEffect(() => {
    setItems([]);
    setQuestion("");
    setPending("");
    state.reset();
    return () => {
      request.current?.abort();
      request.current = null;
    };
  }, [scope]);

  async function submit(value: string) {
    const trimmed = value.trim();
    if (!trimmed || trimmed.length > 500 || request.current || state.isLoading) return;
    const active = ask({ matchId, question: trimmed });
    request.current = active;
    setQuestion("");
    setPending(trimmed);
    try {
      const answer = await active.unwrap();
      if (request.current !== active) return;
      setItems((current) => [...current, { id: Date.now(), question: trimmed, answer }]);
    } catch {
      if (request.current === active) setQuestion(trimmed);
    } finally {
      if (request.current === active) request.current = null;
    }
  }

  return { scope, question, setQuestion, items, setItems, state, submit, pending };
}

type Assistant = ReturnType<typeof useMatchAssistant>;

function useVoiceDraft(assistant: Assistant) {
  const input = useRef<HTMLInputElement>(null);
  const [notice, setNotice] = useState("");
  const speech = useSpeechRecognition(assistant.scope, text => {
    const draft = [assistant.question.trim(), text].filter(Boolean).join(" ");
    assistant.setQuestion(draft.slice(0, 500));
    setNotice(draft.length > 500 ? "Only the first 500 characters fit. Review before sending." : "Review your question before sending.");
    input.current?.focus();
  });
  return { ...speech, input, notice, clearNotice: () => setNotice(""), active: speech.phase !== "idle" };
}

function QuestionForm({ assistant, voice, open, stopPlayback }: {
  assistant: Assistant;
  voice: ReturnType<typeof useVoiceDraft>;
  open?: () => void;
  stopPlayback?: () => void;
}) {
  const { question, setQuestion, state, submit } = assistant;
  const { active, phase, error, unavailable, transcript } = voice;
  const hint = useId();
  const listening = phase === "listening";
  const blocked = active || state.isLoading;
  function start() {
    stopPlayback?.();
    voice.clearNotice();
    voice.start();
  }
  return <div className={open ? "min-w-0" : "border-t border-line p-3 sm:p-4"}>
    <form className={open ? "quick-ask gap-1!" : "flex gap-1"} onSubmit={event => {
      event.preventDefault();
      if (!question.trim() || blocked) return;
      voice.clearNotice();
      open?.();
      void submit(question);
    }}>
      {open && <Sparkles aria-hidden size={19} className="mr-1 shrink-0 text-primary" />}
      <input ref={voice.input} aria-label={open ? "Ask the match" : "Question"} maxLength={500}
        placeholder={open ? "Ask the match..." : "Ask about this match..."} value={question}
        className={open ? "text-sm" : "min-h-11 min-w-0 flex-1 rounded-lg border border-line bg-page px-3 text-sm focus:border-primary"}
        disabled={state.isLoading} readOnly={active}
        onChange={event => { voice.clearNotice(); setQuestion(event.target.value); }} />
      {!unavailable && <button type="button" aria-describedby={hint}
        aria-label={listening ? "Stop listening" : active ? "Processing speech" : "Start voice input"}
        className="grid size-11 shrink-0 place-items-center rounded-xl hover:bg-elevated"
        disabled={state.isLoading || phase === "processing"} onClick={listening ? voice.stop : start}>
        {active ? listening ? <Mic aria-hidden className="text-primary motion-safe:animate-pulse" size={21} />
          : <LoaderCircle aria-hidden className="motion-safe:animate-spin" size={19} />
          : <Mic aria-hidden size={19} className="text-slate-300" />}
      </button>}
      <button type="submit" aria-label={open ? "Ask now" : "Send question"}
        className={open ? "shrink-0" : "grid size-11 shrink-0 place-items-center rounded-xl bg-primary text-page disabled:opacity-50"}
        disabled={blocked || !question.trim()}><Send aria-hidden size={18} /></button>
    </form>
    <p id={hint} className="mt-2 px-1 text-xs leading-5 text-muted">
      {unavailable ? unavailable + " Type your question instead." : "Your browser may send audio to its speech provider. Krikbuzz receives only submitted text."}
    </p>
    <div role="status" className="text-sm text-primary">
      {active ? <span className="mt-2 inline-flex items-center gap-2 font-semibold">
        <span className="size-2 rounded-full bg-primary motion-safe:animate-pulse" />{listening ? "Listening…" : "Processing speech…"}
      </span> : voice.notice}
    </div>
    {voice.notice && question.length > 22 && <p className="mt-1 text-sm wrap-anywhere">{question}</p>}
    {active && <>
      {transcript && <p className="mt-2 rounded-lg bg-elevated p-3 text-sm wrap-anywhere">{transcript}</p>}
      <div className="mt-2 flex gap-2">
        {listening && <button type="button" className="flex min-h-11 items-center gap-2 rounded-xl bg-primary px-4 text-sm font-bold text-page"
          onClick={voice.stop}><Square size={14} fill="currentColor" aria-hidden />Stop</button>}
        <button type="button" className="min-h-11 rounded-xl border border-line px-4 text-sm" onClick={() => { voice.cancel(); voice.input.current?.focus(); }}>Cancel</button>
      </div>
    </>}
    {error && <div className="mt-2 rounded-lg border border-amber-400/30 px-3 pt-2 text-sm text-amber-200">
      <p role="alert">{error} You can type your question instead.</p>
      <button type="button" className="min-h-11 font-semibold underline" disabled={state.isLoading} onClick={start}>Retry voice input</button>
    </div>}
  </div>;
}

export function QuickAsk({ assistant, open }: { assistant: Assistant; open: () => void }) {
  const voice = useVoiceDraft(assistant);
  return <QuestionForm assistant={assistant} voice={voice} open={open} />;
}

export function MatchAssistant({ assistant }: { assistant: Assistant }) {
  const { state, submit, items, setItems, pending } = assistant;
  const currentSeq = useAppSelector((store) => store.match.lastProcessedSeq);
  const voice = useVoiceDraft(assistant);
  const playback = useAnswerSpeech(assistant.scope);
  return (
    <section className="panel overflow-hidden" aria-labelledby="assistant-heading">
      <div className="panel-heading">
        <Bot aria-hidden="true" className="text-primary" size={19} />
        <h2 id="assistant-heading">AI Match Assistant</h2>
        <button type="button" className="ml-auto min-h-9 rounded-md px-2 text-xs font-semibold text-muted hover:bg-elevated hover:text-white"
          disabled={!items.length} onClick={() => { playback.stop(); setItems([]); }}>
          <Trash2 aria-hidden="true" className="mr-1 inline" size={14} />Clear
        </button>
      </div>
      <div className="max-h-[520px] min-h-48 space-y-4 overflow-y-auto p-4 sm:p-5">
        {!items.length && (
          <div>
            <p className="text-sm text-muted">Ask about the score, player performance, recent deliveries or match situation.</p>
            <div className="mt-3 flex flex-wrap gap-2">
              {suggestions.map((suggestion) => (
                <button key={suggestion} type="button" className="min-h-11 rounded-full border border-line px-3 text-left text-xs font-semibold text-slate-200 hover:border-primary/60"
                  onClick={() => void submit(suggestion)} disabled={state.isLoading || voice.active}>{suggestion}</button>
              ))}
            </div>
          </div>
        )}
        {items.map((item) => (
          <article key={item.id} className="space-y-2 wrap-anywhere">
            <p className="ml-auto max-w-[85%] rounded-xl rounded-br-sm bg-primary px-3 py-2 text-sm font-semibold text-page">{item.question}</p>
            <div className="mr-6 rounded-xl rounded-bl-sm border border-line bg-elevated px-3 py-3">
              <p className="text-sm leading-6 text-slate-100">{item.answer.answer}</p>
              {item.answer.evidence.length > 0 && (
                <dl className="mt-3 grid grid-cols-2 gap-2">
                  {item.answer.evidence.map((entry) => (
                    <div key={`${entry.label}-${entry.value}`} className="rounded-md border border-line/70 bg-page px-3 py-2">
                      <dt className="text-[11px] text-muted">{entry.label}</dt>
                      <dd className="mt-0.5 text-sm font-bold text-green-300">{entry.value}</dd>
                    </div>
                  ))}
                </dl>
              )}
              <div className="mt-3 flex flex-wrap items-center gap-2 text-[11px] text-muted">
                <span className={item.answer.source === "AI" ? "rounded-full border border-primary/30 px-2 py-1 text-primary" : "rounded-full border border-line px-2 py-1"}>
                  {item.answer.source === "AI" ? "AI-generated" : "Deterministic"}
                </span>
                {playback.supported && <button type="button" disabled={voice.active}
                  className="inline-flex min-h-11 items-center gap-1 rounded-lg px-2 text-xs font-semibold text-slate-200 hover:bg-page disabled:opacity-50"
                  onClick={() => playback.toggle(item.id, item.answer.answer)}>
                  {playback.playing === item.id ? <><Square aria-hidden size={14} />Stop playback</> : <><Volume2 aria-hidden size={16} />Read aloud</>}
                </button>}
                {item.answer.cached && <span>Cached</span>}
                <span>Seq {item.answer.asOfSequence}</span>
                {item.answer.asOfSequence !== currentSeq && <span className="font-semibold text-amber-300">Reflects an earlier snapshot</span>}
              </div>
            </div>
          </article>
        ))}
        {state.isLoading && <p className="text-right text-sm font-semibold wrap-anywhere">{pending}</p>}
        {state.isLoading && <p role="status" className="mr-6 animate-pulse rounded-xl border border-line bg-elevated px-3 py-3 text-sm text-muted">Analyzing match context...</p>}
        {state.isError && <p role="alert" className="rounded-md border border-red-400/30 bg-red-400/10 px-3 py-2 text-sm text-red-300">Unable to ask the assistant. Please try again.</p>}
      </div>
      {playback.error && <p role="alert" className="p-3 text-sm text-amber-200">{playback.error}</p>}
      <QuestionForm assistant={assistant} voice={voice} stopPlayback={playback.stop} />
    </section>
  );
}
