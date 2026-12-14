import type { DoorClient } from "../grpc/door";
import type { ChatMode } from "./chat-mode";

/** Sealed threetched picker. Capabilities stay until the plugin is resealed. */
export const PICKER_PLUGIN = "threetched";
export const PICKER_READ = "cap.software.threetched.picker.read@v1";
export const PICKER_SELECT = "cap.software.threetched.picker.select@v1";

const PROVIDER_ID = /^[a-z][a-z0-9_-]*$/;

export interface PickerMode {
  id: ChatMode;
  label: string;
}

export interface PickerProvider {
  ref: string;
  label: string;
}

export interface PickerModels {
  mode: ChatMode;
  provider: string;
  models: { id: string; available: boolean }[];
}

export interface PickerOptions {
  modes: PickerMode[];
  providers: PickerProvider[];
}

export interface PickerChoice {
  mode: ChatMode;
  provider: string;
  model: string;
}

export function isChatMode(value: unknown): value is ChatMode {
  return value === "personal" || value === "project" || value === "control_plane" ||
    value === "accountability" || value === "notebook_lm" || value === "ui_render";
}

function isProviderId(value: unknown): value is string {
  return typeof value === "string" && PROVIDER_ID.test(value);
}

function isModelId(value: unknown): value is string {
  return typeof value === "string" && value.length > 0 && value.trim() === value && !value.includes("\u0000");
}

/** Only native provider IDs are public. A configured family.alias is not a provider ID. */
export function parsePickerOptions(result: unknown): PickerOptions {
  if (!result || typeof result !== "object" || Array.isArray(result) || !("modes" in result) || !("providers" in result)) {
    throw new Error("Picker options are unavailable.");
  }
  if (!Array.isArray(result.modes) || !Array.isArray(result.providers)) {
    throw new Error("Picker options are unavailable.");
  }
  const modes: PickerMode[] = [];
  const seenModes = new Set<string>();
  for (const entry of result.modes) {
    if (!entry || typeof entry !== "object" || Array.isArray(entry) || !("id" in entry) || !("label" in entry)) {
      throw new Error("Picker options returned an unknown chat mode.");
    }
    if (!isChatMode(entry.id) || typeof entry.label !== "string" || seenModes.has(entry.id)) {
      throw new Error("Picker options returned an unknown chat mode.");
    }
    seenModes.add(entry.id);
    modes.push({ id: entry.id, label: entry.label });
  }
  const providers: PickerProvider[] = [];
  const seenRefs = new Set<string>();
  for (const entry of result.providers) {
    if (!entry || typeof entry !== "object" || !isProviderId(entry.ref) ||
        typeof entry.label !== "string" || !entry.label.trim() || seenRefs.has(entry.ref)) {
      throw new Error("Picker options returned an invalid provider.");
    }
    seenRefs.add(entry.ref);
    providers.push({ ref: entry.ref, label: entry.label });
  }
  return { modes, providers };
}

export function parsePickerModels(result: unknown, mode: ChatMode, provider: string): PickerModels {
  if (!result || typeof result !== "object" || !("mode" in result) || result.mode !== mode ||
      !("provider" in result) || result.provider !== provider || !isProviderId(provider) ||
      !("models" in result) || !Array.isArray(result.models)) {
    throw new Error("Model catalog did not match the requested mode and provider.");
  }
  const ids = new Set<string>();
  const models: PickerModels["models"] = [];
  for (const entry of result.models) {
    if (!entry || typeof entry !== "object" || !isModelId(entry.id) ||
        typeof entry.available !== "boolean" || ids.has(entry.id)) {
      throw new Error("Invalid model in provider catalog.");
    }
    ids.add(entry.id);
    models.push({ id: entry.id, available: entry.available });
  }
  return { mode, provider, models };
}

export function parsePickerChoice(result: unknown, mode: ChatMode): PickerChoice {
  if (!result || typeof result !== "object" || Array.isArray(result) || !("mode" in result) || !("provider" in result) || !("model" in result)) {
    throw new Error("Picker selection is unavailable.");
  }
  if (result.mode !== mode || !isProviderId(result.provider) || !isModelId(result.model)) {
    throw new Error("Picker selection did not match the requested mode.");
  }
  return { mode, provider: result.provider, model: result.model };
}

export function choiceInOptions(choice: PickerChoice, options: PickerOptions, listing: PickerModels): boolean {
  return listing.mode === choice.mode && listing.provider === choice.provider &&
    options.modes.some((mode) => mode.id === choice.mode) &&
    options.providers.some((provider) => provider.ref === choice.provider) &&
    listing.models.some((model) => model.id === choice.model && model.available);
}

export async function loadPickerOptions(client: Pick<DoorClient, "call">): Promise<PickerOptions> {
  const { result } = await client.call(PICKER_PLUGIN, "PickerOptions", {}, PICKER_READ);
  return parsePickerOptions(result);
}

export async function loadPickerModels(client: Pick<DoorClient, "call">, mode: ChatMode, provider: string): Promise<PickerModels> {
  if (!isChatMode(mode) || !isProviderId(provider)) throw new Error("Invalid mode or provider.");
  const { result } = await client.call(PICKER_PLUGIN, "PickerModels", { mode, provider }, PICKER_READ);
  return parsePickerModels(result, mode, provider);
}

export async function loadPickerSelection(client: Pick<DoorClient, "call">, mode: ChatMode): Promise<PickerChoice> {
  if (!isChatMode(mode)) throw new Error("Chat mode must be a door mode id.");
  const { result } = await client.call(PICKER_PLUGIN, "PickerSelection", { mode }, PICKER_READ);
  if (result && typeof result === "object" && "mode" in result && result.mode === mode &&
      "provider" in result && result.provider === "" && "model" in result && result.model === "") {
    return { mode, provider: "", model: "" };
  }
  return parsePickerChoice(result, mode);
}

/** Only a model offered for this exact mode and provider may be applied. */
export async function commitPickerSelection(
  client: Pick<DoorClient, "call">,
  choice: PickerChoice,
  options: PickerOptions,
  listing: PickerModels,
): Promise<PickerChoice> {
  if (!choiceInOptions(choice, options, listing)) {
    throw new Error("That model is not in the picker options.");
  }
  const { result } = await client.call(
    PICKER_PLUGIN,
    "PickerSelect",
    { mode: choice.mode, provider: choice.provider, model: choice.model },
    PICKER_SELECT,
  );
  const committed = parsePickerChoice(result, choice.mode);
  if (committed.provider !== choice.provider || committed.model !== choice.model) {
    throw new Error("The picker committed a different provider or model.");
  }
  return committed;
}
