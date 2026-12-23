<script lang="ts">
  import type { BaseComponentProps } from '@json-render/svelte';
  import { getDesktopActionDispatcher } from '../action-context';

  interface PanelProps {
    host: string;
    display: string;
    activeWorkspace: number;
    workspaces: { id: number; name: string; active: boolean }[];
    windows: { id: string; title: string; focused: boolean; minimized: boolean }[];
    launchers: { id: string; label: string }[];
  }

  let { props }: BaseComponentProps<PanelProps> = $props();
  const dispatch = getDesktopActionDispatcher();
</script>

<header class="xfce-panel" aria-label="XFCE Desktop Panel">
  <div class="panel-group host-badge">
    <span class="host-name">{props.host}</span>
    <span class="display-id">{props.display}</span>
  </div>

  <div class="panel-group launchers" role="toolbar" aria-label="App Launchers">
    {#each props.launchers as item (item.id)}
      <button type="button" class="panel-btn" onclick={() => dispatch('launchApp', { app: item.id })}>
        {item.label}
      </button>
    {/each}
  </div>

  <div class="panel-group tasks" role="toolbar" aria-label="Open Windows">
    {#each props.windows as win (win.id)}
      <button
        type="button"
        class="panel-btn task-btn"
        class:focused={win.focused}
        class:minimized={win.minimized}
        onclick={() => dispatch('focusWindow', { windowId: win.id })}
      >
        {win.title}
      </button>
    {/each}
  </div>

  <div class="panel-group workspaces" role="toolbar" aria-label="Workspaces">
    {#each props.workspaces as ws (ws.id)}
      <button
        type="button"
        class="panel-btn ws-btn"
        class:active={ws.active}
        onclick={() => dispatch('switchWorkspace', { workspaceId: ws.id })}
      >
        {ws.id + 1}
      </button>
    {/each}
  </div>
</header>

<style>
  .xfce-panel {
    display: flex;
    flex-wrap: wrap;
    align-items: center;
    gap: 0.5rem;
    padding: 0.4rem 0.65rem;
    background: color-mix(in srgb, var(--ink, #141414) 88%, var(--paper, #f6f4ef) 12%);
    border-bottom: 1px solid color-mix(in srgb, var(--paper, #f6f4ef) 18%, transparent);
    position: sticky;
    top: 0;
    z-index: 10;
  }
  .panel-group {
    display: flex;
    align-items: center;
    gap: 0.3rem;
  }
  .host-badge {
    font-weight: 700;
    font-size: 0.8rem;
    padding-right: 0.4rem;
    border-right: 1px solid color-mix(in srgb, var(--paper, #f6f4ef) 20%, transparent);
  }
  .display-id {
    opacity: 0.7;
    font-family: monospace;
  }
  .tasks {
    flex: 1;
    min-width: 8rem;
    overflow-x: auto;
  }
  .panel-btn {
    appearance: none;
    border: 1px solid color-mix(in srgb, var(--paper, #f6f4ef) 22%, transparent);
    background: transparent;
    color: var(--paper, #f6f4ef);
    font-size: 0.78rem;
    padding: 0.2rem 0.5rem;
    cursor: pointer;
    white-space: nowrap;
  }
  .panel-btn:hover {
    background: color-mix(in srgb, var(--paper, #f6f4ef) 12%, transparent);
  }
  .task-btn.focused,
  .ws-btn.active {
    background: var(--paper, #f6f4ef);
    color: var(--ink, #141414);
    font-weight: 600;
  }
  .task-btn.minimized {
    opacity: 0.55;
    border-style: dashed;
  }
</style>
