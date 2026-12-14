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
  key: string;
  label: string;
  badge?: string;
  description?: string;
}

export interface PickerModels {
  provider: string;
  models: string[];
  live: boolean;
}

export interface PickerOptions {
  modes: PickerMode[];
  providers: PickerProvider[];
  help: string;
  can_select: boolean;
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
  return typeof value === "string" && value.length > 0 && value.trim() === value && !/[\u0000-\u001f\u007f]/.test(value);
}

/** Only native provider IDs are public. A configured family.alias is not a provider ID. */
export function parsePickerOptions(result: unknown): PickerOptions {
  if (!result || typeof result !== "object" || Array.isArray(result) || !("modes" in result) || !("providers" in result)) {
    throw new Error("Picker options are unavailable.");
  }
  if (!Array.isArray(result.modes) || !Array.isArray(result.providers) ||
      !("help" in result) || typeof result.help !== "string" ||
      !("can_select" in result) || typeof result.can_select !== "boolean") {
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
  const seenKeys = new Set<string>();
  for (const entry of result.providers) {
    if (!entry || typeof entry !== "object" || !isProviderId(entry.key) ||
        typeof entry.label !== "string" || !entry.label.trim() || seenKeys.has(entry.key) ||
        (entry.badge != null && typeof entry.badge !== "string") ||
        (entry.description != null && typeof entry.description !== "string")) {
      throw new Error("Picker options returned an invalid provider.");
    }
    seenKeys.add(entry.key);
    providers.push({ key: entry.key, label: entry.label, badge: entry.badge ?? undefined, description: entry.description ?? undefined });
  }
  return { modes, providers, help: result.help, can_select: result.can_select };
}

export function parsePickerModels(result: unknown, provider: string): PickerModels {
  if (!result || typeof result !== "object" || !("provider" in result) || result.provider !== provider ||
      !isProviderId(provider) || !("live" in result) || typeof result.live !== "boolean" ||
      !("models" in result) || !Array.isArray(result.models) || !result.models.every(isModelId)) {
    throw new Error("Model catalog did not match the requested provider.");
  }
  return { provider, models: result.models, live: result.live };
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

export function choiceInOptions(choice: PickerChoice, options: PickerOptions): boolean {
  return options.can_select && choice.mode === "personal" && isModelId(choice.model) &&
    options.modes.some((mode) => mode.id === choice.mode) &&
    options.providers.some((provider) => provider.key === choice.provider);
}

export async function loadPickerOptions(client: Pick<DoorClient, "call">): Promise<PickerOptions> {
  const { result } = await client.call(PICKER_PLUGIN, "PickerOptions", {}, PICKER_READ);
  return parsePickerOptions(result);
}

export async function loadPickerModels(client: Pick<DoorClient, "call">, provider: string): Promise<PickerModels> {
  if (!isProviderId(provider)) throw new Error("Invalid provider.");
  const { result } = await client.call(PICKER_PLUGIN, "PickerModels", { provider }, PICKER_READ);
  return parsePickerModels(result, provider);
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

/** Suggestions are not an allowlist. The bridge checks the committed mode and owned binding. */
export async function commitPickerSelection(
  client: Pick<DoorClient, "call">,
  choice: PickerChoice,
  options: PickerOptions,
): Promise<PickerChoice> {
  if (!choiceInOptions(choice, options)) {
    throw new Error("Model changes require an admitted provider and Personal selection access.");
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
