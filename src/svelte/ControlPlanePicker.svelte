<script lang="ts">
  import { onMount, untrack } from "svelte";
  import { getRuntime } from "./runtime.svelte";
  import type { DoorChatAdapter } from "../chat/door-chat-adapter";
  import type { RouteSelection } from "../chat/chat-adapter";
  import {
    catalogDraft,
    selectionLabel,
    sameSelection,
  } from "./model-selection";
  import RouteFields from "./RouteFields.svelte";
  const runtime = getRuntime(),
    adapter = runtime.adapter as DoorChatAdapter,
    control = adapter.controlPlane;
  let alive = true;
  let current = $state.raw<RouteSelection | null>(null),
    edited = $state(false),
    selection = $state.raw(untrack(() => runtime.route));
  let loading = $state(!!control),
    pending = $state(false),
    unconfirmed = $state(false),
    accepted = $state(false),
    error = $state<string | null>(null),
    attempt = $state.raw<RouteSelection | null>(null);
  let draft = $derived(
    adapter.modelsForProvider ? (edited ? selection : current ?? selection)
      : catalogDraft(runtime.providers, edited ? selection : current, selection),
  );
  let currentInCatalog = $derived(
    current &&
      runtime.providers
        .find((p) => p.id === current?.providerId)
        ?.models.some((m) => m.id === current?.modelId),
  );
  const label = (route: RouteSelection) =>
    selectionLabel(route, runtime.providers);
  async function read() {
    if (!control || !alive) return;
    loading = true;
    error = null;
    try {
      const [value] = await Promise.all([control.current(), control.access()]);
      if (alive) {
        current = value;
        unconfirmed = false;
        accepted = false;
        attempt = null;
      }
    } catch (e) {
      if (alive)
        error =
          e instanceof Error
            ? e.message
            : "Control Plane current model lookup failed.";
    } finally {
      if (alive) loading = false;
    }
  }
  onMount(() => {
    void read();
    return () => {
      alive = false;
    };
  });
  function queueApply(value: RouteSelection) {
    const providerSwitched = value.providerId !== draft.providerId;
    selection = value;
    edited = true;
    const offered = runtime.providers
      .find((provider) => provider.id === value.providerId)
      ?.models.some((model) => model.id === value.modelId && model.available !== false) ?? false;
    if (providerSwitched || !offered) return;
    if (current && sameSelection(current, value)) return;
    attempt = value;
    error = "The owner changes that agent with the threetched CLI.";
  }

  async function reload() {
    loading = !!control;
    await runtime.refreshProviders();
    if (alive) await read();
  }
</script>

<RouteFields
  providers={runtime.providers}
  draft={edited ? selection : draft}
  setDraft={queueApply}
  disabled={loading || pending}
/>
<div class="route-catalog model-picker__actions">
  <button
    disabled={loading || pending || runtime.catalogPending}
    onclick={() => void reload()}
    >{runtime.catalogPending ? "Refreshing…" : "Refresh models"}</button
  >
</div>
<div class="model-picker__state">
  <p class="model-picker__current">
    <span>Current model</span>{!control
      ? "Unavailable through this identity's adapter"
      : loading
        ? "Reading current model…"
        : unconfirmed
          ? "Unconfirmed · refresh to read current model"
          : current
            ? label(current)
            : "Current model was not returned"}
  </p>
  <p class="route-status" role="status" aria-live="polite">
    {!control
      ? "Control Plane model selection is unavailable through this identity's adapter."
      : pending
        ? `Setting ${label(attempt ?? draft)}`
        : unconfirmed && attempt
          ? `${accepted ? "Change sent" : "Change outcome unknown"} for ${label(attempt)}; current model unconfirmed. Refresh before selecting another model.`
          : loading
            ? "Reading the current Control Plane model."
              : "The owner changes that agent with the threetched CLI."}
  </p>
  {#if error}<p class="route-status route-status--error" role="alert">
      {attempt
        ? unconfirmed
          ? `${accepted ? "Change sent" : "Change outcome unknown"} for ${label(attempt)}; current model unconfirmed: `
          : accepted
            ? `Change sent for ${label(attempt)}; readback differs: `
            : `Could not set ${label(attempt)}: `
        : "Control Plane model: "}{error}
    </p>{/if}
  {#if current && !currentInCatalog && !loading && !unconfirmed}<p
      class="route-status"
    >
      Current route is not in the shared catalog. The owner changes that agent
      with the threetched CLI.
    </p>{/if}
  {#if runtime.catalogError}<p role="alert">
      Model catalog: {runtime.catalogError}
    </p>{/if}
  {#if !runtime.providers.length}<p>No provider is configured.</p>{/if}
</div>
