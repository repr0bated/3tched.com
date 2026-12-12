import { describe, expect, it, vi } from "vitest";
import type { DoorClient } from "../grpc/door";
import type { CatalogModel } from "./model-catalog";
import { currentControlPlaneModel, setControlPlaneModel } from "./control-plane-model";
import { PICKER_PLUGIN, PICKER_READ } from "./native-routing";

const model = {
  provider_id: "opencode.go_dashboard",
  model_id: "grok-4.7",
  available: true,
} as CatalogModel;

describe("control-plane model", () => {
  it("reads PickerSelection and does not patch another agent's alias", async () => {
    const call = vi.fn().mockResolvedValue({
      result: { mode: "control_plane", provider: "opencode.go_dashboard", model: "grok-4.7" },
    });
    const client = { call } as unknown as DoorClient;
    await expect(currentControlPlaneModel(client, [model])).resolves.toEqual({
      providerId: "opencode.go_dashboard",
      modelId: "grok-4.7",
    });
    expect(call).toHaveBeenCalledExactlyOnceWith(
      PICKER_PLUGIN, "PickerSelection", { mode: "control_plane" }, PICKER_READ,
    );
    const elevate = vi.fn();
    await expect(setControlPlaneModel(
      client,
      { providerId: "opencode.go_dashboard", modelId: "grok-4.7" },
      [model],
      elevate,
    )).rejects.toThrow("threetched CLI");
    expect(elevate).not.toHaveBeenCalled();
    expect(call).toHaveBeenCalledTimes(1);
    expect(JSON.stringify(call.mock.calls)).not.toMatch(/config_patch|chat_router|providers\./);
  });
});
