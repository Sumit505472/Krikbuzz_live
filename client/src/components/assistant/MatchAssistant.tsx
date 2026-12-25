import { useState, type FormEvent } from "react";
import { Bot, Send, Trash2 } from "lucide-react";
import { useAppSelector } from "../../app/hooks";
import type { MatchAssistantAnswer } from "../../services/contracts";
import { useAskMatchMutation } from "../../services/matchApi";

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

export function MatchAssistant({ matchId }: { matchId: string }) {
  const [question, setQuestion] = useState("");
  const [items, setItems] = useState<ConversationItem[]>([]);
  const [ask, state] = useAskMatchMutation();
  const currentSeq = useAppSelector((store) => store.match.lastProcessedSeq);

  async function submit(value: string) {
    const trimmed = value.trim();
    if (!trimmed || state.isLoading) return;
    setQuestion("");
    try {
      const answer = await ask({ matchId, question: trimmed }).unwrap();
      setItems((current) => [...current, { id: Date.now(), question: trimmed, answer }]);
    } catch {
      // The component renders the RTK Query error state below.
    }
  }

  function onSubmit(event: FormEvent) {
    event.preventDefault();
    void submit(question);
  }

  return (
    <section className="panel overflow-hidden" aria-labelledby="assistant-heading">
      <div className="panel-heading">
        <Bot aria-hidden="true" className="text-primary" size={19} />
        <h2 id="assistant-heading">AI Match Assistant</h2>
        <button type="button" className="ml-auto min-h-9 rounded-md px-2 text-xs font-semibold text-muted hover:bg-elevated hover:text-white"
          disabled={!items.length} onClick={() => setItems([])}>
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
                  onClick={() => void submit(suggestion)} disabled={state.isLoading}>{suggestion}</button>
              ))}
            </div>
          </div>
        )}
        {items.map((item) => (
          <article key={item.id} className="space-y-2">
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
                {item.answer.cached && <span>Cached</span>}
                <span>Seq {item.answer.asOfSequence}</span>
                {item.answer.asOfSequence !== currentSeq && <span className="font-semibold text-amber-300">Reflects an earlier snapshot</span>}
              </div>
            </div>
          </article>
        ))}
        {state.isLoading && <p role="status" className="mr-6 animate-pulse rounded-xl border border-line bg-elevated px-3 py-3 text-sm text-muted">Analyzing match context...</p>}
        {state.isError && <p role="alert" className="rounded-md border border-red-400/30 bg-red-400/10 px-3 py-2 text-sm text-red-300">Unable to ask the assistant. Please try again.</p>}
      </div>
      <form onSubmit={onSubmit} className="flex gap-2 border-t border-line p-3 sm:p-4">
        <label htmlFor="match-assistant-question" className="sr-only">Question</label>
        <input id="match-assistant-question" value={question} maxLength={500} onChange={(event) => setQuestion(event.target.value)}
          className="min-h-11 min-w-0 flex-1 rounded-md border border-line bg-page px-3 text-sm outline-none focus:border-primary"
          placeholder="Ask about this match..." disabled={state.isLoading} />
        <button type="submit" aria-label="Send question" className="min-h-11 min-w-11 rounded-md bg-primary px-3 text-page disabled:opacity-50"
          disabled={state.isLoading || !question.trim()}><Send aria-hidden="true" size={17} /></button>
      </form>
    </section>
  );
}
