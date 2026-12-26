import { useEffect, useState } from "react";

interface InstallEvent extends Event {
  prompt(): Promise<void>;
}

export function useInstall() {
  const [prompt, setPrompt] = useState<InstallEvent>();
  const [installed, setInstalled] = useState(() =>
    !!window.matchMedia?.("(display-mode: standalone)").matches ||
    !!(navigator as Navigator & { standalone?: boolean }).standalone);
  useEffect(() => {
    const capture = (event: Event) => {
      event.preventDefault();
      setPrompt(event as InstallEvent);
    };
    const done = () => setInstalled(true);
    window.addEventListener("beforeinstallprompt", capture);
    window.addEventListener("appinstalled", done);
    return () => {
      window.removeEventListener("beforeinstallprompt", capture);
      window.removeEventListener("appinstalled", done);
    };
  }, []);

  async function install() {
    if (prompt) {
      setPrompt(undefined);
      try {
        await prompt.prompt();
        return;
      } catch {
        // An expired browser prompt can still be handled through the browser menu.
      }
    }
    window.alert("Open your browser menu and choose Install app or Add to Home Screen if available. On iPhone or iPad, use Safari’s Share menu and choose Add to Home Screen.");
  }

  return { install, available: !installed && (!!prompt || (import.meta.env.PROD && "serviceWorker" in navigator)) };
}
