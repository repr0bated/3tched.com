<script lang="ts">
  // The top bar. The model and chat-mode picker is a collapsible dropdown on the bar: collapsed it
  // is only its toggle, and open it floats over the page, so it never moves or covers the desktop
  // until it is opened. It collapses on Escape, on a press outside it, when focus leaves it, and
  // after a confirmed pick (the picker calls `open = false` through its done callback).
  import type { Snippet } from 'svelte';
  let {
    open = $bindable(false),
    title = 'Subsidiary',
    children
  }: { open?: boolean; title?: string; children?: Snippet } = $props();
  const drawerId = $props.id();
  let picker = $state<HTMLElement>();
  let toggle = $state<HTMLButtonElement>();

  function inside(target: EventTarget | null) {
    return target instanceof Node && !!picker?.contains(target);
  }
  function onpointerdown(event: PointerEvent) {
    if (open && !inside(event.target)) open = false;
  }
  function onfocusout(event: FocusEvent) {
    // A null target means focus went nowhere (an option was removed or disabled), not away.
    if (open && event.relatedTarget && !inside(event.relatedTarget)) open = false;
  }
  function onkeydown(event: KeyboardEvent) {
    if (event.key !== 'Escape' || !open || event.defaultPrevented) return;
    event.preventDefault();
    event.stopPropagation();
    open = false;
    toggle?.focus();
  }
</script>
<svelte:window {onpointerdown} />
<header class="top">
  <div class="bar">
    <div class="brand"><span class="badge display">Pop!</span><h1 class="display">{title}</h1></div>
    {#if children}
      <div class="picker" role="group" aria-label="Model and mode picker" bind:this={picker} {onfocusout} {onkeydown}>
        <button type="button" bind:this={toggle} data-picker-toggle aria-expanded={open} aria-controls={drawerId}
          onclick={() => (open = !open)}>
          Model and mode <span aria-hidden="true">{open ? '▴' : '▾'}</span>
        </button>
        <div data-picker-drawer id={drawerId} hidden={!open}>
          {#if open}{@render children()}{/if}
        </div>
      </div>
    {/if}
  </div>
</header>
<style>
  .top { position: sticky; top: 0; z-index: 7; }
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
  .picker { position: relative; flex: none; }
  [data-picker-toggle] {
    border: 3px solid var(--ink);
    background: var(--paper);
    color: var(--ink);
    font-weight: 700;
    padding: 0.25rem 0.7rem;
    box-shadow: 3px 3px 0 var(--ink);
    cursor: pointer;
  }
  [data-picker-toggle]:focus-visible { outline: 3px solid var(--pop-yellow); outline-offset: 2px; }
  [data-picker-drawer] {
    position: absolute;
    top: calc(100% + 0.5rem);
    right: 0;
    width: min(26rem, calc(100vw - 2rem));
    max-height: 60vh;
    overflow: auto;
    padding: 0.75rem;
    background: var(--paper);
    color: var(--ink);
    border: var(--outline);
    box-shadow: 6px 6px 0 var(--ink);
  }
  [data-picker-drawer][hidden] { display: none; }
</style>
