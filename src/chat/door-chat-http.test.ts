import { describe, expect, it, vi } from "vitest";
import { DEFAULT_TURN_OPTIONS, chatTurnBody, collectDoorChatReply, doorChatApi, doorChatTransport } from "./door-chat-http";

const CONVERSATION = "11111111-1111-4111-8111-111111111111";

describe("door chat body", () => {
  it("honors an explicit memory opt-out only for UI Render", () => {
    const message = { id: "user", role: "user", parts: [{ type: "text", text: "Hello" }] } as const;
    const messages = [{ ...message, parts: [...message.parts] }];
    const off = { ...DEFAULT_TURN_OPTIONS, keep_memory: false };
    expect(chatTurnBody(CONVERSATION, messages, "personal", off).options.keep_memory).toBe(true);
    expect(chatTurnBody(CONVERSATION, messages, "ui_render").options.keep_memory).toBe(true);
    expect(chatTurnBody(CONVERSATION, messages, "ui_render", off).options.keep_memory).toBe(false);
  });
  it("posts the conversation id it was given and reuses it on the next send", async () => {
    const body = chatTurnBody(CONVERSATION, [
      { id: "earlier", role: "assistant", parts: [{ type: "text", text: "ignored" }] },
      { id: "user", role: "user", parts: [{ type: "text", text: "Hello" }] },
    ], "notebook_lm");
    expect(Object.keys(body).sort()).toEqual(["id", "messages", "mode", "options"]);
    expect(body.options).toEqual({ ...DEFAULT_TURN_OPTIONS, keep_memory: true });
    expect(body.mode).toBe("notebook_lm");
    expect(body.id).toBe(CONVERSATION);
    const fetch = vi.fn(async (_url: RequestInfo | URL, init?: RequestInit) => new Response(
      [
        `data: ${JSON.stringify({ type: "text-start", id: "t" })}\n\n`,
        `data: ${JSON.stringify({ type: "text-delta", id: "t", delta: "Hi" })}\n\n`,
        `data: ${JSON.stringify({ type: "data-spec", data: { root: "reply", elements: {} } })}\n\n`,
        `data: ${JSON.stringify({ type: "text-end", id: "t" })}\n\n`,
        `data: ${JSON.stringify({ type: "finish" })}\n\n`,
        "data: [DONE]\n\n",
      ].join(""),
      { status: 200, headers: { "content-type": "text/event-stream", "x-vercel-ai-ui-message-stream": "v1" } },
    ));
    const transport = doorChatTransport(() => ({
      api: doorChatApi("https://10.0.0.2:8090"),
      mode: "personal",
      options: { semantic_search: true, max_seconds: 6 * 60 * 60 },
      headers: () => ({ "x-oia1": "QUJDRA==" }),
    }));
    const send = () => transport.sendMessages({
      trigger: "submit-message",
      chatId: CONVERSATION,
      messages: [{ id: "user", role: "user", parts: [{ type: "text", text: "Hello" }] }],
      abortSignal: undefined,
    });
    const original = globalThis.fetch;
    globalThis.fetch = fetch as typeof fetch;
    try {
      const stream = await send();
      await expect(collectDoorChatReply(stream)).resolves.toEqual({
        text: "Hi",
        spec: { root: "reply", elements: {} },
      });
      await collectDoorChatReply(await send());
    } finally {
      globalThis.fetch = original;
    }
    expect(fetch).toHaveBeenCalledTimes(2);
    expect(fetch.mock.calls[0][0]).toBe("https://10.0.0.2:8090/api/chat");
    const posted = fetch.mock.calls.map((call) => JSON.parse(String((call[1] as RequestInit).body)));
    expect(posted.map((body) => body.id)).toEqual([CONVERSATION, CONVERSATION]);
    expect(Object.keys(posted[0]).sort()).toEqual(["id", "messages", "mode", "options"]);
    expect(posted[0].options).toEqual({ semantic_search: true, keep_memory: true, max_seconds: 21600 });
    expect(posted[0].mode).toBe("personal");
    expect(posted[0].messages.at(-1).parts).toEqual([{ type: "text", text: "Hello" }]);
    expect(new Headers((fetch.mock.calls[0][1] as RequestInit).headers).get("content-type")).toContain("application/json");
  });

  it("rejects a conversation id that is not a hyphenated UUID before fetch", async () => {
    const fetch = vi.fn();
    const transport = doorChatTransport(() => ({
      api: doorChatApi("https://10.0.0.2:8090"),
      mode: "personal",
    }));
    const original = globalThis.fetch;
    globalThis.fetch = fetch as typeof fetch;
    try {
      await expect(transport.sendMessages({
        trigger: "submit-message",
        chatId: "not-a-uuid",
        messages: [{ id: "user", role: "user", parts: [{ type: "text", text: "Hello" }] }],
        abortSignal: undefined,
      })).rejects.toThrow("hyphenated UUID");
    } finally {
      globalThis.fetch = original;
    }
    expect(fetch).not.toHaveBeenCalled();
  });

  it("refuses an empty last user text before posting", () => {
    expect(() => chatTurnBody(CONVERSATION, [
      { id: "user", role: "user", parts: [{ type: "text", text: "   " }] },
    ], "personal")).toThrow("no text");
  });

  it("refuses a turn time outside one minute to six hours before posting", () => {
    const ask = [{ id: "user", role: "user" as const, parts: [{ type: "text" as const, text: "Hello" }] }];
    for (const max_seconds of [59, 21601, 90.5]) {
      expect(() => chatTurnBody(CONVERSATION, ask, "personal", { ...DEFAULT_TURN_OPTIONS, max_seconds }))
        .toThrow("six hours");
    }
    expect(chatTurnBody(CONVERSATION, ask, "personal", { ...DEFAULT_TURN_OPTIONS, max_seconds: 21600 }).options.max_seconds)
      .toBe(21600);
  });
});
