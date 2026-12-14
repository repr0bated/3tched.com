import type { DoorClient } from "../grpc/door";
import { loadPickerModels, loadPickerOptions, type PickerOptions } from "./native-routing";

export interface CatalogProvider {
  provider_id: string;
  /** Native ZeroClaw family ID, never a credential-bearing profile reference. */
  native_provider_id?: string | null;
  inference_url_prefix?: string | null;
  name?: string | null;
  description?: string;
  badge?: string;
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
  canSelect: boolean;
  modes: PickerOptions["modes"];
  providers: CatalogProvider[];
  models: CatalogModel[];
  refreshError: string | null;
}

export function catalogFromPicker(options: PickerOptions): Omit<RefreshedCatalog, "refreshError"> {
  const providers: CatalogProvider[] = options.providers.map((provider) => ({
    provider_id: provider.key,
    native_provider_id: provider.key,
    name: provider.label,
    description: provider.description,
    badge: provider.badge,
    configured: provider.badge === "configured",
    enabled: true,
    status: provider.badge ?? "",
    control_plane_profiles: [],
  }));
  return { providers, models: [], canSelect: options.can_select, modes: options.modes };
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

/** Read providers only. Model suggestions are fetched for one provider at a time. */
export async function listCatalog(
  client: DoorClient,
  options?: { assertCurrent?: () => void },
): Promise<Omit<RefreshedCatalog, "refreshError">> {
  options?.assertCurrent?.();
  const picker = await loadPickerOptions(client);
  options?.assertCurrent?.();
  return catalogFromPicker(picker);
}

export async function listProviderModels(client: DoorClient, providerId: string): Promise<CatalogModel[]> {
  const { models } = await loadPickerModels(client, providerId);
  return models.map(id => ({
    provider_id: providerId,
    native_provider_id: providerId,
    model_id: id,
    name: id,
    available: true,
  }));
}
