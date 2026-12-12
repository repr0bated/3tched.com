import type { DoorClient } from "../grpc/door";
import { loadPickerOptions, type PickerOptions } from "./native-routing";

export interface CatalogProvider {
  provider_id: string;
  /** Profile reference family.alias. This is the picker ref, not a config path. */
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
  const models: CatalogModel[] = options.providers.flatMap((provider) =>
    provider.models.map((model) => ({
      provider_id: provider.ref,
      model_id: model,
      native_provider_id: provider.ref,
      name: model,
      available: true,
    })),
  );
  return { providers, models };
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

/** Providers and model ids from PickerOptions. Nothing is offered that the call did not return. */
export async function listCatalog(
  client: DoorClient,
  options?: { models?: boolean; assertCurrent?: () => void },
): Promise<{ providers: CatalogProvider[]; models: CatalogModel[] }> {
  options?.assertCurrent?.();
  const picker = await loadPickerOptions(client);
  options?.assertCurrent?.();
  const listed = catalogFromPicker(picker);
  if (options?.models === false) return { providers: listed.providers, models: [] };
  return listed;
}

/** Model ids stored for one profile reference. */
export async function listProviderModels(client: DoorClient, providerId: string): Promise<CatalogModel[]> {
  const { models } = await listCatalog(client);
  return models.filter((model) => model.provider_id === providerId);
}
