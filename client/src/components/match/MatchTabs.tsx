import { useEffect, useRef, useState } from "react";
import { ChartNoAxesColumn, ChevronDown, CirclePlay, ClipboardList, MessageCircle, Sparkles } from "lucide-react";
import { useAppSelector } from "../../app/hooks";
import { selectUnread } from "../../features/chat/chatSelectors";

const primary = ["Live", "Scorecard", "Fan Chat", "Analytics", "Assistant"] as const;
const icons = [CirclePlay, ClipboardList, MessageCircle, ChartNoAxesColumn, Sparkles];
const secondary = ["Predictions", "Leaderboard", "Commentary", "Match Info", "Summary"] as const;
export type Tab = typeof primary[number] | typeof secondary[number];

export function MatchTabs({ active, onChange }: { active: Tab; onChange: (tab: Tab) => void }) {
  const unread = useAppSelector(selectUnread);
  const [small, setSmall] = useState(() => window.matchMedia?.("(max-width: 699px)").matches ?? false);
  const [open, setOpen] = useState(false);
  const root = useRef<HTMLDivElement>(null);
  const trigger = useRef<HTMLButtonElement>(null);
  const shown: readonly Tab[] = small ? primary.slice(0, 3) : primary;
  const more = [...primary.slice(shown.length), ...secondary];

  useEffect(() => {
    const media = window.matchMedia?.("(max-width: 699px)");
    const resize = () => { setSmall(!!media?.matches); setOpen(false); };
    media?.addEventListener?.("change", resize);
    return () => media?.removeEventListener?.("change", resize);
  }, []);
  useEffect(() => {
    if (!open) return;
    root.current?.querySelector<HTMLButtonElement>(".more-list button")?.focus();
    const dismiss = (event: Event) => {
      if (!root.current?.contains(event.target as Node)) setOpen(false);
    };
    document.addEventListener("pointerdown", dismiss);
    document.addEventListener("focusin", dismiss);
    return () => {
      document.removeEventListener("pointerdown", dismiss);
      document.removeEventListener("focusin", dismiss);
    };
  }, [open]);

  return (
    <div className="match-nav" ref={root} onKeyDown={(e) => {
      if (e.key === "Escape" && open) {
        setOpen(false);
        trigger.current?.focus();
        return;
      }
      const vertical = open && ["ArrowDown", "ArrowUp", "Home", "End"].includes(e.key);
      if (!vertical && !["ArrowLeft", "ArrowRight", "Home", "End"].includes(e.key)) return;
      e.preventDefault();
      const buttons = Array.from(root.current!.querySelectorAll<HTMLButtonElement>(vertical ? ".more-list button" : ".nav-item"));
      const index = buttons.indexOf(e.target as HTMLButtonElement);
      const next = e.key === "Home" ? 0 : e.key === "End" ? buttons.length - 1 :
        (index + (["ArrowLeft", "ArrowUp"].includes(e.key) ? -1 : 1) + buttons.length) % buttons.length;
      buttons[next].focus();
      if (!vertical && next < shown.length) { setOpen(false); onChange(shown[next]); }
    }}>
      <div role="tablist" aria-label="Match sections" className="contents">
        {shown.map((tab, index) => {
          const Icon = icons[index];
          return <button key={tab} type="button" role="tab" aria-selected={active === tab}
            aria-controls="match-panel" className="nav-item" onClick={() => { setOpen(false); onChange(tab); }}>
            <Icon aria-hidden size={18} />{small && tab === "Fan Chat" ? "Chat" : tab}
            {tab === "Fan Chat" && unread > 0 && <span aria-label={`${unread} unread messages`} className="unread">{unread > 99 ? "99+" : unread}</span>}
          </button>;
        })}
      </div>
      <button type="button" className="nav-item" aria-expanded={open} aria-controls="match-more"
        aria-current={!shown.includes(active) ? "page" : undefined} ref={trigger}
        onClick={() => setOpen(!open)}
        onKeyDown={e => { if (e.key === "ArrowDown") { e.preventDefault(); setOpen(true); } }}>
        More<ChevronDown aria-hidden size={15} />
      </button>
      <div className="more-list" id="match-more" hidden={!open}>
        {more.map(tab => <button key={tab} type="button" aria-current={tab === active ? "page" : undefined}
          onClick={() => { onChange(tab); setOpen(false); trigger.current?.focus(); }}>
          {tab}
        </button>)}
      </div>
    </div>
  );
}
