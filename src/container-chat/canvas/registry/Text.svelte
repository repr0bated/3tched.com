<script lang="ts">
  import type { BaseComponentProps } from '@json-render/svelte';
  let { props }: BaseComponentProps<{ text: string; variant?: string | null }> = $props();
</script>
{#if props.variant === 'code'}
  <pre><code>{props.text}</code></pre>
{:else}
  <p class="text" class:muted={props.variant === 'muted'} class:lead={props.variant === 'lead'}>{props.text}</p>
{/if}
<style>
  .text { margin: 0.4rem 0; line-height: 1.45; }
  .muted { opacity: 0.7; }
  .lead { font-size: 1.2rem; font-weight: 700; }
  pre { overflow: auto; padding: .5rem; background: var(--paper); color: var(--ink); }
</style>
