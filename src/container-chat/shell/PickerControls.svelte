<script lang="ts">
  import { onDestroy } from 'svelte';
  import { z } from 'zod';
  import type { BaseComponentProps } from '@json-render/svelte';
  import { CHAT_MODES, type ChatMode } from '../../chat/chat-mode';
  import { choiceInOptions, parsePickerModels, parsePickerOptions, type PickerChoice, type PickerModels, type PickerOptions } from '../../chat/native-routing';
  import { isRefused } from '../app/session';
  import { getPickerSession, type PickerProps } from './picker';
  import PickerCombo from './PickerCombo.svelte';

  let { props }: BaseComponentProps<PickerProps> = $props();
  const session = getPickerSession()();
  const projectList = z.array(z.object({ project_id: z.string().min(1), title: z.string(), status: z.string() }));
  const { active } = session;
  const refreshHint = ' Close and reopen the picker to refresh.';
  let contextReady = $state(false);
  const context = $derived(contextReady ? session.context : undefined);
  const writing = $derived($active === 'context' || $active === 'model');
  const current = $derived($context?.mode);
  const project = $derived($context?.project ?? '');
  const radios: Partial<Record<ChatMode, HTMLInputElement>> = {};
  let projects = $state.raw<z.infer<typeof projectList>>([]);
  let options = $state.raw<PickerOptions>();
  let listing = $state.raw<PickerModels>();
  let modelRequest = 0;
  let provider = $state('');
  let model = $state('');
  let committed: PickerChoice | undefined;
  let committedProject = '';
  let modelReadable = $state(false);
  let contextError = $state('');
  let contextNote = $state('');
  let projectNote = $state('');
  let note = $state('Loading provider options…');
  const modes = $derived(CHAT_MODES.filter(entry => $context?.allowed.includes(entry.id)).map(entry =>
    options?.modes.find(native => native.id === entry.id && native.label.trim()) ?? entry));
  const admitsProject = $derived($context?.allowed.includes('project'));
  const projectReady = $derived(projects.some(entry => entry.project_id === project));
  const providers = $derived(options?.providers.map(entry => ({ key: entry.ref, label: entry.label })) ?? []);
  const models = $derived(listing?.models.map(entry => ({
    key: entry.id, label: entry.available ? entry.id : `${entry.id} (unavailable)`, available: entry.available
  })) ?? []);
  const selected = $derived(models.find(item => item.key === model && item.available));
  const admitted = $derived(options?.modes.some(entry => entry.id === current));
  const modelDisabled = $derived(!!$active || !modelReadable || !admitted);
  let disposed = false;

  onDestroy(() => { disposed = true; });

  // Opening the drawer refreshes discovery, but a write from a previous
  // opening must settle before we read its resulting context or binding.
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

  $effect(() => {
    if (!admitsProject) return;
    let cancelled = false;
    projectNote = 'Loading projects…';
    void session.pickerCall('project', 'list').then(result => {
      if (cancelled) return;
      projects = projectList.parse(result.projects).filter(entry => entry.status === 'ready');
      projectNote = projects.length ? '' : 'No ready projects.';
    }).catch(error => {
      if (!cancelled) projectNote = `Projects unavailable: ${error.message}${refreshHint}`;
    });
    return () => { cancelled = true; projects = []; };
  });

  async function chooseProvider(key: string, warning = '') {
    const here = $context;
    const request = ++modelRequest;
    provider = key;
    listing = undefined;
    model = '';
    if (!key || !here) return;
    note = `${warning}Loading models…`;
    try {
      const result = await session.pickerCall('threetched', 'PickerModels', { mode: here.mode, provider: key });
      if (disposed || request !== modelRequest || here !== $context) return;
      listing = parsePickerModels(result, here.mode, key);
      const bound = committed?.provider === key ? committed.model : '';
      const offered = listing.models.filter(entry => entry.available);
      if (listing.models.some(entry => entry.id === bound)) model = bound;
      else if (!bound && offered.length === 1) model = offered[0].id;
      if (!listing.models.length) note = `${warning}No models for this provider.`;
      else if (!offered.length) note = `${warning}No configured connection can run these models.`;
      else if (bound && !offered.some(entry => entry.id === bound)) note = `${warning}The current model is not available.`;
      else note = warning;
    } catch (error) {
      if (!disposed && request === modelRequest && here === $context) {
        note = `${warning}Models unavailable: ${(error as Error).message} Choose a provider to retry.`;
      }
    }
  }

  function showSelection(choice?: PickerChoice, warning = '') {
    committed = choice;
    const key = providers.find(entry => entry.key === choice?.provider)?.key ?? '';
    void chooseProvider(key, warning);
    if (!key && choice) note = warning + (choice.provider
      ? 'Current provider is not offered. Choose a provider and model.'
      : 'No model is bound. Choose a provider and model.');
  }

  let inspected: Awaited<ReturnType<typeof session.readContext>> | undefined;
  $effect(() => {
    const here = $context;
    if (!here || !options || inspected === here || writing) return;
    inspected = here;
    if (here.mode !== committed?.mode || here.project !== committedProject) showSelection();
    committedProject = here.project;
    modelReadable = false;
    if (!admitted) note = 'Model selection is unavailable for this mode.';
    else if (!providers.length) note = 'No providers available.';
    else void readSelection(here, options);
  });

  async function readSelection(here: Awaited<ReturnType<typeof session.readContext>>, listed: PickerOptions, warning = '') {
    modelReadable = false;
    note = `${warning}Reading model selection…`;
    try {
      const selected = await session.readSelection(here.mode, listed);
      if (disposed || $context !== here) return;
      modelReadable = true;
      showSelection(selected, warning);
    } catch (error) {
      if (!disposed && $context === here) note = `${warning}Current selection unavailable: ${(error as Error).message}${refreshHint}`;
    }
  }

  async function pickMode(mode: ChatMode, id = '') {
    const here = $context;
    if ($active || !here?.allowed.includes(mode)) return;
    if (mode === 'project' && !projects.some(entry => entry.project_id === id)) return;
    contextNote = 'Selecting chat mode…';
    try {
      await session.selectContext(mode, id || undefined);
      if (!disposed) contextNote = '';
    } catch (error) {
      if (disposed) return;
      if ($context === here) {
        showSelection(committed);
        if (!isRefused(error)) modelReadable = false;
      }
      contextNote = `Mode selection not confirmed: ${(error as Error).message}`;
      if (!session.hasConfirmedContext) {
        contextReady = false;
        contextError = contextNote + refreshHint;
      }
    }
  }

  async function commit() {
    const here = $context;
    if (modelDisabled || !here || !options || !listing || !selected) return;
    const choice = { mode: here.mode, provider, model };
    if (!choiceInOptions(choice, options, listing)) return;
    note = 'Setting model…';
    try {
      const result = await session.selectModel(choice, options, listing);
      if (disposed || $context !== here) return;
      committed = result;
      note = `Model set to ${result.model}.`;
    } catch (error) {
      if (disposed || $context !== here) return;
      const warning = `Model selection not confirmed: ${(error as Error).message} `;
      if (isRefused(error)) showSelection(committed, warning);
      else await readSelection(here, options, warning);
    }
  }
</script>

<fieldset>
  <legend class="display">Model and mode</legend>
  {#each props.controls as control (control.field)}
    {#if control.field === 'mode'}
      <fieldset>
        <legend>{control.label}</legend>
        {#each modes as entry (entry.id)}
          <label><input type="radio" name="chat-mode" checked={current === entry.id} bind:this={radios[entry.id]}
            disabled={!!$active || (entry.id === 'project' && !projectReady)}
            onchange={() => {
              // Native activation has already unchecked the previous radio.
              if (current) radios[current]!.checked = true;
              void pickMode(entry.id, entry.id === 'project' ? project : '');
            }} />{entry.label}</label>
        {/each}
        <span role="status">{$context ? contextNote : contextError || 'Reading current chat mode…'}</span>
      </fieldset>
    {:else if control.field === 'project'}
      {#if admitsProject}
        <label>{control.label}
          <select disabled={!!$active || !projects.length} value={project} onchange={event => {
            const id = event.currentTarget.value;
            event.currentTarget.value = project;
            void pickMode('project', id);
          }}>
            <option value="" disabled>Choose a project</option>
            {#if project && !projectReady}<option value={project} disabled>{project}</option>{/if}
            {#each projects as item (item.project_id)}<option value={item.project_id}>{item.title}</option>{/each}
          </select>
        </label>
        <span role="status">{projectNote}</span>
      {/if}
    {:else if control.field === 'provider'}
      <PickerCombo label={control.label} description={control.description} options={providers} value={provider}
        disabled={modelDisabled || !providers.length} choose={key => void chooseProvider(key)} />
    {:else}
      {#key provider}
        <PickerCombo label={control.label} description={control.description} options={models} value={model}
          disabled={modelDisabled || !models.length} choose={id => {
            model = id;
            note = selected ? '' : 'No unambiguous configured connection for this model.';
          }} />
      {/key}
    {/if}
  {/each}
  <button type="button" class="display" disabled={modelDisabled || !selected} onclick={commit}>Set model</button>
  <span role="status">{note}</span>
</fieldset>

<style>
  fieldset { display: flex; flex-wrap: wrap; align-items: center; gap: .6rem; min-width: 0; background: var(--paper); border: var(--outline); }
  legend, button { background: var(--pop-yellow); border: 3px solid var(--ink); padding: .3rem; }
  button:enabled { cursor: pointer; }
  span:not(:empty) { flex-basis: 100%; }
</style>
