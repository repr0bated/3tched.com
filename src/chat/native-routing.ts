import type { DoorClient } from "../grpc/door";
import type { ChatMode } from "./chat-mode";

/** Sealed threetched picker. Capabilities stay until the plugin is resealed. */
export const PICKER_PLUGIN = "threetched";
export const PICKER_READ = "cap.software.threetched.picker.read@v1";
export const PICKER_SELECT = "cap.software.threetched.picker.select@v1";

const PROFILE_REF = /^[a-z][a-z0-9_-]*\.[a-z][a-z0-9_-]*$/;

export interface PickerMode {
  id: ChatMode;
  label: string;
}

export interface PickerProvider {
  ref: string;
  label: string;
  models: string[];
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

function isProfileRef(value: unknown): value is string {
  return typeof value === "string" && PROFILE_REF.test(value);
}

function isModelId(value: unknown): value is string {
  return typeof value === "string" && value.length > 0 && value.trim() === value && !value.includes("\u0000");
}

/** Accept only the profiles and model ids the sealed options call returned. */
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
    if (!entry || typeof entry !== "object" || Array.isArray(entry) || !("ref" in entry) || !("label" in entry) || !("models" in entry)) {
      throw new Error("Picker options returned an invalid provider profile.");
    }
    if (!isProfileRef(entry.ref) || typeof entry.label !== "string" || !Array.isArray(entry.models) || seenRefs.has(entry.ref)) {
      throw new Error("Picker options returned an invalid provider profile.");
    }
    const models: string[] = [];
    const seenModels = new Set<string>();
    for (const model of entry.models) {
      if (!isModelId(model) || seenModels.has(model)) {
        throw new Error("Picker options returned an invalid model id.");
      }
      seenModels.add(model);
      models.push(model);
    }
    seenRefs.add(entry.ref);
    providers.push({ ref: entry.ref, label: entry.label, models });
  }
  return { modes, providers };
}

export function parsePickerChoice(result: unknown, mode: ChatMode): PickerChoice {
  if (!result || typeof result !== "object" || Array.isArray(result) || !("mode" in result) || !("provider" in result) || !("model" in result)) {
    throw new Error("Picker selection is unavailable.");
  }
  if (result.mode !== mode || !isProfileRef(result.provider) || !isModelId(result.model)) {
    throw new Error("Picker selection did not match the requested mode.");
  }
  return { mode, provider: result.provider, model: result.model };
}

export function choiceInOptions(choice: PickerChoice, options: PickerOptions): boolean {
  return options.modes.some((mode) => mode.id === choice.mode) &&
    options.providers.some((provider) => provider.ref === choice.provider && provider.models.includes(choice.model));
}

export async function loadPickerOptions(client: Pick<DoorClient, "call">): Promise<PickerOptions> {
  const { result } = await client.call(PICKER_PLUGIN, "PickerOptions", {}, PICKER_READ);
  return parsePickerOptions(result);
}

export async function loadPickerSelection(client: Pick<DoorClient, "call">, mode: ChatMode): Promise<PickerChoice> {
  if (!isChatMode(mode)) throw new Error("Chat mode must be a door mode id.");
  const { result } = await client.call(PICKER_PLUGIN, "PickerSelection", { mode }, PICKER_READ);
  return parsePickerChoice(result, mode);
}

/**
 * Commit one profile the latest options list already returned.
 * Never sends a providers.* path and never invents a profile.
 */
export async function commitPickerSelection(
  client: Pick<DoorClient, "call">,
  choice: PickerChoice,
  options: PickerOptions,
): Promise<PickerChoice> {
  if (!choiceInOptions(choice, options)) {
    throw new Error("That profile is not in the picker options.");
  }
  const { result } = await client.call(
    PICKER_PLUGIN,
    "PickerSelect",
    { mode: choice.mode, provider: choice.provider, model: choice.model },
    PICKER_SELECT,
  );
  const committed = parsePickerChoice(result, choice.mode);
  if (committed.provider !== choice.provider || committed.model !== choice.model || !choiceInOptions(committed, options)) {
    throw new Error("The picker committed a different profile than the one selected.");
  }
  return committed;
}
