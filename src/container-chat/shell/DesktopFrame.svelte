<script lang="ts">
  import { onMount } from 'svelte';
  import { get } from 'svelte/store';
  import { JsonUIProvider, Renderer, type Spec } from '@json-render/svelte';
  import { getDesktopSession } from '../app/session';
  import { setDesktopActionDispatcher } from '../desktop/action-context';
  import { xfceRegistry } from '../desktop/xfce-registry';

  const current = getDesktopSession();
  const description = get(current()?.desktopSurface)?.description ?? 'Desktop';
  let spec = $state<Spec | null>(null);
  let note = $state('Opening the desktop');

  setDesktopActionDispatcher((action, params) => {
    get(current()?.desktopLink)?.sendAction(action, params);
  });

  onMount(() => {
    const session = current();
    const link = get(session?.desktopLink);
    if (!link) return;
    return link.attachSpec(
      (nextSpec) => {
        spec = nextSpec;
        if (nextSpec) session?.noteDesktopFrame();
      },
      (nextNote) => { note = nextNote; }
    );
  });
</script>

<section class="frame" aria-label={description}>
  {#if spec && spec.root}
    <JsonUIProvider>
      <Renderer {spec} registry={xfceRegistry} />
    </JsonUIProvider>
  {:else}
    <p role="status">{note}</p>
  {/if}
</section>

<style>
  .frame {
    position: relative;
    width: 100%;
    height: 100%;
    background: var(--ink);
    overflow: hidden;
  }
  p {
    position: absolute;
    left: 0.5rem;
    top: 0.5rem;
    margin: 0;
    background: var(--ink);
    color: var(--paper);
    padding: .2rem .45rem;
  }
</style>
