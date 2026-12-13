<script lang="ts">
  import { tick } from 'svelte';
  let { label, description, groups, value, choose, disabled }: {
    label: string; description: string; groups: Map<string, string[]>; value: string;
    choose: (value: string) => void; disabled: boolean;
  } = $props();
  const id = $props.id();
  let input: HTMLInputElement;
  let open = $state(false);
  let query = $state('');
  let active = $state(0);
  const matches = $derived.by(() => {
    const result = [];
    const needle = query.trim().toLowerCase();
    for (const [family, options] of groups) {
      let first = true;
      for (const option of options) {
        if (needle && !option.toLowerCase().includes(needle)) continue;
        result.push({ option, heading: first ? family : '' });
        first = false;
      }
    }
    return result;
  });
  function show() {
    if (open || disabled) return;
    query = '';
    active = Math.max(0, matches.findIndex(item => item.option === value));
    open = true;
    input.select();
  }
  function accept(option: string) {
    if (!disabled) choose(option);
    open = false;
  }
  function keys(event: KeyboardEvent) {
    if (event.isComposing) return;
    if (event.key === 'ArrowDown' || event.key === 'ArrowUp') {
      if (!open) show();
      else if (matches.length) active = (active + (event.key === 'ArrowDown' ? 1 : -1) + matches.length) % matches.length;
    } else if (event.key === 'Enter' && open && matches[active]) accept(matches[active].option);
    else if (event.key === 'Escape' && open) open = false;
    else return;
    event.preventDefault();
  }
  $effect(() => {
    if (disabled) { open = false; return; }
    if (!open) return;
    const target = `${id}-${active}`;
    void tick().then(() => document.getElementById(target)?.scrollIntoView({ block: 'nearest' }));
  });
</script>

<div class="combo" title={description}>
  <label for={id}>{label}</label>
  <span id="{id}-help" class="help">{description}</span>
  <div class="row">
    <input {id} bind:this={input} role="combobox" autocomplete="off" aria-autocomplete="list"
      aria-describedby="{id}-help" aria-controls="{id}-options" aria-expanded={open}
      aria-activedescendant={open && matches[active] ? `${id}-${active}` : undefined}
      {disabled} value={open ? query : value} placeholder={open && value ? value : `Search ${label}`}
      onfocus={show} onclick={show} onblur={() => open = false} onkeydown={keys}
      oninput={event => { query = event.currentTarget.value; active = 0; open = true; }} />
    <button type="button" {disabled} aria-label="Toggle {label} options" tabindex="-1"
      onmousedown={event => event.preventDefault()} onclick={() => {
        if (open) open = false;
        else { input.focus(); show(); }
      }}>▾</button>
  </div>
  {#if open}
    <div role="listbox" aria-label={label} id="{id}-options" class="options">
      {#each matches as item, i (item.option)}
        {#if item.heading}<strong aria-hidden="true">{item.heading}</strong>{/if}
        <button type="button" role="option" tabindex="-1" id="{id}-{i}" class:active={active === i}
          aria-selected={value === item.option} onmousedown={event => event.preventDefault()}
          onclick={() => accept(item.option)}>{item.option}</button>
      {/each}
    </div>
    {#if !matches.length}<span role="status">No matches</span>{/if}
  {/if}
</div>

<style>
  .combo { min-width: 0; flex: 1 1 15rem; }
  .row { display: flex; }
  input { min-width: 0; flex: 1; }
  .options { max-height: 11rem; overflow: auto; background: var(--paper); }
  button { cursor: pointer; background: var(--paper); color: var(--ink); }
  .options button { display: block; width: 100%; text-align: left; overflow-wrap: anywhere; border: 0; padding: .35rem; }
  .options button:hover, button.active { background: var(--pop-yellow); }
  button[aria-selected='true'] { font-weight: bold; }
  .help { position: absolute; width: 1px; height: 1px; overflow: hidden; clip-path: inset(50%); }
</style>
