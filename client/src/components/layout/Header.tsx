import { useInstall } from "../../pwa/useInstall";
import { Menu } from "lucide-react";
import { useCallback, useEffect, useState } from "react";
import { useAppDispatch, useAppSelector } from "../../app/hooks";
import { AuthModal, type AuthMode } from "../auth/AuthModal";
import { UserMenu } from "../auth/UserMenu";
import { clearAuthMessage } from "../../features/auth/authSlice";
import { selectMatch } from "../../features/match/matchSelectors";
import { ConnectionIndicator } from "../common/ConnectionIndicator";

export function Header({ compact }: { compact: boolean }) {
  const { install, available } = useInstall();
  const offline = useAppSelector(state => ["OFFLINE", "RECONNECTING", "ERROR"].includes(state.connection.status));
  const dispatch = useAppDispatch();
  const { user, authMessage } = useAppSelector((state) => state.auth);
  const { score, battingTeam, innings } = useAppSelector(selectMatch);
  const [authOpen, setAuthOpen] = useState(false);
  const [authMode, setAuthMode] = useState<AuthMode>("login");
  const [modalMessage, setModalMessage] = useState<string | null>(null);
  const [success, setSuccess] = useState("");
  useEffect(() => {
    if (!authMessage) return;
    setModalMessage(authMessage);
    setAuthMode("login");
    setAuthOpen(true);
    dispatch(clearAuthMessage());
  }, [authMessage, dispatch]);
  useEffect(() => {
    if (!success) return;
    const timer = window.setTimeout(() => setSuccess(""), 3500);
    return () => window.clearTimeout(timer);
  }, [success]);
  const closeAuth = useCallback(() => {
    setAuthOpen(false);
    setModalMessage(null);
  }, []);
  const openAuth = (mode: AuthMode) => {
    setAuthMode(mode);
    setModalMessage(null);
    setAuthOpen(true);
  };
  return (
    <>
    <header className="sticky top-0 z-20 border-b border-line bg-header">
      <div className="shell flex h-15 items-center justify-between gap-2 sm:h-18">
        <div className="flex min-w-0 items-center gap-2">
          <img src="/krikbuzz.svg" alt="" className="w-9 sm:w-11" />
          <span className="whitespace-nowrap text-[19px] font-extrabold tracking-[-.045em] italic sm:text-[25px]">
            Krikbuzz <span className="text-primary">Live</span>
          </span>
        </div>
        <div className="flex shrink-0 items-center gap-1 sm:gap-4">
          <div className="hidden md:block"><ConnectionIndicator /></div>
          {available && <button type="button" onClick={install} className="hidden min-h-11 text-sm font-semibold text-primary md:block">Install app</button>}
          {user ? <UserMenu /> : <>
            <button type="button" disabled={offline} onClick={() => openAuth("login")}
              className="disabled:cursor-not-allowed disabled:opacity-60 min-h-10 rounded-xl border border-line px-2.5 text-xs font-semibold text-slate-100 transition hover:bg-elevated sm:px-4 sm:text-sm">Sign in</button>
            <button type="button" disabled={offline} onClick={() => openAuth("signup")}
              className="disabled:cursor-not-allowed disabled:opacity-60 hidden min-h-10 rounded-xl bg-primary px-4 text-sm font-bold text-slate-950 transition hover:bg-green-400 md:inline-flex md:items-center">Create account</button>
          </>}
          <button popoverTarget="mobile-menu" className="grid size-10 place-items-center md:hidden" aria-label="Site menu"><Menu /></button>
          <div popover="auto" id="mobile-menu" className="more-list">
            <div className="flex items-center gap-2 px-4 py-3 text-sm"><ConnectionIndicator /></div>
            {available && <button onClick={install}>Install app</button>}
            {!user && <button disabled={offline} className="disabled:cursor-not-allowed disabled:opacity-60" onClick={event => { event.currentTarget.parentElement?.hidePopover(); openAuth("signup"); }}>Create account</button>}
            <button popoverTarget="mobile-menu" popoverTargetAction="hide" onClick={() => document.getElementById("match-panel")?.scrollIntoView()}>Match content</button>
          </div>
        </div>
      </div>
      {compact && score && (
        <div className="absolute inset-x-0 top-full border-y border-line bg-panel shadow-md lg:hidden">
          <div className="shell flex h-11 items-center gap-3 text-sm">
            <span className="truncate text-muted">{battingTeam?.abbreviation ?? `Innings ${innings}`}</span>
            <strong className="text-lg">{score.totalRuns}/{score.wickets}</strong>
            <span>{score.overs} ov</span>
            <span className="ml-auto whitespace-nowrap text-muted">CRR {score.runRate.toFixed(2)}</span>
          </div>
        </div>
      )}
    </header>
    <AuthModal open={authOpen && !offline} mode={authMode} message={modalMessage} onClose={closeAuth}
      onModeChange={setAuthMode} onSuccess={() => {
        const label = authMode === "login" ? "Signed in successfully." : "Your account is ready.";
        setSuccess(label);
        setModalMessage(null);
        closeAuth();
      }} />
    {success && <p role="status" className="fixed right-4 top-20 z-40 rounded-xl border border-green-300/25 bg-[#10251b] px-4 py-3 text-sm font-medium text-green-200 shadow-xl sm:right-6">{success}</p>}
    </>
  );
}
