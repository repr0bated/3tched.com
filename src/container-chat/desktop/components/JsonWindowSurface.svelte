<script lang="ts">
  import type { BaseComponentProps } from '@json-render/svelte';
  import { getDesktopActionDispatcher } from '../action-context';

  interface JsonWindowSurfaceProps {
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
  }

  let { props }: BaseComponentProps<JsonWindowSurfaceProps> = $props();
  const dispatch = getDesktopActionDispatcher();
</script>

<div class="json-surface" data-json-window={props.windowId}>
  <div class="surface-head">
    <span class="surface-badge">JSON surface</span>
    <button
      type="button"
      class="use-pixels"
      onclick={() => dispatch('refreshPixelViewport', { windowId: props.windowId })}
    >
      Render pixels
    </button>
  </div>
  <dl class="surface-fields">
    <div><dt>Window</dt><dd>{props.windowId}</dd></div>
    <div><dt>Application</dt><dd>{props.wmClass}</dd></div>
    <div><dt>Workspace</dt><dd>{props.workspace + 1}</dd></div>
    <div><dt>Geometry</dt><dd>{props.x}, {props.y} · {props.width}×{props.height}</dd></div>
    <div><dt>State</dt><dd>{props.minimized ? 'minimized' : props.focused ? 'focused' : 'background'}</dd></div>
  </dl>
  <p class="surface-note">
    Rendered with Svelte and json-render. This window has no bitmap body; applications that
    need raw pixels use the embedded PixelViewport stream.
  </p>
</div>

<style>
  .json-surface {
    display: flex;
    flex-direction: column;
    gap: 0.65rem;
    padding: 0.75rem;
    font-size: 0.78rem;
  }
  .surface-head {
    display: flex;
    align-items: center;
    justify-content: space-between;
    gap: 0.5rem;
  }
  .surface-badge {
    border: 1px solid color-mix(in srgb, var(--paper, #f6f4ef) 28%, transparent);
    padding: 0.12rem 0.45rem;
    font-family: monospace;
    font-size: 0.7rem;
    letter-spacing: 0.02em;
    opacity: 0.85;
  }
  .use-pixels {
    appearance: none;
    border: 1px solid color-mix(in srgb, var(--paper, #f6f4ef) 25%, transparent);
    background: transparent;
    color: inherit;
    font: inherit;
    padding: 0.15rem 0.5rem;
    cursor: pointer;
  }
  .use-pixels:hover {
    background: color-mix(in srgb, var(--paper, #f6f4ef) 12%, transparent);
  }
  .surface-fields {
    display: grid;
    grid-template-columns: repeat(auto-fit, minmax(11rem, 1fr));
    gap: 0.35rem 0.9rem;
    margin: 0;
  }
  .surface-fields div {
    display: flex;
    flex-direction: column;
    gap: 0.1rem;
    min-width: 0;
  }
  dt {
    opacity: 0.6;
    font-family: monospace;
    font-size: 0.66rem;
    text-transform: uppercase;
  }
  dd {
    margin: 0;
    overflow: hidden;
    text-overflow: ellipsis;
    white-space: nowrap;
    font-family: monospace;
  }
  .surface-note {
    margin: 0;
    opacity: 0.68;
    line-height: 1.4;
  }
</style>
