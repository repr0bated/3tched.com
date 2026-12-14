<script lang="ts">
  // The top bar, with the model and chat-mode picker as a pull-down drawer under it. The canvas
  // scrolls beneath both.
  import type { Snippet } from 'svelte';
  let {
    open = $bindable(false),
    title = 'Subsidiary',
    children
  }: { open?: boolean; title?: string; children?: Snippet } = $props();
  const drawerId = $props.id();
</script>
<header class="top">
  <div class="bar">
    <div class="brand"><span class="badge display">Pop!</span><h1 class="display">{title}</h1></div>
    {#if children}
      <button type="button" data-picker-toggle aria-expanded={open} aria-controls={drawerId} onclick={() => (open = !open)}>
        Model and mode
      </button>
    {/if}
  </div>
  {#if children}
    <div data-picker-drawer id={drawerId} hidden={!open}>
      {#if open}{@render children()}{/if}
    </div>
  {/if}
</header>
<style>
  .top { position: sticky; top: 0; z-index: 5; }
  .bar {
    display: flex;
    justify-content: space-between;
    align-items: center;
    gap: 1rem;
    padding: 0.6rem 1.25rem;
    background: var(--pop-red);
    color: var(--paper);
    border-bottom: var(--outline);
  }
  .brand { display: flex; align-items: center; gap: 0.75rem; }
  h1 { margin: 0; font-size: clamp(1.2rem, 2.5vw, 1.8rem); text-shadow: 3px 3px 0 var(--ink); }
  .badge { background: var(--pop-yellow); color: var(--ink); border: 3px solid var(--ink); padding: 0.1rem 0.5rem; transform: rotate(-4deg); }
  [data-picker-drawer] { max-height: 60vh; overflow: auto; }
</style>
