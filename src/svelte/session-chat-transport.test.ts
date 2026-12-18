import { describe, expect, it, vi } from "vitest";
import type { ChatSession } from "./chat-session";
import { sessionChatTransport } from "./session-chat-transport";

describe("sessionChatTransport", () => {
  it("streams the reply without inventing a tool call or execution receipt", async () => {
    const session = {
      scopeKey: "scope",
      current: { error: null, messages: [{ role: "agent", content: "Actual reply" }] },
      submit: vi.fn().mockResolvedValue(undefined),
    } as unknown as ChatSession;
    const transport = sessionChatTransport(() => session);
    const stream = await transport.sendMessages({
      trigger: "submit-message",
      chatId: "chat",
      messageId: undefined,
      messages: [{ id: "user", role: "user", parts: [{ type: "text", text: "Hello" }] }],
      abortSignal: undefined,
    });
    const chunks = [];
    for await (const chunk of stream) chunks.push(chunk);
    expect(session.submit).toHaveBeenCalledWith("Hello");
    expect(chunks).toContainEqual({ type: "text-delta", id: "reply", delta: "Actual reply" });
    expect(chunks.some((chunk) => chunk.type.startsWith("tool-"))).toBe(false);
  });

  it("posts {id, messages, mode} to the door and does not submit a second transport", async () => {
    const session = {
      scopeKey: "scope",
      current: { error: null, messages: [] },
      submit: vi.fn(),
    } as unknown as ChatSession;
    const fetch = vi.fn(async () => new Response(
      `data: ${JSON.stringify({ type: "finish" })}\n\n`,
      { status: 200, headers: { "content-type": "text/event-stream" } },
    ));
    const original = globalThis.fetch;
    globalThis.fetch = fetch as typeof fetch;
    try {
      const conversation = "33333333-3333-4333-8333-333333333333";
      const transport = sessionChatTransport(() => session, () => ({
        api: "https://10.0.0.2:8090/api/chat",
        mode: "ui_render",
      }));
      const send = () => transport.sendMessages({
        trigger: "submit-message",
        chatId: conversation,
        messageId: undefined,
        messages: [{ id: "user", role: "user", parts: [{ type: "text", text: "Hello" }] }],
        abortSignal: undefined,
      });
      await send();
      await send();
    } finally {
      globalThis.fetch = original;
    }
    expect(session.submit).not.toHaveBeenCalled();
    const bodies = fetch.mock.calls.map((call) => JSON.parse(String((call[1] as RequestInit).body)));
    expect(bodies.map((body) => body.id)).toEqual([
      "33333333-3333-4333-8333-333333333333",
      "33333333-3333-4333-8333-333333333333",
    ]);
    const body = bodies[0];
    expect(Object.keys(body).sort()).toEqual(["id", "messages", "mode", "options"]);
    expect(body.options).toEqual({ semantic_search: false, keep_memory: false, max_seconds: 900 });
    expect(body.mode).toBe("ui_render");
    expect(body.messages.at(-1).parts).toEqual([{ type: "text", text: "Hello" }]);
    expect(fetch.mock.calls[0][0]).toBe("https://10.0.0.2:8090/api/chat");
  });
});
