<script lang="ts">
  import { onDestroy } from 'svelte';
  import type { BaseComponentProps } from '@json-render/svelte';
  import { CHAT_MODES, type ChatMode } from '../../chat/chat-mode';
  import { choiceInOptions, parsePickerModels, parsePickerOptions, type PickerChoice, type PickerModels, type PickerOptions } from '../../chat/native-routing';
  import { isRefused } from '../app/session';
  import { getPickerDone, getPickerSession, type PickerProps } from './picker';
  import PickerCombo from './PickerCombo.svelte';

  let { props }: BaseComponentProps<PickerProps> = $props();
  const session = getPickerSession()();
  // A confirmed pick collapses the dropdown host; a refusal keeps it open to show why.
  const done = getPickerDone();
  type Context = Awaited<ReturnType<typeof session.readContext>>;
  const { active } = session;
  const refreshHint = ' Close and reopen the picker to refresh.';
  let contextReady = $state(false);
  const context = $derived(contextReady ? session.context : undefined);
  const writing = $derived($active === 'context' || $active === 'model');
  const current = $derived($context?.mode);
  const radios: Partial<Record<ChatMode, HTMLInputElement>> = {};
  let options = $state.raw<PickerOptions>();
  let listing = $state.raw<PickerModels>();
  const catalogs = new Map<string, PickerModels>();
  let modelRequest = 0;
  let provider = $state('');
  let model = $state('');
  let committed = $state.raw<PickerChoice>();
  let contextError = $state('');
  let contextNote = $state('');
  let note = $state('Loading provider options…');
  let modelNote = $state('');
  // Only the identity knows whether control_plane is Developer, Admin or Control plane.
  const modes = $derived(CHAT_MODES
    .filter(entry => $context?.allowed.includes(entry.id))
    .map(entry => options?.modes.find(native => native.id === entry.id && native.label.trim())
      ?? (entry.id === 'control_plane' ? undefined : entry))
    .filter(entry => entry !== undefined));
  const models = $derived(listing?.models.map(key => ({ key, label: key })) ?? []);
  // Any admitted mode can change its own model. Without the select grant the
  // model controls are not shown at all.
  const selectable = $derived(options?.can_select === true);
  const writable = $derived(selectable && committed?.mode === current);
  const canApply = $derived(writable && !$active && options && current && choiceInOptions({ mode: current, provider, model }, options));
  let disposed = false;
  onDestroy(() => { disposed = true; });

  // Do not race an earlier drawer's pending mutation. Provider browsing does
  // not otherwise wait for model readback or for the renderer catalog.
  let started = false;
  $effect(() => {
    if (started || writing) return;
    started = true;
    void session.pickerCall('threetched', 'PickerOptions').then(parsePickerOptions).then(
      result => { if (!disposed) { options = result; note = ''; } },
      error => { if (!disposed) note = `Provider options unavailable: ${error.message}${refreshHint}`; }
    );
    if (session.hasConfirmedContext) contextReady = true;
    else void session.readContext().then(
      () => { if (!disposed) contextReady = true; },
      error => { if (!disposed) contextError = `Chat mode unavailable: ${error.message}${refreshHint}`; }
    );
  });

  async function chooseProvider(key: string) {
    const here = $context;
    const request = ++modelRequest;
    provider = key;
    model = committed?.provider === key ? committed.model : '';
    listing = catalogs.get(key);
    modelNote = '';
    if (!key || !here) return;
    if (!listing) {
      modelNote = 'Loading models…';
      try {
        const result = await session.pickerCall('threetched', 'PickerModels', { provider: key });
        if (disposed || request !== modelRequest || here !== $context) return;
        listing = parsePickerModels(result, key);
        if (listing.live) catalogs.set(key, listing);
      } catch {
        if (disposed || request !== modelRequest || here !== $context) return;
      }
    }
    modelNote = listing?.models.length ? '' : 'No model suggestions. You can enter a model ID.';
  }

  let inspected: Context | undefined;
  $effect(() => {
    const here = $context;
    if (!here || !options || inspected === here || writing) return;
    inspected = here;
    committed = undefined;
    void chooseProvider('');
    if (!options.modes.some(entry => entry.id === here.mode)) note = 'Current model unavailable.';
    else if (!options.providers.length) note = 'No providers available.';
    else void readSelection(here, options);
  });

  async function readSelection(here: Context, listed: PickerOptions, warning = '') {
    const request = modelRequest;
    committed = undefined;
    note = `${warning}Reading model selection…`;
    try {
      const selected = await session.readSelection(here.mode, listed);
      if (disposed || $context !== here) return;
      committed = selected;
      note = warning;
      if (request !== modelRequest) return;
      if (listed.providers.some(entry => entry.key === selected.provider)) void chooseProvider(selected.provider);
      else if (selected.provider) note += 'The current provider is not listed.';
      else note += 'No model is bound.';
    } catch (error) {
      if (!disposed && $context === here) note = `${warning}Current selection unavailable: ${(error as Error).message}${refreshHint}`;
    }
  }

  async function pickMode(mode: ChatMode) {
    const here = $context;
    if ($active || !here?.allowed.includes(mode)) return;
    contextNote = 'Selecting chat mode…';
    try {
      await session.selectContext(mode, mode === 'project' ? here.project : undefined);
      if (!disposed) {
        contextNote = '';
        done();
      }
    } catch (error) {
      if (disposed) return;
      contextNote = `Mode selection not confirmed: ${(error as Error).message}`;
      if (!session.hasConfirmedContext) {
        contextReady = false;
        contextError = contextNote + refreshHint;
      }
    }
  }

  async function commit() {
    const here = $context;
    if (!canApply || !here || !options) return;
    note = 'Setting model…';
    try {
      const result = await session.selectModel({ mode: here.mode, provider, model }, options);
      if (disposed || $context !== here) return;
      committed = result;
      note = `Model set to ${result.model}.`;
      done();
    } catch (error) {
      if (disposed || $context !== here) return;
      const warning = `Model selection not confirmed: ${(error as Error).message} `;
      if (isRefused(error)) note = warning;
      else await readSelection(here, options, warning);
    }
  }
</script>

<fieldset data-chat-picker>
  <legend>Model and mode</legend>
  {#each props.controls as control (control.field)}
    {#if control.field === 'mode'}
      <fieldset data-picker-mode>
        <legend>{control.label}</legend>
        {#each modes as entry (entry.id)}
          <label><input type="radio" name="chat-mode" checked={current === entry.id} bind:this={radios[entry.id]}
            disabled={!!$active || (entry.id === 'project' && !$context?.project)}
            onchange={() => {
              if (current) radios[current]!.checked = true;
              void pickMode(entry.id);
            }} />{entry.label}</label>
        {/each}
        <span role="status">{$context ? contextNote : contextError || 'Reading current chat mode…'}</span>
      </fieldset>
    {:else if options && selectable && control.field === 'provider'}
      <PickerCombo label={control.label} description={control.description} options={options.providers} value={provider}
        disabled={writing || !current || !options.providers.length} choose={key => void chooseProvider(key)} />
      {#if options.help}<small>{options.help}</small>{/if}
    {:else if options && selectable && control.field === 'model'}
      {#key provider}
        <PickerCombo label={control.label} description={control.description} options={models} value={model}
          allowText disabled={writing || !provider} choose={id => model = id} />
      {/key}
      <span role="status">{modelNote}</span>
    {/if}
  {/each}
  {#if selectable}
    {#if committed?.model}<output>Current model: {committed.provider} / {committed.model}</output>{/if}
    <button type="button" disabled={!canApply} onclick={commit}>Set model</button>
    <span role="status">{note}</span>
  {:else if !options}
    <span role="status">{note}</span>
  {/if}
</fieldset>
