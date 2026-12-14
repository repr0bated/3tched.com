import type { ProviderOption, RouteSelection } from "../chat/chat-adapter";
export function selectionLabel(
  selection: RouteSelection,
  providers: ProviderOption[],
) {
  const provider = providers.find((entry) => entry.id === selection.providerId);
  const model = provider?.models.find(
    (entry) => entry.id === selection.modelId,
  );
  return `${provider?.label ?? selection.providerId} / ${model?.label ?? selection.modelId}`;
}

export function sameSelection(
  left: RouteSelection | null,
  right: RouteSelection,
) {
  return (
    left?.providerId === right.providerId && left.modelId === right.modelId
  );
}
