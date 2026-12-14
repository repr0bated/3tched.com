import { describe, expect, it, vi } from "vitest";
import type { DoorClient } from "../grpc/door";
import { listCatalog, listProviderModels, refreshCatalog } from "./model-catalog";
import { PICKER_PLUGIN, PICKER_READ } from "./native-routing";

const options = {
  modes: [{ id: "personal", label: "Personal" }],
  providers: [{ ref: "opencode", label: "OpenCode" }],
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

  it("loads the requested provider's models and preserves unavailable entries", async () => {
    const args = { mode: "personal", provider: "opencode" };
    const call = vi.fn().mockResolvedValue({ result: {
      ...args, models: [{ id: "grok-4.7", available: true }, { id: "grok-3", available: false }],
    } });
    await expect(listProviderModels(clientWith(call), "opencode", "personal")).resolves.toEqual([
      expect.objectContaining({ provider_id: "opencode", model_id: "grok-4.7", available: true }),
      expect.objectContaining({ provider_id: "opencode", model_id: "grok-3", available: false }),
    ]);
    expect(call).toHaveBeenCalledExactlyOnceWith(PICKER_PLUGIN, "PickerModels", args, PICKER_READ);
  });
});
