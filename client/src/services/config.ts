const development = import.meta.env.DEV;

export const apiUrl = import.meta.env.VITE_API_URL ||
  (development ? "http://localhost:5000/api" : "/api");

export function matchSocketUrl(matchId: string, since: number) {
  const path = import.meta.env.VITE_WS_URL || (development ? "ws://localhost:5000/ws" : "/ws");
  const url = new URL(path, window.location.origin);
  url.protocol = window.location.protocol === "https:" || ["https:", "wss:"].includes(url.protocol)
    ? "wss:" : "ws:";
  url.searchParams.set("matchId", matchId);
  url.searchParams.set("since", String(since));
  return url.href;
}
