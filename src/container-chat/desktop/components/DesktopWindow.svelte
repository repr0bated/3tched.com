<script lang="ts">
  import type { Snippet } from 'svelte';
  import type { BaseComponentProps } from '@json-render/svelte';
  import { getDesktopActionDispatcher } from '../action-context';

  interface WindowProps {
    windowId: string;
    title: string;
    wmClass: string;
    x: number;
    y: number;
    width: number;
    height: number;
    focused: boolean;
    minimized: boolean;
    workspace: number;
    kind: 'terminal' | 'x11';
  }

  let { props, children }: BaseComponentProps<WindowProps> & { children?: Snippet } = $props();
  const dispatch = getDesktopActionDispatcher();
</script>

{#if !props.minimized}
  <article
    class="xfce-window"
    class:focused={props.focused}
    data-window-id={props.windowId}
    aria-label={props.title}
  >
    <div class="window-bar">
      <button
        type="button"
        class="window-title"
        onclick={() => dispatch('focusWindow', { windowId: props.windowId })}
      >
        <span class="title-text">{props.title}</span>
        <span class="wm-class">{props.wmClass}</span>
      </button>
      <div class="window-controls">
        <button
          type="button"
          class="ctrl-btn"
          aria-label="Minimize {props.title}"
          onclick={() => dispatch('minimizeWindow', { windowId: props.windowId })}
        >
          _
        </button>
        <button
          type="button"
          class="ctrl-btn close-btn"
          aria-label="Close {props.title}"
          onclick={() => dispatch('closeWindow', { windowId: props.windowId })}
        >
          ×
        </button>
      </div>
    </div>
    <div class="window-body">
      {#if children}
        {@render children()}
      {/if}
    </div>
  </article>
{/if}

<style>
  .xfce-window {
    display: flex;
    flex-direction: column;
    margin: 0 0.75rem;
    border: 1px solid color-mix(in srgb, var(--paper, #f6f4ef) 24%, transparent);
    background: color-mix(in srgb, var(--ink, #141414) 94%, var(--paper, #f6f4ef) 6%);
    min-height: 16rem;
  }
  .xfce-window.focused {
    border-color: var(--paper, #f6f4ef);
  }
  .window-bar {
    display: flex;
    align-items: center;
    justify-content: space-between;
    gap: 0.5rem;
    padding: 0.3rem 0.5rem;
    background: color-mix(in srgb, var(--ink, #141414) 84%, var(--paper, #f6f4ef) 16%);
    border-bottom: 1px solid color-mix(in srgb, var(--paper, #f6f4ef) 16%, transparent);
  }
  .window-title {
    appearance: none;
    border: none;
    background: transparent;
    color: inherit;
    display: flex;
    align-items: baseline;
    gap: 0.5rem;
    cursor: pointer;
    padding: 0;
    text-align: left;
    flex: 1;
    min-width: 0;
  }
  .title-text {
    font-weight: 600;
    font-size: 0.84rem;
    overflow: hidden;
    text-overflow: ellipsis;
    white-space: nowrap;
  }
  .wm-class {
    font-size: 0.72rem;
    opacity: 0.65;
    font-family: monospace;
  }
  .window-controls {
    display: flex;
    gap: 0.25rem;
  }
  .ctrl-btn {
    appearance: none;
    border: 1px solid color-mix(in srgb, var(--paper, #f6f4ef) 24%, transparent);
    background: transparent;
    color: inherit;
    width: 1.5rem;
    height: 1.4rem;
    line-height: 1;
    cursor: pointer;
    font-family: monospace;
  }
  .ctrl-btn:hover {
    background: color-mix(in srgb, var(--paper, #f6f4ef) 15%, transparent);
  }
  .window-body {
    flex: 1;
    display: flex;
    flex-direction: column;
    min-height: 0;
  }
</style>
