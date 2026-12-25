import { useId, type KeyboardEvent } from "react";
import { useAppSelector } from "../../app/hooks";
import { selectUnread } from "../../features/chat/chatSelectors";

const tabs = ["Live", "Fan Chat", "Predictions", "Leaderboard", "Commentary", "Match Info", "Scorecard", "Assistant", "Summary"] as const;
export type Tab = typeof tabs[number];

export function MatchTabs({ active, onChange }: { active: Tab; onChange: (tab: Tab) => void }) {
  const label = useId();
  const unread = useAppSelector(selectUnread);
  function handleKey(event: KeyboardEvent<HTMLButtonElement>, index: number) {
    let next: number;
    switch (event.key) {
      case "ArrowRight": next = (index + 1) % tabs.length; break;
      case "ArrowLeft": next = (index + tabs.length - 1) % tabs.length; break;
      case "Home": next = 0; break;
      case "End": next = tabs.length - 1; break;
      default: return;
    }
    event.preventDefault();
    onChange(tabs[next]);
    document.getElementById(`${label}-${next}`)?.focus();
  }

  return (
    <div className="flex min-w-0 gap-4 overflow-x-auto border-b border-line [scrollbar-width:none] xl:gap-5" role="tablist" aria-label="Match sections">
      {tabs.map((tab, index) => (
        <button key={tab} type="button" role="tab" id={`${label}-${index}`} aria-selected={active === tab}
          aria-controls="match-panel" tabIndex={active === tab ? 0 : -1}
          className="min-h-12 shrink-0 border-b-[3px] border-transparent px-1 text-[13px] font-semibold whitespace-nowrap text-muted transition-colors hover:text-white aria-selected:border-primary aria-selected:text-green-400 sm:text-sm xl:text-[15px]"
          onKeyDown={(event) => handleKey(event, index)} onClick={() => onChange(tab)}>
          {tab}
          {tab === "Fan Chat" && unread > 0 && (
            <span aria-label={`${unread} unread messages`} className="ml-1.5 inline-block min-w-5 rounded-full bg-primary px-1 text-center text-[11px] leading-5 font-bold text-page">
              {unread > 99 ? "99+" : unread}
            </span>
          )}
        </button>
      ))}
    </div>
  );
}
