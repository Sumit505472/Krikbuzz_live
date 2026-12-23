import { useId, type KeyboardEvent } from "react";

const tabs = ["Live", "Predictions", "Leaderboard", "Commentary", "Match Info", "Scorecard"] as const;
export type Tab = typeof tabs[number];

export function MatchTabs({ active, onChange }: { active: Tab; onChange: (tab: Tab) => void }) {
  const label = useId();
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
    <div className="flex min-w-0 gap-4 overflow-x-auto border-b border-line [scrollbar-width:none] sm:gap-5 xl:gap-7" role="tablist" aria-label="Match sections">
      {tabs.map((tab, index) => (
        <button key={tab} type="button" role="tab" id={`${label}-${index}`} aria-selected={active === tab}
          aria-controls="match-panel" tabIndex={active === tab ? 0 : -1}
          className="min-h-12 shrink-0 border-b-[3px] border-transparent px-1 text-[13px] font-semibold whitespace-nowrap text-muted transition-colors hover:text-white aria-selected:border-primary aria-selected:text-green-400 sm:text-sm xl:text-[15px]"
          onKeyDown={(event) => handleKey(event, index)} onClick={() => onChange(tab)}>
          {tab}
        </button>
      ))}
    </div>
  );
}
