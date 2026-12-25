import { useEffect, useRef, useState, type ReactNode } from "react";
import { ErrorState } from "../common/ErrorState";
import { Header } from "./Header";

interface Props {
  scoreboard: ReactNode;
  tabs: ReactNode;
  sidebar: ReactNode;
  children: ReactNode;
  showMobileSidebar: boolean;
  chatOpen?: boolean;
}

export function MatchLayout({ scoreboard, tabs, sidebar, children, showMobileSidebar, chatOpen }: Props) {
  const hero = useRef<HTMLDivElement>(null);
  const layout = useRef<HTMLDivElement>(null);
  const [compact, setCompact] = useState(false);
  useEffect(() => {
    const viewport = window.visualViewport;
    if (!chatOpen || !viewport) return;
    const resize = () => layout.current?.style.setProperty("--chat-height", `${viewport.height}px`);
    resize();
    viewport.addEventListener("resize", resize);
    return () => viewport.removeEventListener("resize", resize);
  }, [chatOpen]);
  useEffect(() => {
    if (!hero.current || typeof IntersectionObserver === "undefined") return;
    const observer = new IntersectionObserver(([entry]) => {
      setCompact(!entry.isIntersecting && entry.boundingClientRect.bottom < 80);
    }, { rootMargin: "-60px 0px 0px 0px" });
    observer.observe(hero.current);
    return () => observer.disconnect();
  }, []);

  return (
    <div ref={layout} className={chatOpen ? "chat-view" : "contents"}>
      <Header compact={compact || !!chatOpen} />
      <main className={chatOpen ? "shell" : "shell pt-4 pb-14 sm:pt-6 lg:pt-8"}>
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
    </div>
  );
}
