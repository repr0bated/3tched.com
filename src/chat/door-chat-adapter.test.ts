import { afterEach, describe, expect, it, vi } from "vitest";
import type { RpcOptions } from "@protobuf-ts/runtime-rpc";
import { Value } from "../grpc/gen/google/protobuf/struct";
import type { CallMethodRequest, CallMethodResponse } from "../grpc/gen/operation";
import { PluginServiceClient } from "../grpc/gen/operation.client";
import { connectDoorChatAdapter } from "./door-chat-adapter";
import { PICKER_READ, PICKER_SELECT } from "./native-routing";

const CONVERSATION = "22222222-2222-4222-8222-222222222222";
const removed = /^(chat_router|chat_response|model_registry)$/;

function envelope(method: string, result: unknown, pluginId = "threetched"): CallMethodResponse {
  return {
    success: true,
    result: Value.fromJson({
      success: true,
      event_id: 7,
      event_hash: `hash-${method}`,
      plugin_id: pluginId,
      method,
      result: result as never,
    }),
    eventId: "7",
    eventHash: `hash-${method}`,
  };
}

const pickerOptions = {
  modes: [
    { id: "personal", label: "Personal" },
    { id: "project", label: "Project" },
    { id: "control_plane", label: "Control plane" },
    { id: "accountability", label: "Accountability" },
    { id: "notebook_lm", label: "NotebookLM" },
    { id: "ui_render", label: "UI render" },
  ],
  providers: [{ key: "opencode", label: "OpenCode" }],
  help: "Provider list",
  can_select: true,
};

const context = {
  mode: "personal",
  session_id: "private-session-fixture",
  project_id: null,
  memory_namespace: "session/private-session-fixture/personal/main",
  read_only: false,
  effective_capabilities: [],
  allowed_agents: [],
  selected_agent: null,
};

function mockDoor(mode = "personal", canSelect = true) {
  const calls: Array<{ pluginId: string; methodName: string; capabilityId: string; args: unknown }> = [];
  vi.spyOn(PluginServiceClient.prototype, "callMethod").mockImplementation(
    (request: CallMethodRequest, options?: RpcOptions) => {
      const args = request.arguments[0] ? Value.toJson(request.arguments[0]) : {};
      calls.push({
        pluginId: request.pluginId,
        methodName: request.methodName,
        capabilityId: request.capabilityId,
        args,
      });
      if (request.pluginId === "project" && request.methodName === "get_context") {
        return Promise.resolve({ response: envelope("get_context", { ...context, mode }, "project"), headers: options?.meta }) as never;
      }
      if (request.pluginId === "threetched" && request.methodName === "PickerOptions") {
        return Promise.resolve({ response: envelope("PickerOptions", { ...pickerOptions, can_select: canSelect }) }) as never;
      }
      if (request.pluginId === "threetched" && request.methodName === "PickerModels") {
        return Promise.resolve({ response: envelope("PickerModels", {
          provider: "opencode", models: ["grok-4.7"], live: true,
        }) }) as never;
      }
      if (request.pluginId === "threetched" && request.methodName === "PickerSelection") {
        const mode = args && typeof args === "object" && "mode" in args && typeof args.mode === "string" ? args.mode : undefined;
        return Promise.resolve({ response: envelope("PickerSelection", {
          mode,
          provider: "opencode",
          model: "grok-4.7",
        }) }) as never;
      }
      if (request.pluginId === "threetched" && request.methodName === "PickerSelect") {
        return Promise.resolve({ response: envelope("PickerSelect", args) }) as never;
      }
      throw new Error(`unexpected method ${request.pluginId}.${request.methodName}`);
    },
  );
  return calls;
}

const config = {
  url: "https://10.0.0.2:8090",
  identity: { kind: "oia1" as const, assertion: "QUJDRA==" },
};

function sse() {
  return new Response(
    [
      `data: ${JSON.stringify({ type: "text-start", id: "t" })}\n\n`,
      `data: ${JSON.stringify({ type: "text-delta", id: "t", delta: "answer" })}\n\n`,
      `data: ${JSON.stringify({ type: "text-end", id: "t" })}\n\n`,
      `data: ${JSON.stringify({ type: "finish" })}\n\n`,
      "data: [DONE]\n\n",
    ].join(""),
    { status: 200, headers: { "content-type": "text/event-stream" } },
  );
}

afterEach(() => { vi.restoreAllMocks(); });

describe("door chat adapter", () => {
  it.each(["control_plane", "accountability", "notebook_lm", "ui_render", "project", "personal"])(
    "does not dispatch PickerSelect for a protected context or a missing grant (%s)", async mode => {
      const calls = mockDoor(mode, mode !== "personal");
      const adapter = await connectDoorChatAdapter(config);
      await expect(adapter.selectRoute({ providerId: "opencode", modelId: "typed" })).rejects.toThrow("Personal");
      expect(calls.some(call => call.methodName === "PickerSelect")).toBe(false);
    },
  );
  it("loads the picker and posts {id, messages, mode, options} without chat_router or chat_response", async () => {
    const calls = mockDoor();
    const fetch = vi.fn(async () => sse());
    const original = globalThis.fetch;
    globalThis.fetch = fetch as typeof fetch;
    try {
      const adapter = await connectDoorChatAdapter(config);
      expect(adapter.providers.map((provider) => provider.id)).toEqual(["opencode"]);
      expect(adapter.committedRoute).toEqual({ providerId: "opencode", modelId: "grok-4.7" });
      expect(adapter.routeInitiallyApplied).toBe(true);
      expect(calls.some(call => call.methodName === "PickerModels")).toBe(false);
      await expect(adapter.modelsForProvider!("opencode")).resolves.toMatchObject([{ id: "grok-4.7" }]);
      await expect(adapter.uiSurfaces.purposes()).resolves.toEqual({});
      await expect(adapter.selectRoute({ providerId: "opencode.other", modelId: "grok-4.7" })).rejects.toThrow("admitted provider");
      await expect(adapter.selectRoute({ providerId: "opencode", modelId: "grok-4.7" })).resolves.toEqual({
        providerId: "opencode",
        modelId: "grok-4.7",
      });
      const reply = await adapter.submit({
        id: CONVERSATION,
        message: "Hello",
        history: [],
        route: { providerId: "opencode", modelId: "grok-4.7" },
        mode: "project",
      });
      expect(reply.message.content).toContain("answer");
      await adapter.submit({
        id: CONVERSATION,
        message: "Again",
        history: [],
        route: { providerId: "opencode", modelId: "grok-4.7" },
        mode: "project",
      });
      await expect(adapter.controlPlane.set(
        { providerId: "opencode", modelId: "grok-4.7" },
        vi.fn(),
      )).rejects.toThrow("threetched CLI");
    } finally {
      globalThis.fetch = original;
    }

    expect(calls.map((call) => call.pluginId)).not.toEqual(expect.arrayContaining([expect.stringMatching(removed)]));
    expect(calls.some((call) => removed.test(call.pluginId) || /config_patch|start_conversation|submit_turn|get_turn_response|list_providers|list_models/.test(call.methodName))).toBe(false);
    expect(calls.filter((call) => call.methodName === "PickerOptions").every((call) => call.capabilityId === PICKER_READ)).toBe(true);
    expect(calls.filter((call) => call.methodName === "PickerSelection").every((call) => call.capabilityId === PICKER_READ)).toBe(true);
    expect(calls.filter(call => call.methodName === "PickerModels").map(call => call.args)).toEqual([{ provider: "opencode" }]);
    const selected = calls.filter((call) => call.methodName === "PickerSelect");
    expect(selected).toHaveLength(1);
    expect(selected[0]).toMatchObject({
      pluginId: "threetched",
      capabilityId: PICKER_SELECT,
      args: { mode: "personal", provider: "opencode", model: "grok-4.7" },
    });
    expect(JSON.stringify(calls)).not.toContain("providers.");

    expect(fetch).toHaveBeenCalledTimes(2);
    const [url] = fetch.mock.calls[0] as [string, RequestInit];
    expect(url).toBe("https://10.0.0.2:8090/api/chat");
    const bodies = fetch.mock.calls.map((call) => JSON.parse(String((call[1] as RequestInit).body)));
    expect(bodies.map((body) => body.id)).toEqual([CONVERSATION, CONVERSATION]);
    const body = bodies[0];
    expect(Object.keys(body).sort()).toEqual(["id", "messages", "mode", "options"]);
    expect(body.options).toEqual({ semantic_search: false, keep_memory: false, max_seconds: 900 });
    expect(body.mode).toBe("project");
    expect(body.messages).toEqual([
      expect.objectContaining({
        role: "user",
        parts: [{ type: "text", text: "Hello" }],
      }),
    ]);
  });
});
