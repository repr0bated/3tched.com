<script lang="ts">
  import type { Spec } from '@json-render/svelte';
  import Canvas from '../canvas/Canvas.svelte';
  import type { SealedComponent } from '../catalog/sealed-catalog';

  let { components = [] }: { components?: SealedComponent[] } = $props();
  const spec = {
    root: 'compliance-root',
    elements: {
      'compliance-root': { type: 'CompliancePage', props: {} },
    },
  } as unknown as Spec;
</script>

<Canvas {spec} {components} label="Compliance workspace" />
