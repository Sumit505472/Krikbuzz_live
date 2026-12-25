import { memo } from "react";
import type { ChatMessage as Message } from "../../services/chatApi";

const time = new Intl.DateTimeFormat(undefined, { hour: "numeric", minute: "2-digit" });
const colors = [
  "bg-blue-400/15 text-blue-200", "bg-amber-400/15 text-amber-200",
  "bg-violet-400/15 text-violet-200", "bg-cyan-400/15 text-cyan-200",
];

export const ChatMessage = memo(function ChatMessage({ message, mine }: { message: Message; mine: boolean }) {
  const { user, createdAt, text } = message;
  const words = user.name.trim().split(/\s+/);
  const initials = [words[0], ...(words.length > 1 ? [words.at(-1)!] : [])]
    .map((word) => Array.from(word)[0]).join("").toLocaleUpperCase();
  const color = mine ? "bg-green-400/15 text-green-300" : colors[user.id.charCodeAt(user.id.length - 1) % colors.length];
  const date = new Date(createdAt);
  return (
    <li data-message-id={message.id} className={`flex items-start gap-2.5 sm:gap-3 ${mine ? "flex-row-reverse" : ""}`}>
      <span aria-hidden="true" className={`grid size-8 shrink-0 place-items-center rounded-full text-xs font-bold sm:size-9 ${color}`}>{initials}</span>
      <div className={`min-w-0 max-w-[82%] rounded-2xl px-3 py-2 sm:px-4 sm:py-2.5 ${mine
        ? "rounded-tr-sm border border-green-400/20 bg-green-400/10" : "rounded-tl-sm bg-elevated"}`}>
        <div className="mb-1 flex flex-wrap items-baseline gap-x-2 gap-y-0.5">
          <bdi className={`text-xs font-semibold wrap-anywhere sm:text-[13px] ${mine ? "text-green-300" : "text-slate-200"}`}>
            {user.name}{mine && <span className="font-normal"> · You</span>}
          </bdi>
          <time className="ml-auto text-[11px] whitespace-nowrap text-muted" dateTime={createdAt} title={date.toLocaleString()}>{time.format(date)}</time>
        </div>
        <p dir="auto" className="text-sm leading-relaxed wrap-anywhere whitespace-pre-wrap text-slate-100">{text}</p>
      </div>
    </li>
  );
});
