<script lang="ts">
  import { getRuntime } from "./runtime.svelte";
  import { selectionLabel, sameSelection } from "./model-selection";
  import RouteFields from "./RouteFields.svelte";
  import PickerCombo from "../container-chat/shell/PickerCombo.svelte";
  import type { RouteSelection } from "../chat/chat-adapter";

  const runtime = getRuntime();
  const local = $derived(runtime.adapter.kind === "local");
  const native = $derived(!!runtime.adapter.modelsForProvider);
  const writable = $derived(local || (runtime.chatContext?.mode === "personal" && runtime.canSelectModel));
  let edited = $state.raw<RouteSelection>();
  const draft = $derived(edited ?? runtime.route);
  const providerId = $derived(draft.providerId);
  const providers = $derived(runtime.providers.map(p => ({ key: p.id, label: p.label, badge: p.badge, description: p.description })));
  const provider = $derived(runtime.providers.find(p => p.id === providerId));
  const models = $derived(provider?.models.map(m => ({ key: m.id, label: m.label })) ?? []);
  $effect(() => native ? runtime.observeProvider(providerId) : undefined);

  function select(value: RouteSelection) {
    const switched = value.providerId !== providerId;
    edited = value;
    if (!writable || switched || !value.modelId || sameSelection(value, runtime.route)) return;
    void runtime.applyRoute(value);
  }
</script>

{#if local || runtime.chatContext}
  <section data-chat-picker aria-label={local ? "Local model routing" : "Router model selection"}>
    {#if native}
      <PickerCombo label="Provider" description="Search providers" options={providers} value={providerId}
        disabled={runtime.routePending || !providers.length} choose={id => edited = { providerId: id, modelId: "" }} />
      {#key providerId}
        <PickerCombo label="Model" description="Choose a suggestion or enter a model ID" options={models}
          value={draft.modelId} allowText disabled={runtime.routePending || !provider}
          choose={id => edited = { providerId, modelId: id }} />
      {/key}
      <button type="button" disabled={!writable || runtime.routePending || !provider || !draft.modelId.trim()}
        onclick={() => void runtime.applyRoute(draft)}>Set model</button>
    {:else}
      <RouteFields providers={runtime.providers} {draft} setDraft={select} disabled={runtime.routePending} />
    {/if}
    {#if runtime.adapter.refreshProviders}
      <button type="button" disabled={runtime.catalogPending} onclick={() => void runtime.refreshProviders()}>
        {runtime.catalogPending ? "Refreshing…" : "Refresh models"}
      </button>
    {/if}
    {#if runtime.routeReadError}<p role="alert">{runtime.routeReadError}</p>{/if}
    <p><span>{runtime.routeConfirmed ? "Current model" : "Not applied"}</span>
      {runtime.routeConfirmed ? selectionLabel(runtime.route, runtime.providers) : ""}</p>
    <p role="status">
      {#if runtime.routePending}Setting {selectionLabel(runtime.routeAttempt ?? draft, runtime.providers)}
      {:else if local}Local selection · no network calls
      {:else if !writable}Read-only. Model changes require Personal mode and selection access.{/if}
    </p>
    {#if runtime.routeError}<p role="alert">Could not set {selectionLabel(runtime.routeAttempt ?? draft, runtime.providers)}: {runtime.routeError}</p>{/if}
    {#if runtime.catalogError}<p role="alert">Model catalog: {runtime.catalogError}</p>{/if}
    {#if !runtime.providers.length}<p>No provider is configured.</p>{/if}
  </section>
{/if}
