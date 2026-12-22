<script lang="ts" module>
  import { defineCatalog } from '@json-render/core';
  import { defineRegistry, JsonUIProvider, Renderer, schema } from '@json-render/svelte';
  import PickerControls from './PickerControls.svelte';
  import { pickerProps, setPickerDone, setPickerSession } from './picker';

  // Deliberately separate from the canvas and gallery registry: generated views
  // cannot mount this control or reach the host's session.
  const catalog = defineCatalog(schema, { components: {
    PickerControls: { props: pickerProps, description: 'With the selection grant, choose the provider and model for the current chat mode.' }
  }, actions: {} });
  const { registry } = defineRegistry(catalog, { components: { PickerControls } });
</script>

<script lang="ts">
  import type { Session } from '../app/session';
  import { readable } from 'svelte/store';
  let { session, ondone }: { session: Session | null; ondone?: () => void } = $props();
  const waiting = readable('Waiting for the sealed catalog…');
  const picker = $derived(session?.picker ?? waiting);
  setPickerSession(() => session!);
  setPickerDone(() => ondone?.());
</script>

{#if typeof $picker === 'string'}
  <p role="status">{$picker}</p>
{:else}
  {#key $picker}
    <JsonUIProvider>
      <Renderer {registry} spec={{ root: 'picker', elements: {
        picker: { type: 'PickerControls', props: { controls: $picker.controls } }
      } }} />
    </JsonUIProvider>
  {/key}
{/if}
