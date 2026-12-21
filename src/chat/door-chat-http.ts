import { DefaultChatTransport, type UIMessage, type UIMessageChunk } from "ai";
import { CHAT_MODES, type ChatMode } from "./chat-mode";

const HYPHENATED_UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

/** Seconds a turn may run: one minute up to six hours, as the sealed chat_sdk.Turn allows. */
export const TURN_SECONDS_MIN = 60;
export const TURN_SECONDS_MAX = 6 * 60 * 60;
export const TURN_SECONDS_DEFAULT = 15 * 60;

/**
 * Per-turn options the door passes to chat_sdk.Turn. Semantic (Qdrant/Voyage) search is
 * off unless asked for. Thread retention follows the admitted chat mode.
 */
export interface ChatTurnOptions {
  semantic_search: boolean;
  keep_memory?: boolean;
  max_seconds: number;
}

export const DEFAULT_TURN_OPTIONS: ChatTurnOptions = {
  semantic_search: false,
  max_seconds: TURN_SECONDS_DEFAULT,
};

export interface DoorChatTarget {
  api: string;
  mode: ChatMode;
  options?: ChatTurnOptions;
  headers?: () => Promise<Record<string, string>> | Record<string, string>;
}

/** Container door chat URL. The door origin has no path of its own. */
export function doorChatApi(origin: string): string {
  return `${origin.replace(/\/+$/, "")}/api/chat`;
}

export function chatTurnBody(
  id: string,
  messages: UIMessage[],
  mode: ChatMode,
  options: ChatTurnOptions = DEFAULT_TURN_OPTIONS,
): { id: string; messages: UIMessage[]; mode: ChatMode; options: ChatTurnOptions & { keep_memory: boolean } } {
  if (!HYPHENATED_UUID.test(id)) throw new Error("Chat id must be a hyphenated UUID.");
  if (!CHAT_MODES.some((entry) => entry.id === mode)) throw new Error("Chat mode must be a door mode id.");
  const { semantic_search, max_seconds } = options;
  if (typeof semantic_search !== "boolean") {
    throw new Error("Turn option semantic_search must be true or false.");
  }
  if (!Number.isInteger(max_seconds) || max_seconds < TURN_SECONDS_MIN || max_seconds > TURN_SECONDS_MAX) {
    throw new Error("Turn time must be whole seconds from one minute to six hours.");
  }
  const latest = messages.at(-1);
  if (latest?.role !== "user" || !latest.parts.some((part) => part.type === "text" && part.text.trim())) {
    throw new Error("The chat message had no text to send.");
  }
  const keep_memory = mode !== "ui_render" || options.keep_memory !== false;
  return { id, messages: [latest], mode, options: { semantic_search, keep_memory, max_seconds } };
}

/** One AI SDK transport. The posted JSON is only `{id, messages, mode, options}`. */
export function doorChatTransport(current: () => DoorChatTarget | Promise<DoorChatTarget>): DefaultChatTransport<UIMessage> {
  return new DefaultChatTransport({
    api: "/api/chat",
    credentials: "omit",
    prepareSendMessagesRequest: async ({ id, messages }) => {
      const target = await current();
      const body = chatTurnBody(id, messages, target.mode, target.options);
      const headers = target.headers ? await target.headers() : undefined;
      return {
        api: target.api,
        credentials: "omit",
        ...(headers ? { headers } : {}),
        body,
      };
    },
  });
}

/** Text plus the latest data-spec part from a UI message stream. */
export async function collectDoorChatReply(stream: ReadableStream<UIMessageChunk>): Promise<{ text: string; spec?: unknown }> {
  const reader = stream.getReader();
  let text = "";
  let spec: unknown;
  try {
    for (;;) {
      const { done, value } = await reader.read();
      if (done) break;
      if (value.type === "error") throw new Error(value.errorText);
      if (value.type === "text-delta") text += value.delta;
      if (value.type === "data-spec" && value.data && typeof value.data === "object" && !Array.isArray(value.data) && value.transient !== true) {
        spec = value.data;
      }
    }
  } finally {
    reader.releaseLock();
  }
  return spec === undefined ? { text } : { text, spec };
}
