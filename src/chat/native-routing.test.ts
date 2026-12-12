import { describe, expect, it, vi } from "vitest";
import type { DoorClient } from "../grpc/door";
import { currentControlPlaneModel, setControlPlaneModel } from "./control-plane-model";
import type { CatalogModel } from "./model-catalog";
import {
  PICKER_PLUGIN,
  PICKER_READ,
  PICKER_SELECT,
  commitPickerSelection,
  loadPickerOptions,
  loadPickerSelection,
  type PickerOptions,
} from "./native-routing";

const options: PickerOptions = {
  modes: [
    { id: "personal", label: "Personal" },
    { id: "control_plane", label: "Control plane" },
  ],
  providers: [{ ref: "opencode.go_dashboard", label: "Go dashboard", models: ["grok-4.7"] }],
};

function client(result: unknown) {
  const call = vi.fn().mockResolvedValue({ result });
  return { call, client: { call } as unknown as DoorClient };
}

describe("threetched picker", () => {
  it("reads options and the current selection without a providers config path", async () => {
    const loaded = client(options);
    await expect(loadPickerOptions(loaded.client)).resolves.toEqual(options);
    expect(loaded.call).toHaveBeenCalledExactlyOnceWith(PICKER_PLUGIN, "PickerOptions", {}, PICKER_READ);
    const selected = client({ mode: "personal", provider: "opencode.go_dashboard", model: "grok-4.7" });
    await expect(loadPickerSelection(selected.client, "personal")).resolves.toEqual({
      mode: "personal", provider: "opencode.go_dashboard", model: "grok-4.7",
    });
    expect(selected.call).toHaveBeenCalledExactlyOnceWith(
      PICKER_PLUGIN, "PickerSelection", { mode: "personal" }, PICKER_READ,
    );
    expect(JSON.stringify(selected.call.mock.calls)).not.toContain("providers.");
  });

  it("selects only a profile and model id the options list returned", async () => {
    const { call, client: door } = client({ mode: "personal", provider: "opencode.go_dashboard", model: "grok-4.7" });
    await expect(commitPickerSelection(door, {
      mode: "personal", provider: "opencode.go_dashboard", model: "grok-4.7",
    }, options)).resolves.toEqual({ mode: "personal", provider: "opencode.go_dashboard", model: "grok-4.7" });
    expect(call).toHaveBeenCalledExactlyOnceWith(
      PICKER_PLUGIN,
      "PickerSelect",
      { mode: "personal", provider: "opencode.go_dashboard", model: "grok-4.7" },
      PICKER_SELECT,
    );
    expect(JSON.stringify(call.mock.calls[0][2])).not.toContain("providers.");
  });

  it("does not offer or select a profile missing from the options list", async () => {
    const { call, client: door } = client(options);
    await expect(commitPickerSelection(door, {
      mode: "personal", provider: "opencode.other", model: "grok-4.7",
    }, options)).rejects.toThrow("not in the picker options");
    await expect(commitPickerSelection(door, {
      mode: "personal", provider: "opencode.go_dashboard", model: "other",
    }, options)).rejects.toThrow("not in the picker options");
    expect(call).not.toHaveBeenCalled();
  });

  it("reads the control-plane selection and refuses to change that agent", async () => {
    const { call, client: door } = client({ mode: "control_plane", provider: "opencode.go_dashboard", model: "grok-4.7" });
    const model = { provider_id: "opencode.go_dashboard", model_id: "grok-4.7", available: true } as CatalogModel;
    await expect(currentControlPlaneModel(door, [model])).resolves.toEqual({
      providerId: "opencode.go_dashboard", modelId: "grok-4.7",
    });
    expect(call).toHaveBeenCalledExactlyOnceWith(
      PICKER_PLUGIN, "PickerSelection", { mode: "control_plane" }, PICKER_READ,
    );
    const elevate = vi.fn();
    await expect(setControlPlaneModel(door, { providerId: "opencode.go_dashboard", modelId: "grok-4.7" }, [model], elevate)).rejects.toThrow("threetched CLI");
    expect(elevate).not.toHaveBeenCalled();
    expect(call).toHaveBeenCalledTimes(1);
  });
});
