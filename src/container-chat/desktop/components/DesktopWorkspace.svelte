<script lang="ts">
  import type { Snippet } from 'svelte';
  import type { BaseComponentProps } from '@json-render/svelte';

  interface WorkspaceProps {
    display: string;
    width: number;
    height: number;
    activeWorkspace: number;
    workspaces: { id: number; name: string; active: boolean }[];
    windowCount: number;
  }

  let { props, children }: BaseComponentProps<WorkspaceProps> & { children?: Snippet } = $props();
</script>

<div class="xfce-workspace" data-display={props.display} data-size="{props.width}x{props.height}">
  <div class="xfce-stage">
    {#if children}
      {@render children()}
    {/if}
  </div>
</div>

<style>
  .xfce-workspace {
    display: flex;
    flex-direction: column;
    width: 100%;
    height: 100%;
    min-height: 0;
    background: var(--ink, #141414);
    color: var(--paper, #f6f4ef);
    overflow: hidden;
  }
  .xfce-stage {
    display: flex;
    flex-direction: column;
    gap: 0.75rem;
    flex: 1;
    min-height: 0;
    overflow: auto;
    padding: 0 0 0.75rem 0;
  }
</style>
