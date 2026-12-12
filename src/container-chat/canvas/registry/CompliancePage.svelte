<script lang="ts">
  import type { BaseComponentProps } from '@json-render/svelte';
  import CompliancePanel from '../../../svelte/CompliancePanel.svelte';
  import '../../../workbench/workbench.css';
  let { props: _props }: BaseComponentProps<Record<string, never>> = $props();
</script>

<main class="compliance-page" aria-label="Compliance workspace">
  <CompliancePanel />
</main>

<style>
  .compliance-page {
    max-width: 72rem;
    margin: 0 auto;
    padding: 1.5rem;
  }
</style>
