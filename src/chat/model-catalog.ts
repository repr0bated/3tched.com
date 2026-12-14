import type { DoorClient } from "../grpc/door";
import type { ChatMode } from "./chat-mode";
import { loadPickerModels, loadPickerOptions, type PickerOptions } from "./native-routing";

export interface CatalogProvider {
  provider_id: string;
  /** Native ZeroClaw family ID, never a credential-bearing profile reference. */
  native_provider_id?: string | null;
  inference_url_prefix?: string | null;
  name?: string | null;
  configured: boolean;
  enabled: boolean;
  status: string;
  error?: string | null;
  control_plane_profiles: string[];
  auth?: string | null;
  endpoint?: string | null;
  sdk?: string | null;
}

export interface CatalogModel {
  provider_id: string;
  model_id: string;
  native_provider_id?: string | null;
  inference_url_prefix?: string | null;
  name?: string | null;
  available: boolean;
  context_length?: number | null;
  control_plane_profile?: string | null;
  recorded_profile?: string | null;
  auth?: string | null;
  endpoint?: string | null;
  sdk?: string | null;
}

/** The catalog after one picker read, including any error. */
export interface RefreshedCatalog {
  providers: CatalogProvider[];
  models: CatalogModel[];
  refreshError: string | null;
}

export function catalogFromPicker(options: PickerOptions): { providers: CatalogProvider[]; models: CatalogModel[] } {
  const providers: CatalogProvider[] = options.providers.map((provider) => ({
    provider_id: provider.ref,
    native_provider_id: provider.ref,
    name: provider.label,
    configured: true,
    enabled: true,
    status: "ok",
    control_plane_profiles: [],
  }));
  return { providers, models: [] };
}

/**
 * Re-read sealed picker options. This is not a profile refresh and it does
 * not create, copy, or edit a provider profile.
 */
export async function refreshCatalog(client: DoorClient, assertCurrent?: () => void): Promise<RefreshedCatalog> {
  assertCurrent?.();
  const listed = await listCatalog(client, { assertCurrent });
  return { ...listed, refreshError: null };
}

/** Read providers only. A model list belongs to a single provider and mode. */
export async function listCatalog(
  client: DoorClient,
  options?: { assertCurrent?: () => void },
): Promise<{ providers: CatalogProvider[]; models: CatalogModel[] }> {
  options?.assertCurrent?.();
  const picker = await loadPickerOptions(client);
  options?.assertCurrent?.();
  return catalogFromPicker(picker);
}

export async function listProviderModels(client: DoorClient, providerId: string, mode: ChatMode): Promise<CatalogModel[]> {
  const { models } = await loadPickerModels(client, mode, providerId);
  return models.map(({ id, available }) => ({
    provider_id: providerId,
    native_provider_id: providerId,
    model_id: id,
    name: id,
    available,
  }));
}
