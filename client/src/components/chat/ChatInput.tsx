import { useEffect, useLayoutEffect, useRef, useState } from "react";
import { LoaderCircle, SendHorizontal } from "lucide-react";
import { shallowEqual } from "react-redux";
import { useAppDispatch, useAppSelector } from "../../app/hooks";
import { draftEdited } from "../../features/chat/chatSlice";
import { selectComposer } from "../../features/chat/chatSelectors";
import { useSendChatMutation } from "../../services/chatApi";
import { AuthRequiredAction } from "../auth/AuthRequiredAction";

function useCooldown(expiry: number) {
  const [now, setNow] = useState(Date.now);
  useEffect(() => {
    if (!expiry) return;
    const tick = () => {
      const time = Date.now();
      setNow(time);
      if (time >= expiry) clearInterval(timer);
    };
    const timer = setInterval(tick, 250);
    tick();
    return () => clearInterval(timer);
  }, [expiry]);
  return Math.max(0, Math.ceil((expiry - now) / 1000));
}

export function ChatInput() {
  const dispatch = useAppDispatch();
  const user = useAppSelector((state) => state.auth.user);
  const online = useAppSelector((state) => state.connection.status === "LIVE");
  const { matchId, draft, pending, error, historyError, retryAt } = useAppSelector(selectComposer, shallowEqual);
  const [send] = useSendChatMutation();
  const cooldown = useCooldown(retryAt);
  const input = useRef<HTMLTextAreaElement>(null);
  const busy = useRef(false);
  // The server rejects control characters, including line breaks.
  const text = draft.replace(/\r?\n/g, " ").trim();
  const length = Array.from(text).length;
  const invalid = /[\p{Cc}\p{Cs}]/u.test(text) || length > 500;
  const disabled = !online || !length || !!pending || cooldown > 0 || invalid || historyError === "missing";

  useLayoutEffect(() => {
    const node = input.current;
    if (!node) return;
    node.style.height = "auto";
    node.style.height = node.scrollHeight + "px";
  }, [draft, user]);

  function submit() {
    if (!user || !matchId || !navigator.onLine || disabled || busy.current) return;
    busy.current = true;
    void send({ matchId, text }).finally(() => { busy.current = false; });
  }

  return (
    <div className="sticky bottom-0 shrink-0 border-t border-line bg-panel p-3 pb-[max(0.75rem,env(safe-area-inset-bottom))] sm:px-5 sm:py-4">
      {!user ? <AuthRequiredAction message="Sign in to join the fan chat."
        className="min-h-11 w-full rounded-xl bg-primary px-4 text-sm font-bold text-page hover:bg-green-400">Sign in to chat</AuthRequiredAction> :
        <form onSubmit={(event) => { event.preventDefault(); submit(); }} aria-label="Send a chat message">
          <div role="status" className="text-xs font-medium text-slate-300">
            {pending ? <p className="mb-2">Checking your message…</p> :
              cooldown > 0 ? <p className="mb-2 text-amber-200">Slow down. Try again in {cooldown}s.</p> :
              draft.includes("\n") && <p className="mb-2">Line breaks will be sent as spaces.</p>}
          </div>
          {(error || invalid) && <p role="alert" className="mb-2 text-sm text-red-300">{error ??
            (length > 500 ? "Keep your message within 500 characters." : "Remove control characters before sending.")}</p>}
          <div className="flex items-end gap-2 sm:gap-3">
            <div className="flex min-w-0 flex-1 items-end rounded-xl border border-line bg-page focus-within:border-green-400">
              <textarea ref={input} rows={1} value={draft} aria-label="Chat message" placeholder="Share your thoughts…"
                onChange={(event) => dispatch(draftEdited({ text: event.target.value, userId: user.id }))}
                onKeyDown={(event) => {
                  if (event.key !== "Enter" || event.shiftKey || event.nativeEvent.isComposing || event.keyCode === 229) return;
                  event.preventDefault();
                  if (!event.repeat) submit();
                }}
                className="max-h-[min(7rem,22dvh)] min-h-11 min-w-0 flex-1 resize-none bg-transparent px-3 py-2.5 text-base leading-6 text-white placeholder:text-muted focus:outline-none sm:text-sm sm:leading-6" />
              {length >= 450 && <span className={`pr-2 pb-3 text-[11px] ${invalid ? "text-red-300" : "text-muted"}`}>{length}/500</span>}
            </div>
            <button type="submit" aria-label="Send message" disabled={disabled}
              className="flex min-h-11 min-w-11 items-center justify-center gap-2 rounded-xl bg-primary px-3 text-sm font-bold text-page transition hover:bg-green-400 disabled:cursor-not-allowed disabled:bg-green-400/35 disabled:text-green-100 sm:px-5">
              {pending ? <LoaderCircle size={18} aria-hidden="true" className="motion-safe:animate-spin" /> :
                <SendHorizontal size={18} aria-hidden="true" />}
              <span className="hidden sm:inline">Send</span>
            </button>
          </div>
        </form>}
    </div>
  );
}
