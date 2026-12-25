import { MessagesSquare } from "lucide-react";

export function ChatEmptyState() {
  return (
    <div className="grid h-full place-content-center justify-items-center gap-2 px-4 text-center">
      <span className="mb-1 grid size-12 place-items-center rounded-2xl bg-primary/10 text-green-400">
        <MessagesSquare aria-hidden="true" size={24} />
      </span>
      <h3 className="font-semibold">Start the conversation</h3>
      <p className="max-w-64 text-sm text-muted">Be the first to share a thought about the match.</p>
    </div>
  );
}
