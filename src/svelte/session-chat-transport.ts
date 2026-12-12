import type { ChatTransport, UIMessage } from "ai";
import { doorChatTransport, type DoorChatTarget } from "../chat/door-chat-http";
import type { ChatSession } from "./chat-session";

/** Door replies use DefaultChatTransport. Local preview still submits through the session. */
export function sessionChatTransport(
  current: () => ChatSession,
  door?: () => DoorChatTarget | null,
): ChatTransport<UIMessage> {
  const http = door
    ? doorChatTransport(() => {
        const target = door();
        if (!target) throw new Error("Choose a chat mode before sending.");
        return target;
      })
    : null;
  return {
    async sendMessages(options) {
      if (http && door?.()) return http.sendMessages(options);
      const session = current();
      const scope = session.scopeKey;
      const latestUser = options.messages.findLast((message) => message.role === "user");
      const text = latestUser ? latestUser.parts.flatMap((part) => (part.type === "text" ? [part.text] : [])).join("") : "";
      if (!text.trim()) throw new Error("The chat message had no text to send.");
      await session.submit(text);
      if (session.scopeKey !== scope) {
        const id = "reply";
        return new ReadableStream({
          start(controller) {
            controller.enqueue({ type: "start" });
            controller.enqueue({ type: "start-step" });
            controller.enqueue({ type: "text-start", id });
            controller.enqueue({ type: "text-delta", id, delta: "" });
            controller.enqueue({ type: "text-end", id });
            controller.enqueue({ type: "finish-step" });
            controller.enqueue({ type: "finish" });
            controller.close();
          },
        });
      }
      if (session.current.error) throw new Error(session.current.error);
      const reply = session.current.messages.findLast((message) => message.role === "agent");
      const id = "reply";
      return new ReadableStream({
        start(controller) {
          controller.enqueue({ type: "start" });
          controller.enqueue({ type: "start-step" });
          controller.enqueue({ type: "text-start", id });
          controller.enqueue({ type: "text-delta", id, delta: reply?.content ?? "" });
          controller.enqueue({ type: "text-end", id });
          controller.enqueue({ type: "finish-step" });
          controller.enqueue({ type: "finish" });
          controller.close();
        },
      });
    },
    async reconnectToStream(options) {
      if (http && door?.()) return http.reconnectToStream(options);
      return null;
    },
  };
}
