import { useEffect, useId, useRef } from "react";
import { X } from "lucide-react";
import { LoginForm } from "./LoginForm";
import { SignupForm } from "./SignupForm";

export type AuthMode = "login" | "signup";
interface Props {
  open: boolean;
  mode: AuthMode;
  message?: string | null;
  onClose: () => void;
  onModeChange: (mode: AuthMode) => void;
  onSuccess: () => void;
}

export function AuthModal({ open, mode, message, onClose, onModeChange, onSuccess }: Props) {
  const dialog = useRef<HTMLDivElement>(null);
  const dialogId = useId();

  useEffect(() => {
    if (!open) return;
    const previous = document.activeElement instanceof HTMLElement ? document.activeElement : null;
    dialog.current?.querySelector<HTMLElement>("input")?.focus();
    const handleKey = (event: globalThis.KeyboardEvent) => {
      if (event.key === "Escape") {
        event.preventDefault();
        onClose();
        return;
      }
      if (event.key !== "Tab" || !dialog.current) return;
      const focusable = Array.from(dialog.current.querySelectorAll<HTMLElement>(
        'button:not([disabled]), input:not([disabled]), [href], [tabindex]:not([tabindex="-1"])',
      ));
      if (!focusable.length) return;
      const first = focusable[0];
      const last = focusable[focusable.length - 1];
      const activeIndex = focusable.indexOf(document.activeElement as HTMLElement);
      if (event.shiftKey && (document.activeElement === first || activeIndex === -1)) {
        event.preventDefault();
        last.focus();
      } else if (!event.shiftKey && (document.activeElement === last || activeIndex === -1)) {
        event.preventDefault();
        first.focus();
      }
    };
    document.addEventListener("keydown", handleKey);
    return () => {
      document.removeEventListener("keydown", handleKey);
      previous?.focus();
    };
  }, [open, onClose]);

  if (!open) return null;
  const switchMode = (next: AuthMode) => onModeChange(next);
  return (
    <div className="fixed inset-0 z-50 flex items-end justify-center bg-black/65 p-0 backdrop-blur-[2px] sm:items-center sm:p-5"
      onMouseDown={(event) => { if (event.target === event.currentTarget) onClose(); }}>
      <section ref={dialog} role="dialog" aria-modal="true" aria-labelledby={`${dialogId}-title`}
        aria-describedby={message ? `${dialogId}-message` : undefined}
        className="max-h-[92dvh] w-full overflow-y-auto overscroll-contain rounded-t-3xl border border-line bg-[#101827] p-5 pb-[max(1.25rem,env(safe-area-inset-bottom))] shadow-2xl sm:max-h-[min(90dvh,760px)] sm:max-w-105 sm:rounded-2xl sm:p-6">
        <div className="mb-5 flex items-start justify-between gap-3">
          <div>
            <div className="text-[19px] font-extrabold italic tracking-[-.04em]">Krikbuzz <span className="text-primary">Live</span></div>
            <h2 id={`${dialogId}-title`} className="mt-3 text-xl font-bold">{mode === "login" ? "Welcome back" : "Join the match"}</h2>
            <p className="mt-1 text-sm text-muted">{mode === "login" ? "Sign in to your fan account." : "Create your free fan account."}</p>
          </div>
          <button type="button" onClick={onClose} aria-label="Close authentication dialog"
            className="grid size-11 shrink-0 place-items-center rounded-xl border border-line text-muted transition hover:bg-elevated hover:text-white"><X size={19} /></button>
        </div>
        <div className="mb-5 grid grid-cols-2 rounded-xl border border-line bg-page p-1" role="group" aria-label="Authentication options">
          <button type="button" aria-pressed={mode === "login"} onClick={() => switchMode("login")}
            className="min-h-10 rounded-lg px-2 text-sm font-semibold text-muted transition aria-pressed:bg-elevated aria-pressed:text-white">Sign in</button>
          <button type="button" aria-pressed={mode === "signup"} onClick={() => switchMode("signup")}
            className="min-h-10 rounded-lg px-2 text-sm font-semibold text-muted transition aria-pressed:bg-elevated aria-pressed:text-white">Create account</button>
        </div>
        {message && <p id={`${dialogId}-message`} className="mb-4 rounded-lg border border-amber-300/20 bg-amber-950/25 px-3 py-2.5 text-sm text-amber-100">{message}</p>}
        {mode === "login"
          ? <LoginForm onSuccess={onSuccess} onSwitch={() => switchMode("signup")} />
          : <SignupForm onSuccess={onSuccess} onSwitch={() => switchMode("login")} />}
      </section>
    </div>
  );
}
