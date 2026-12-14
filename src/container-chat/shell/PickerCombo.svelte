<script lang="ts">
  import { tick } from 'svelte';
  import type { PickerProvider } from '../../chat/native-routing';

  let { label, description, options, value, choose, disabled, allowText = false }: {
    label: string; description: string; options: PickerProvider[]; value: string;
    choose: (value: string) => void; disabled: boolean; allowText?: boolean;
  } = $props();
  const id = $props.id();
  let input: HTMLInputElement;
  let open = $state(false);
  let query = $state('');
  let active = $state(0);
  const selected = $derived(allowText ? value : options.find(item => item.key === value)?.label ?? '');

  function matchesProvider(item: PickerProvider, needle: string) {
    const text = `${item.key} ${item.label}`.toLowerCase();
    let next = 0;
    for (const char of needle) {
      next = text.indexOf(char, next);
      if (next === -1) return false;
      next++;
    }
    return true;
  }
  const matches = $derived.by(() => {
    const needle = query.trim().toLowerCase();
    if (!needle || (allowText && options.some(item => item.key === query))) return options;
    return options.filter(item => allowText ? item.key.toLowerCase().includes(needle) : matchesProvider(item, needle));
  });
  function show() {
    if (open || disabled) return;
    query = allowText ? value : '';
    active = Math.max(0, matches.findIndex(item => item.key === value));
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
    } else if (event.key === 'Enter' && open && matches[active]) accept(matches[active].key);
    else if (event.key === 'Escape' && open) open = false;
    else return;
    event.preventDefault();
  }
  $effect(() => {
    if (disabled) { open = false; return; }
    if (!open || !matches[active]) return;
    const target = `${id}-${active}`;
    void tick().then(() => document.getElementById(target)?.scrollIntoView({ block: 'nearest' }));
  });
</script>

<div data-picker-combo={allowText ? 'model' : 'provider'}>
  <label for={id}>{label}</label>
  <span id="{id}-help" hidden>{description}</span>
  <input {id} bind:this={input} role="combobox" autocomplete="off" aria-autocomplete="list"
    aria-describedby="{id}-help" aria-controls="{id}-options" aria-expanded={open && matches.length > 0}
    aria-activedescendant={open && matches[active] ? `${id}-${active}` : undefined}
    {disabled} value={open ? query : selected} placeholder={open && selected ? selected : `Search ${label}`}
    onfocus={show} onclick={show} onblur={() => open = false} onkeydown={keys}
    oninput={event => {
      query = event.currentTarget.value;
      active = 0;
      open = true;
      if (allowText) choose(query);
    }} />
  {#if options.length}
    <button type="button" {disabled} aria-label="Toggle {label} options" tabindex="-1"
      onmousedown={event => event.preventDefault()} onclick={() => {
        if (open) open = false;
        else { input.focus(); show(); }
      }}>▾</button>
  {/if}
  {#if open && matches.length}
    <div role="listbox" aria-label={label} id="{id}-options">
      {#each matches as item, i (item.key)}
        <button type="button" role="option" tabindex="-1" id="{id}-{i}" data-active={active === i}
          aria-selected={value === item.key} onmousedown={event => event.preventDefault()}
          onclick={() => accept(item.key)}>{item.label}{#if item.badge} <small>{item.badge}</small>{/if}{#if item.description} <span>{item.description}</span>{/if}</button>
      {/each}
    </div>
  {:else if open && !allowText}
    <span role="status">No matches</span>
  {/if}
</div>
