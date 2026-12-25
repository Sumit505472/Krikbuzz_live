import { baseApi } from "./baseApi";
import { record } from "./validation";

export interface ChatMessage {
  id: string;
  matchId: string;
  user: { id: string; name: string };
  createdAt: string;
  text: string;
}

export interface ChatPage {
  messages: ChatMessage[];
  nextCursor: string | null;
  hasMore: boolean;
}

interface HistoryRequest {
  matchId: string;
  before?: string;
  connection: number;
}

const path = (id: string) => `matches/${encodeURIComponent(id)}/chat`;
const validId = (value: unknown): value is string =>
  typeof value === "string" && /^[\w.-]{1,128}$/.test(value) && !(value in Object.prototype);

function validMessage(value: unknown): value is Omit<ChatMessage, "matchId"> {
  return record(value) && validId(value.id) && record(value.user) && validId(value.user.id) &&
    typeof value.user.name === "string" && !!value.user.name.trim() && Object.keys(value.user).length === 2 &&
    typeof value.text === "string" && !!value.text.trim() && Array.from(value.text).length <= 500 &&
    !/[\p{Cc}\p{Cs}]/u.test(value.text) && typeof value.createdAt === "string" &&
    /^\d{4}-\d\d-\d\dT\d\d:\d\d:\d\d(?:\.\d{1,3})?Z$/.test(value.createdAt) &&
    Number.isFinite(Date.parse(value.createdAt));
}

export function readChatEvent(value: unknown, matchId: string): ChatMessage | undefined {
  if (!record(value) || value.type !== "chat_message" || value.matchId !== matchId ||
      Object.keys(value).length !== 3 || !validMessage(value.message) || Object.keys(value.message).length !== 4) return;
  return { ...value.message, matchId };
}

function isSaved(value: unknown, matchId: string): value is ChatMessage {
  return record(value) && value.matchId === matchId && validMessage(value) && Object.keys(value).length === 5;
}

function isPage(value: unknown, matchId: string): value is ChatPage {
  return record(value) && Array.isArray(value.messages) && value.messages.length <= 30 &&
    value.messages.every((row) => isSaved(row, matchId)) &&
    (value.hasMore === false && value.nextCursor === null ||
      value.hasMore === true && validId(value.nextCursor) && value.nextCursor === value.messages[0]?.id);
}

const invalid = { status: "CUSTOM_ERROR", error: "Invalid chat response" } as const;

export const chatApi = baseApi.injectEndpoints({
  endpoints: (build) => ({
    getChatHistory: build.query<ChatPage, HistoryRequest>({
      keepUnusedDataFor: 0,
      async queryFn({ matchId, before }, _api, _options, fetch) {
        const result = await fetch({ url: path(matchId), params: { limit: 30, before } });
        if (result.error) return { error: result.error };
        return isPage(result.data, matchId) ? { data: result.data } : { error: invalid };
      },
    }),
    sendChat: build.mutation<ChatMessage, { matchId: string; text: string }>({
      async queryFn({ matchId, text }, _api, _options, fetch) {
        const result = await fetch({ url: path(matchId), method: "POST", body: { text } });
        if (result.error) {
          if (result.error.status === 429) {
            const seconds = Number(result.meta?.response?.headers.get("Retry-After"));
            const delay = Number.isSafeInteger(seconds) && seconds > 0 ? seconds : 10;
            return { error: { status: 429, data: { retryAt: Date.now() + delay * 1000 } } };
          }
          return { error: result.error };
        }
        const data = result.data;
        return result.meta?.response?.status === 201 && record(data) && isSaved(data.message, matchId)
          ? { data: data.message } : { error: invalid };
      },
    }),
  }),
});

export const { useSendChatMutation } = chatApi;
