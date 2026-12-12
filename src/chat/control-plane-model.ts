import type { DoorClient } from "../grpc/door";
import type { RouteSelection } from "./chat-adapter";
import type { CatalogModel } from "./model-catalog";
import type { Elevate } from "./elevation";
import { loadPickerSelection } from "./native-routing";

export type ControlPlaneModelAccess = "self" | "admin";

/** Read the control-plane picker selection. This does not change the agent. */
export async function currentControlPlaneModel(client: DoorClient, models: CatalogModel[], _own?: boolean): Promise<RouteSelection> {
  const selected = await loadPickerSelection(client, "control_plane");
  const matches = models.filter((model) => model.available && model.provider_id === selected.provider && model.model_id === selected.model);
  return { providerId: matches.length === 1 ? matches[0].provider_id : selected.provider, modelId: selected.model };
}

/**
 * The owner changes the control-plane agent with the threetched CLI.
 * PickerSelect refuses another agent's alias, so this does not select or patch.
 */
export async function setControlPlaneModel(
  _client: DoorClient,
  _selection: RouteSelection,
  _models: CatalogModel[],
  _elevate: Elevate,
): Promise<void> {
  throw new Error("The owner changes that agent with the threetched CLI.");
}

/** One-time sudo ticket for an exact protected call (elevation plugin). */
export async function authorizeTask(
  client: DoorClient,
  plugin: string,
  method: string,
  args: Record<string, unknown>,
  password: string,
): Promise<void> {
  await client.call("elevation", "authorize_task", { plugin, method, args, password }, "elevation.authorize");
}
