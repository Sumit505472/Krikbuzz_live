import { ChatInput } from "./ChatInput";
import { ChatMessageList } from "./ChatMessageList";
import { ChatStatus } from "./ChatStatus";

export function ChatPanel() {
  return (
    <section className="panel flex h-full min-h-0 flex-col overflow-hidden" aria-label="Fan Chat">
      <ChatStatus />
      <ChatMessageList />
      <ChatInput />
    </section>
  );
}
