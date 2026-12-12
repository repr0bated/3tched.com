import { describe, expect, it, vi } from "vitest";
import type { DoorClient } from "../grpc/door";
import { listCatalog, listProviderModels, refreshCatalog } from "./model-catalog";
import { PICKER_PLUGIN, PICKER_READ } from "./native-routing";

const options = {
  modes: [{ id: "personal", label: "Personal" }],
  providers: [{ ref: "opencode.go_dashboard", label: "Go dashboard", models: ["grok-4.7", "grok-3"] }],
};

function clientWith(call: unknown) {
  return { call } as unknown as DoorClient;
}

describe("picker catalog", () => {
  it("lists only the profiles and model ids PickerOptions returned", async () => {
    const call = vi.fn().mockResolvedValue({ result: options });
    const listed = await listCatalog(clientWith(call));
    expect(call).toHaveBeenCalledExactlyOnceWith(PICKER_PLUGIN, "PickerOptions", {}, PICKER_READ);
    expect(listed.providers.map((provider) => provider.provider_id)).toEqual(["opencode.go_dashboard"]);
    expect(listed.models.map((model) => model.model_id)).toEqual(["grok-4.7", "grok-3"]);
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

  it("filters one profile's model ids from the same options list", async () => {
    const call = vi.fn().mockResolvedValue({ result: options });
    await expect(listProviderModels(clientWith(call), "opencode.go_dashboard")).resolves.toEqual([
      expect.objectContaining({ provider_id: "opencode.go_dashboard", model_id: "grok-4.7", available: true }),
      expect.objectContaining({ provider_id: "opencode.go_dashboard", model_id: "grok-3", available: true }),
    ]);
    await expect(listProviderModels(clientWith(call), "opencode.other")).resolves.toEqual([]);
  });
});
