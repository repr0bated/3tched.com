import { DefaultChatTransport, type UIMessage, type UIMessageChunk } from "ai";
import { CHAT_MODES, type ChatMode } from "./chat-mode";

const HYPHENATED_UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

export interface DoorChatTarget {
  api: string;
  mode: ChatMode;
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
): { id: string; messages: UIMessage[]; mode: ChatMode } {
  if (!HYPHENATED_UUID.test(id)) throw new Error("Chat id must be a hyphenated UUID.");
  if (!CHAT_MODES.some((entry) => entry.id === mode)) throw new Error("Chat mode must be a door mode id.");
  const latest = messages.at(-1);
  if (latest?.role !== "user" || !latest.parts.some((part) => part.type === "text" && part.text.trim())) {
    throw new Error("The chat message had no text to send.");
  }
  return { id, messages: [latest], mode };
}

/** One AI SDK transport. The posted JSON is only `{id, messages, mode}`. */
export function doorChatTransport(current: () => DoorChatTarget | Promise<DoorChatTarget>): DefaultChatTransport<UIMessage> {
  return new DefaultChatTransport({
    api: "/api/chat",
    credentials: "omit",
    prepareSendMessagesRequest: async ({ id, messages }) => {
      const target = await current();
      const body = chatTurnBody(id, messages, target.mode);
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
