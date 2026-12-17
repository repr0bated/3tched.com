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
  parsePickerOptions,
  parsePickerModels,
  type PickerOptions,
} from "./native-routing";

const options: PickerOptions = {
  modes: [
    { id: "personal", label: "Personal" },
    { id: "control_plane", label: "Control plane" },
  ],
  providers: [{ key: "opencode", label: "OpenCode", badge: "configured" }],
  can_select: true,
  help: "Choose a provider",
};
const listing = { provider: "opencode", live: true, models: ["grok-4.7", "other"] };

function client(result: unknown) {
  const call = vi.fn().mockResolvedValue({ result });
  return { call, client: { call } as unknown as DoorClient };
}

describe("threetched picker", () => {
  it("reads options and the current selection without a providers config path", async () => {
    const loaded = client(options);
    await expect(loadPickerOptions(loaded.client)).resolves.toEqual(options);
    expect(loaded.call).toHaveBeenCalledExactlyOnceWith(PICKER_PLUGIN, "PickerOptions", {}, PICKER_READ);
    const selected = client({ mode: "personal", provider: "opencode", model: "grok-4.7" });
    await expect(loadPickerSelection(selected.client, "personal")).resolves.toEqual({
      mode: "personal", provider: "opencode", model: "grok-4.7",
    });
    expect(selected.call).toHaveBeenCalledExactlyOnceWith(
      PICKER_PLUGIN, "PickerSelection", { mode: "personal" }, PICKER_READ,
    );
    expect(JSON.stringify(selected.call.mock.calls)).not.toContain("providers.");
  });

  it("rejects old agent aliases and mismatched catalog responses", () => {
    expect(() => parsePickerOptions({
      ...options, providers: [{ key: "opencode.go_accountability", label: "Go Accountability" }],
    })).toThrow("invalid provider");
    expect(() => parsePickerModels(listing, "other")).toThrow("did not match");
    expect(() => parsePickerModels({ ...listing, models: [{ id: "old" }] }, "opencode")).toThrow("did not match");
  });

  it("sends a typed ID for an admitted provider even when discovery has no suggestions", async () => {
    const offline = { provider: "opencode", live: false, models: [] };
    expect(parsePickerModels(offline, "opencode")).toEqual(offline);
    const { call, client: door } = client({ mode: "personal", provider: "opencode", model: "grok-4.7" });
    await expect(commitPickerSelection(door, {
      mode: "personal", provider: "opencode", model: "grok-4.7",
    }, options)).resolves.toEqual({ mode: "personal", provider: "opencode", model: "grok-4.7" });
    expect(call).toHaveBeenCalledExactlyOnceWith(
      PICKER_PLUGIN,
      "PickerSelect",
      { mode: "personal", provider: "opencode", model: "grok-4.7" },
      PICKER_SELECT,
    );
    expect(JSON.stringify(call.mock.calls[0][2])).not.toContain("providers.");
  });

  it("commits a model change in any admitted mode, not only Personal", async () => {
    const { call, client: door } = client({ mode: "control_plane", provider: "opencode", model: "grok-4.7" });
    await expect(commitPickerSelection(door, {
      mode: "control_plane", provider: "opencode", model: "grok-4.7",
    }, options)).resolves.toEqual({ mode: "control_plane", provider: "opencode", model: "grok-4.7" });
    expect(call).toHaveBeenCalledTimes(1);
  });

  it("refuses an alias, an empty ID, an unadmitted mode or a missing grant before writing", async () => {
    const { call, client: door } = client(options);
    const choice = { mode: "personal", provider: "opencode", model: "typed-id" } as const;
    await expect(commitPickerSelection(door, { ...choice, provider: "opencode.other" }, options)).rejects.toThrow("selection grant");
    await expect(commitPickerSelection(door, { ...choice, model: "" }, options)).rejects.toThrow("selection grant");
    await expect(commitPickerSelection(door, { ...choice, mode: "accountability" }, options)).rejects.toThrow("selection grant");
    await expect(commitPickerSelection(door, choice, { ...options, can_select: false })).rejects.toThrow("selection grant");
    expect(call).not.toHaveBeenCalled();
  });

  it("reads the control-plane selection and refuses to change that agent", async () => {
    const { call, client: door } = client({ mode: "control_plane", provider: "opencode", model: "grok-4.7" });
    const model = { provider_id: "opencode", model_id: "grok-4.7", available: true } as CatalogModel;
    await expect(currentControlPlaneModel(door, [model])).resolves.toEqual({
      providerId: "opencode", modelId: "grok-4.7",
    });
    expect(call).toHaveBeenCalledExactlyOnceWith(
      PICKER_PLUGIN, "PickerSelection", { mode: "control_plane" }, PICKER_READ,
    );
    const elevate = vi.fn();
    await expect(setControlPlaneModel(door, { providerId: "opencode", modelId: "grok-4.7" }, [model], elevate)).rejects.toThrow("threetched CLI");
    expect(elevate).not.toHaveBeenCalled();
    expect(call).toHaveBeenCalledTimes(1);
  });
});
