import { Clock3, LoaderCircle, Signal, SignalZero, WifiOff } from "lucide-react";
import { useAppSelector } from "../../app/hooks";
import { selectLastUpdate } from "../../features/match/matchSelectors";

const states = {
  LIVE: ["Connected", "text-green-400", Signal],
  SYNCING: ["Syncing", "text-blue-400", LoaderCircle],
  CONNECTING: ["Connecting", "text-blue-400", LoaderCircle],
  RECONNECTING: ["Reconnecting", "text-amber-400", LoaderCircle],
  OFFLINE: ["Offline", "text-amber-400", WifiOff],
  ERROR: ["Error", "text-red-400", SignalZero],
  DISCONNECTED: ["Disconnected", "text-muted", SignalZero],
} as const;

const formatTime = new Intl.DateTimeFormat(undefined, {
  hour: "2-digit", minute: "2-digit", second: "2-digit",
});

export function UpdatedTime() {
  const time = useAppSelector(selectLastUpdate);
  return time ? <time dateTime={new Date(time).toISOString()}>Updated {formatTime.format(time)}</time> : null;
}

export function ConnectionIndicator() {
  const status = useAppSelector((state) => state.connection.status);
  const updated = useAppSelector(selectLastUpdate);
  const [label, color, Icon] = states[status];
  return (
    <div className="flex items-center gap-5">
      {updated && (
        <span className="hidden items-center gap-2 border-r border-line pr-5 text-[13px] text-muted sm:flex">
          <Clock3 size={15} aria-hidden="true" /><UpdatedTime />
        </span>
      )}
      <span role="status" aria-label={label} title={label} className={`inline-flex items-center gap-1.5 text-xs font-semibold sm:gap-2 sm:text-sm ${color}`}>
        <Icon aria-hidden="true" size={18} strokeWidth={2.5}
          className={Icon === LoaderCircle ? "motion-safe:animate-spin" : ""} />
        <span className="hidden sm:inline">{label}</span>
      </span>
    </div>
  );
}
