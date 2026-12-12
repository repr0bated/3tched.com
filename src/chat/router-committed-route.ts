import { DoorError, type DoorClient } from "../grpc/door";
import type { RouteSelection } from "./chat-adapter";
import { getChatContext } from "./chat-mode";
import type { CatalogModel, CatalogProvider } from "./model-catalog";
import { isChatMode, loadPickerSelection } from "./native-routing";

/** Committed router selection with its binding confirmation. */
export interface CommittedCatalogRoute {
  selection: RouteSelection;
  bindingConfirmed: boolean;
}

interface ObservedRouterState {
  selected_provider?: string;
  selected_model?: string;
}

/** Native router family from a catalog provider row or model binding reference. */
export function nativeFamilyFromCatalog(
  provider: CatalogProvider,
  model?: CatalogModel,
): string | null {
  const reference = model?.native_provider_id ?? provider.native_provider_id;
  if (reference?.includes(".")) {
    const [family] = reference.split(".", 2);
    if (family) return family;
  }
  return provider.provider_id || null;
}

/**
 * Map authoritative D-Bus-projected router selection to one catalog row.
 * Fails closed when the observation does not identify a unique catalog model.
 */
export function mapObservedRouterToCatalog(
  observed: ObservedRouterState,
  providers: CatalogProvider[],
  models: CatalogModel[],
): RouteSelection | null {
  const family = observed.selected_provider?.trim();
  const modelId = observed.selected_model?.trim();
  if (!family || !modelId) return null;

  const candidates = models.filter(
    (row) =>
      row.available &&
      row.model_id === modelId &&
      providers.some(
        (provider) =>
          provider.provider_id === row.provider_id &&
          provider.configured &&
          provider.enabled,
      ),
  );
  if (!candidates.length) return null;

  const byFamily = candidates.filter((row) => {
    const provider = providers.find((entry) => entry.provider_id === row.provider_id);
    if (!provider) return false;
    const rowFamily = nativeFamilyFromCatalog(provider, row);
    return rowFamily === family || provider.provider_id === family;
  });

  const matches = byFamily.length > 0 ? byFamily : candidates;
  if (matches.length !== 1) return null;

  return { providerId: matches[0].provider_id, modelId: matches[0].model_id };
}

/**
 * Read the picker selection for the session's current mode.
 * A profile the options catalog did not return stays unselected.
 */
export async function loadCommittedCatalogRoute(
  client: DoorClient,
  providers: CatalogProvider[],
  models: CatalogModel[],
): Promise<{ selection: RouteSelection; bindingConfirmed: boolean } | null> {
  let mode: unknown;
  try {
    mode = (await getChatContext(client)).mode;
  } catch (error) {
    if (error instanceof DoorError && error.code === "PERMISSION_DENIED") return null;
    throw error;
  }
  if (!isChatMode(mode)) return null;
  let selected;
  try {
    selected = await loadPickerSelection(client, mode);
  } catch (error) {
    if (error instanceof DoorError && error.code === "PERMISSION_DENIED") return null;
    throw error;
  }
  const provider = providers.find((entry) => entry.provider_id === selected.provider && entry.configured && entry.enabled);
  const model = models.find((entry) => entry.provider_id === selected.provider && entry.model_id === selected.model && entry.available);
  if (!provider || !model) return null;
  return { selection: { providerId: selected.provider, modelId: selected.model }, bindingConfirmed: true };
}
