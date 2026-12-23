<script lang="ts">
  import type { BaseComponentProps } from '@json-render/svelte';
  import { getDesktopActionDispatcher } from '../action-context';

  interface PixelViewportProps {
    windowId: string;
    width: number;
    height: number;
    imageUrl: string | null;
    capturedAt: string | null;
  }

  let { props }: BaseComponentProps<PixelViewportProps> = $props();
  const dispatch = getDesktopActionDispatcher();
</script>

<div class="pixel-viewport">
  <div class="vp-bar">
    <span>X11 {props.windowId} · {props.width}×{props.height}</span>
    <button
      type="button"
      onclick={() => dispatch('refreshPixelViewport', { windowId: props.windowId })}
    >
      Refresh snapshot
    </button>
  </div>
  {#if props.imageUrl}
    <img src={props.imageUrl} alt="X11 window {props.windowId}" class="vp-img" />
  {:else}
    <div class="vp-empty">No pixel snapshot yet — click Refresh snapshot.</div>
  {/if}
</div>

<style>
  .pixel-viewport {
    display: flex;
    flex-direction: column;
    gap: 0.4rem;
    padding: 0.5rem;
  }
  .vp-bar {
    display: flex;
    align-items: center;
    justify-content: space-between;
    font-size: 0.74rem;
    font-family: monospace;
    opacity: 0.8;
  }
  .vp-bar button {
    appearance: none;
    border: 1px solid color-mix(in srgb, var(--paper, #f6f4ef) 25%, transparent);
    background: transparent;
    color: inherit;
    font: inherit;
    padding: 0.15rem 0.5rem;
    cursor: pointer;
  }
  .vp-img {
    display: block;
    max-width: 100%;
    height: auto;
    border: 1px solid color-mix(in srgb, var(--paper, #f6f4ef) 16%, transparent);
  }
  .vp-empty {
    padding: 1.5rem;
    text-align: center;
    opacity: 0.7;
    font-size: 0.82rem;
  }
</style>
