import { useEffect, useRef, useState, type ReactNode } from "react";
import { ErrorState } from "../common/ErrorState";
import { Header } from "./Header";

interface Props {
  scoreboard: ReactNode;
  tabs: ReactNode;
  sidebar: ReactNode;
  children: ReactNode;
  showMobileSidebar: boolean;
}

export function MatchLayout({ scoreboard, tabs, sidebar, children, showMobileSidebar }: Props) {
  const hero = useRef<HTMLDivElement>(null);
  const [compact, setCompact] = useState(false);
  useEffect(() => {
    if (!hero.current || typeof IntersectionObserver === "undefined") return;
    const observer = new IntersectionObserver(([entry]) => {
      setCompact(!entry.isIntersecting && entry.boundingClientRect.bottom < 80);
    }, { rootMargin: "-60px 0px 0px 0px" });
    observer.observe(hero.current);
    return () => observer.disconnect();
  }, []);

  return (
    <>
      <Header compact={compact} />
      <main className="shell pt-4 pb-14 sm:pt-6 lg:pt-8">
        <ErrorState />
        <div className="match-layout">
          <div className="min-w-0" ref={hero}>{scoreboard}</div>
          {tabs}
          <aside aria-label="Live match statistics" className={`match-stats ${showMobileSidebar ? "grid" : "hidden lg:grid"}`}>
            {sidebar}
          </aside>
          {children}
        </div>
      </main>
    </>
  );
}
