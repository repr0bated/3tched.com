<script lang="ts">
  import { onMount } from 'svelte';
  import { z } from 'zod';
  import type { BaseComponentProps } from '@json-render/svelte';
  import type { ChatMode } from '../../chat/chat-mode';
  import { choiceInOptions, parsePickerChoice, parsePickerOptions, type PickerOptions } from '../../chat/native-routing';
  import { getPickerSession, type PickerProps } from './picker';
  import PickerCombo from './PickerCombo.svelte';

  let { props }: BaseComponentProps<PickerProps> = $props();
  const session = getPickerSession()();
  const projectList = z.array(z.object({ project_id: z.string().min(1), title: z.string(), status: z.string() }));
  let projects = $state<z.infer<typeof projectList>>([]);
  let options = $state.raw<PickerOptions>({ modes: [], providers: [] });
  let allowed = $state<ChatMode[]>([]);
  let current = $state<ChatMode>();
  let project = $state('');
  let provider = $state('');
  let model = $state('');
  let busy = $state(true);
  let contextNote = $state('Reading current chat mode…');
  let projectNote = $state('');
  let note = $state('Loading chat options…');
  const modes = $derived(options.modes.filter(entry => allowed.includes(entry.id)));
  const admitsProject = $derived(modes.some(entry => entry.id === 'project'));
  const profile = $derived(options.providers.find(entry => entry.ref === provider));
  const families = $derived.by(() => {
    const groups = new Map<string, string[]>();
    for (const { ref } of options.providers) {
      const family = ref.split('.')[0];
      const group = groups.get(family);
      if (group) group.push(ref);
      else groups.set(family, [ref]);
    }
    return groups;
  });
  const models = $derived(new Map([['', profile?.models ?? []]]));
  const admitted = $derived(modes.some(entry => entry.id === current));
  let disposed = false;

  onMount(() => {
    void initialize();
    return () => { disposed = true; };
  });

  async function initialize() {
    try {
      const [context, listed] = await Promise.all([
        session.readContext().then(context => {
          current = context.mode;
          project = context.project;
          allowed = context.allowed;
          contextNote = '';
          if (!disposed && context.allowed.includes('project')) void loadProjects();
          return context;
        }, error => { contextNote = `Chat mode unavailable: ${error.message}`; return null; }),
        session.pickerCall('threetched', 'PickerOptions').then(parsePickerOptions)
      ]);
      if (!context || disposed) { note = ''; return; }
      options = listed;
      if (!admitted) {
        contextNote = modes.length ? 'Select an admitted chat mode.' : 'No chat modes are available.';
        note = '';
        return;
      }
      await readSelection(context.mode);
    } catch (error) {
      note = `Chat options unavailable: ${(error as Error).message}`;
    } finally { busy = false; }
  }

  async function loadProjects() {
    projectNote = 'Loading projects…';
    try {
      const result = await session.pickerCall('project', 'list');
      projects = projectList.parse(result.projects).filter(entry => entry.status === 'ready');
      projectNote = projects.length ? '' : 'No ready projects.';
    } catch (error) { projectNote = `Projects unavailable: ${(error as Error).message}`; }
  }

  async function readSelection(mode: ChatMode) {
    if (!options.providers.length) { note = 'No provider profiles available.'; return; }
    note = 'Reading model selection…';
    try {
      const selected = parsePickerChoice(await session.pickerCall('threetched', 'PickerSelection', { mode }), mode);
      if (!choiceInOptions(selected, options)) {
        note = 'Current selection is not offered. Choose a profile and model.';
        return;
      }
      provider = selected.provider;
      model = selected.model;
      note = '';
    } catch (error) { note = `Current selection unavailable: ${(error as Error).message}`; }
  }

  async function pickMode(mode: ChatMode, id = '') {
    if (busy || !modes.some(entry => entry.id === mode)) return;
    if (mode === 'project' && !projects.some(entry => entry.project_id === id)) return;
    busy = true;
    current = undefined;
    provider = model = note = '';
    contextNote = 'Selecting chat mode…';
    try {
      await session.selectContext(mode, id || undefined);
      if (disposed) return;
      current = mode;
      project = id;
      contextNote = '';
      await readSelection(mode);
    } catch (error) {
      project = '';
      contextNote = `Mode selection not confirmed: ${(error as Error).message}`;
    }
    finally { busy = false; }
  }

  async function commit() {
    if (busy || !current || !admitted) return;
    const choice = { mode: current, provider, model };
    if (!choiceInOptions(choice, options)) return;
    busy = true;
    note = 'Setting model…';
    try {
      const result = parsePickerChoice(await session.pickerCall('threetched', 'PickerSelect', choice), choice.mode);
      if (result.provider !== choice.provider || result.model !== choice.model) throw new Error('Selection receipt mismatch.');
      note = `Model set to ${result.model}.`;
    } catch (error) {
      provider = model = '';
      note = `Model selection not confirmed: ${(error as Error).message}`;
    } finally { busy = false; }
  }
</script>

<fieldset>
  <legend class="display">Model and mode</legend>
  {#each props.controls as control (control.field)}
    {#if control.field === 'mode'}
      <fieldset>
        <legend>{control.label}</legend>
        {#each modes as entry (entry.id)}
          <label><input type="radio" name="chat-mode" checked={current === entry.id}
            disabled={busy || (entry.id === 'project' && !projects.some(p => p.project_id === project))}
            onchange={event => {
              event.currentTarget.checked = false;
              void pickMode(entry.id, entry.id === 'project' ? project : '');
            }} />{entry.label}</label>
        {/each}
        {#if !modes.length && current}<span>Current mode: {current}</span>{/if}
        <span role="status">{contextNote}</span>
      </fieldset>
    {:else if control.field === 'project'}
      {#if admitsProject}
        <label>{control.label}
          <select disabled={busy || !projects.length} value={project} onchange={event => {
            const id = event.currentTarget.value;
            event.currentTarget.value = project;
            void pickMode('project', id);
          }}>
            <option value="" disabled>Choose a project</option>
            {#each projects as item (item.project_id)}<option value={item.project_id}>{item.title}</option>{/each}
          </select>
        </label>
        <span role="status">{projectNote}</span>
      {/if}
    {:else if control.field === 'provider'}
      <PickerCombo label={control.label} description={control.description} groups={families} value={provider}
        disabled={busy || !admitted || !families.size} choose={ref => {
          if (provider !== ref) { provider = ref; model = note = ''; }
        }} />
    {:else}
      {#key provider}
        <PickerCombo label={control.label} description={control.description} groups={models} value={model}
          disabled={busy || !profile?.models.length} choose={id => { model = id; note = ''; }} />
      {/key}
      {#if profile && !profile.models.length}<span role="status">No models for this profile.</span>{/if}
    {/if}
  {/each}
  <button type="button" class="display" disabled={busy || !admitted || !profile?.models.includes(model)} onclick={commit}>Set model</button>
  <span role="status">{note}</span>
</fieldset>

<style>
  fieldset { display: flex; flex-wrap: wrap; align-items: center; gap: .6rem; min-width: 0; background: var(--paper); border: var(--outline); }
  legend, button { background: var(--pop-yellow); border: 3px solid var(--ink); padding: .3rem; }
  button:enabled { cursor: pointer; }
  span:not(:empty) { flex-basis: 100%; }
</style>
