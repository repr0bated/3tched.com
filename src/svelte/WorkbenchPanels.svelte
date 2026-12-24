<script lang="ts">
  import { getRuntime } from "./runtime.svelte";
  import CompliancePanel from "./CompliancePanel.svelte";
  import ThreetchedPanel from "./ThreetchedPanel.svelte";
  import RoutingPanel from "../container-chat/shell/RoutingPanel.svelte";
  import { setRoutingReader } from "../container-chat/shell/routing";
  import type { DoorChatAdapter } from "../chat/door-chat-adapter";
  const runtime = getRuntime();
  setRoutingReader(() =>
    runtime.adapter.kind === "remote"
      ? (runtime.adapter as DoorChatAdapter).routing
      : null,
  );
</script>

<section
  class="workbench-feature-panel"
  aria-label="Compliance mappings and evidence"
  hidden={runtime.view !== "compliance"}
>
  <CompliancePanel />
</section>
{#if runtime.view === "threetched"}<ThreetchedPanel />{/if}
{#if runtime.view === "routing"}<RoutingPanel props={{}} />{/if}
