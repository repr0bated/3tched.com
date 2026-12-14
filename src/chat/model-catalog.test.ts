import { describe, expect, it, vi } from "vitest";
import type { DoorClient } from "../grpc/door";
import { listCatalog, listProviderModels, refreshCatalog } from "./model-catalog";
import { PICKER_PLUGIN, PICKER_READ } from "./native-routing";

const options = {
  modes: [{ id: "personal", label: "Personal" }],
  providers: [{ key: "opencode", label: "OpenCode", badge: "needs setup" }],
  help: "Provider list",
  can_select: false,
};

function clientWith(call: unknown) {
  return { call } as unknown as DoorClient;
}

describe("picker catalog", () => {
  it("lists providers without prefetching models", async () => {
    const call = vi.fn().mockResolvedValue({ result: options });
    const listed = await listCatalog(clientWith(call));
    expect(call).toHaveBeenCalledExactlyOnceWith(PICKER_PLUGIN, "PickerOptions", {}, PICKER_READ);
    expect(listed.providers.map((provider) => provider.provider_id)).toEqual(["opencode"]);
    expect(listed.models).toEqual([]);
    expect(listed.canSelect).toBe(false);
    expect(listed.providers[0].configured).toBe(false);
    expect(JSON.stringify(call.mock.calls)).not.toContain("providers.");
  });

  it("refreshes by reading PickerOptions again", async () => {
    const call = vi.fn().mockResolvedValue({ result: options });
    const refreshed = await refreshCatalog(clientWith(call));
    expect(call).toHaveBeenCalledTimes(1);
    expect(call.mock.calls[0][1]).toBe("PickerOptions");
    expect(refreshed.refreshError).toBeNull();
    expect(refreshed.providers).toHaveLength(1);
  });

  it("loads the native suggestions for just the chosen provider, in gateway order", async () => {
    const args = { provider: "opencode" };
    const call = vi.fn().mockResolvedValue({ result: { ...args, models: ["grok-4.7", "grok-3"], live: true } });
    const suggestions = await listProviderModels(clientWith(call), "opencode");
    expect(suggestions.map(model => model.model_id)).toEqual(["grok-4.7", "grok-3"]);
    expect(call).toHaveBeenCalledExactlyOnceWith(PICKER_PLUGIN, "PickerModels", args, PICKER_READ);
  });
});
