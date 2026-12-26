/// <reference types="vite-plugin-pwa/react" />
import { useRef, useState } from "react";
import { useRegisterSW } from "virtual:pwa-register/react";

export function UpdateNotice() {
  const requested = useRef(false);
  const activated = useRef(false);
  const [error, setError] = useState("");
  const { needRefresh: [waiting, setWaiting], updateServiceWorker } = useRegisterSW({
    onNeedReload: () => {
      // Another tab may have activated the update during an active match.
      activated.current = true;
      if (requested.current) window.location.reload();
    },
    onRegisterError: () => setError("Offline startup is unavailable in this browser."),
  });
  if (!waiting && !error) return null;
  return <aside className="fixed bottom-4 right-4 z-40 flex max-w-[calc(100%-2rem)] flex-wrap items-center gap-3 rounded-xl border border-line bg-panel px-4 py-2 text-sm shadow-xl">
    <span role="status">{error || "Krikbuzz Live update available"}</span>
    {waiting && <button className="min-h-11 font-bold text-primary" onClick={() => {
      if (activated.current) return window.location.reload();
      requested.current = true;
      void updateServiceWorker(true).catch(() => {
        requested.current = false;
        setError("Could not update. Retry when online.");
      });
    }}>Refresh app</button>}
    <button className="min-h-11 text-slate-300" onClick={() => { setWaiting(false); setError(""); }}>Dismiss</button>
  </aside>;
}
