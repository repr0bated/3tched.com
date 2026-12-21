<script lang="ts">
  import { onMount } from 'svelte';
  import { get } from 'svelte/store';
  import { getDesktopSession } from '../app/session';

  const current = getDesktopSession();
  const description = get(current()?.desktopSurface)?.description ?? 'Desktop';
  let surface = $state<HTMLCanvasElement>();
  let note = $state('Opening the desktop');

  onMount(() => {
    const link = get(current()?.desktopLink);
    if (!surface || !link) return;
    return link.attach(surface, (next) => { note = next; });
  });
</script>

<section class="frame" aria-label={description}>
  <canvas bind:this={surface}></canvas>
  <p role="status">{note}</p>
</section>

<style>
  .frame {
    position: relative;
    width: 100%;
    height: 100%;
    background: var(--ink);
  }
  canvas {
    display: block;
    width: 100%;
    height: 100%;
    object-fit: cover;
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
