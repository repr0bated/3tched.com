<script lang="ts">
  import { isSubsidiary, modeLabel, offeredModes, type ChatMode } from './modes';
  import { type Session, type PickerProfile } from '../app/session';
  import type { Receipt } from '../door/types';
  // The model is the authenticated profile the sealed picker already offers: anthropic, openai,
  // opencode, each with its own key and the models configured on that profile. Mode and project
  // come from the project plugin. A pick is one PickerSelect and shows its outcome; nothing is
  // retried. The agent a mode answers on stays inside that call — it is not a mode and not shown.
  let { session = null }: { session?: Session | null } = $props();
  type Project = { project_id: string; title: string; status: string };
  let subsidiary = $state(false);
  let allowedModes = $state<ChatMode[]>([]);
  let projects = $state<Project[]>([]);
  let projectId = $state('');
  let current = $state('');
  let profiles = $state<PickerProfile[]>([]);
  let reference = $state('');
  let modelId = $state('');
  let loading = $state(false);
  let note = $state('');
  let modeNote = $state('');
  let modesLoading = $state(false);
  const profile = $derived(profiles.find((entry) => entry.reference === reference));
  const families = $derived.by(() => {
    const groups = new Map<string, PickerProfile[]>();
    for (const entry of profiles) {
      const family = entry.reference.split('.')[0] || entry.reference;
      const list = groups.get(family);
      if (list) list.push(entry);
      else groups.set(family, [entry]);
    }
    return [...groups];
  });
  function unwrap(r: Receipt): Record<string, unknown> {
    const x = (r.result ?? {}) as Record<string, unknown>;
    return (x.result as Record<string, unknown>) ?? x;
  }
  function failed(r: Receipt): string {
    if (r.success !== false) return '';
    const error = unwrap(r).error;
    return typeof error === 'string' && error ? error : (r.outcome ?? 'refused');
  }
  $effect(() => {
    const s = session;
    if (!s) return;
    void loadModes(s).then(() => load(s));
  });
  function onProvider() {
    if (!profile?.models.includes(modelId)) modelId = '';
  }
  async function load(s: Session) {
    loading = true;
    note = '';
    reference = '';
    modelId = '';
    try {
      const listed = await s.pickerProfiles();
      if (session !== s) return;
      profiles = listed;
      if (profiles.length === 0) {
        note = 'No authenticated provider profile has a model.';
        return;
      }
      if (!current) return;
      const selected = await s.pickerSelection(current);
      if (session !== s) return;
      const match = profiles.find((entry) => entry.reference === selected.provider);
      if (!match) {
        note = selected.provider ? `This mode is bound to ${selected.provider}, which is not an offered profile.` : '';
        return;
      }
      reference = match.reference;
      modelId = match.models.includes(selected.model) ? selected.model : match.models[0];
      s.model = modelId;
    } catch (e) {
      if (session === s) note = `Could not read providers: ${(e as Error).message}`;
    } finally {
      if (session === s) loading = false;
    }
  }
  function labelFor(mode: ChatMode): string {
    return modeLabel(mode, subsidiary);
  }
  async function loadModes(s: Session) {
    modesLoading = true;
    modeNote = '';
    allowedModes = [];
    try {
      const context = await s.readContext();
      if (session !== s) return;
      // The backend's allowed modes are the source of truth; the picker offers the ones this kind
      // of container shows. Do not probe resolve_context before the user picks.
      subsidiary = isSubsidiary(context.allowed);
      allowedModes = offeredModes(context.allowed, subsidiary);
      current = context.mode ?? '';
      projectId = context.project_id ?? '';
      if (allowedModes.includes('project')) {
        const receipt = await s.listProjects();
        if (session === s && !failed(receipt)) {
          projects = ((unwrap(receipt).projects as Project[] | undefined) ?? []).filter((project) => project.status === 'ready');
        }
      }
      if (allowedModes.length === 0) modeNote = 'No chat modes are available.';
    } catch (e) {
      if (session === s) modeNote = `Could not read the current chat mode: ${(e as Error).message}`;
    } finally {
      if (session === s) modesLoading = false;
    }
  }

  async function pickMode(m: ChatMode) {
    const s = session;
    if (!s || !allowedModes.includes(m) || (m === 'project' && !projectId)) return;
    try {
      // Resolution happens here, at selection, not before and not later.
      const r = await s.selectContext(m, m === 'project' ? projectId : undefined);
      const bad = failed(r);
      modeNote = bad ? `Mode not changed: ${bad}` : '';
      if (!bad) {
        current = String(unwrap(r).mode ?? m);
        void load(s);
      }
    } catch (e) {
      modeNote = `Mode not changed: ${(e as Error).message}`;
    }
  }
  async function pickModel() {
    if (!session || !current || !profile || !modelId) return;
    try {
      await session.pickerSelect(current, profile.reference, modelId);
      note = `Model set to ${modelId}.`;
    } catch (e) {
      note = `Model not changed: ${(e as Error).message}`;
    }
  }
</script>
<div class="picker">
  <fieldset class="group">
    <legend class="display">Chat mode</legend>
    {#if modesLoading && allowedModes.length === 0}<p class="note" role="status">Loading chat modes…</p>{/if}
    {#each allowedModes as m (m)}
      <label class="mode" class:on={m === current}>
        <input type="radio" name="mode" value={m} checked={m === current} disabled={!session || (m === 'project' && !projectId)} onclick={(event) => { event.preventDefault(); void pickMode(m); }} />
        {labelFor(m)}
      </label>
    {/each}
    {#if projects.length}
      <label>Project
        <select bind:value={projectId}>
          <option value="" disabled>Choose a project</option>
          {#each projects as project (project.project_id)}
            <option value={project.project_id}>{project.title}</option>
          {/each}
        </select>
      </label>
    {/if}
    {#if modeNote}<p class="note" role="status">{modeNote}</p>{/if}
  </fieldset>
  <fieldset class="group">
    <legend class="display">Chat model</legend>
    <label>Provider
      <select bind:value={reference} disabled={!session || loading || profiles.length === 0} onchange={onProvider}>
        <option value="" disabled>{loading ? 'Loading providers…' : 'Choose a provider'}</option>
        {#each families as [family, entries] (family)}
          <optgroup label={family}>
            {#each entries as entry (entry.reference)}
              <option value={entry.reference}>{entry.label}</option>
            {/each}
          </optgroup>
        {/each}
      </select>
    </label>
    <label>Model
      <select bind:value={modelId} disabled={!session || !profile}>
        <option value="" disabled>Choose a model</option>
        {#each profile?.models ?? [] as model (model)}
          <option value={model}>{model}</option>
        {/each}
      </select>
    </label>
    <button type="button" class="set display" disabled={!session || !current || !profile || !modelId} onclick={pickModel}>Set model</button>
  </fieldset>
  {#if !session}<p class="note">Not connected yet.</p>{:else if note}<p class="note" role="status">{note}</p>{/if}
</div>
<style>
  .picker { display: flex; flex-wrap: wrap; gap: 0.6rem; margin: 0.6rem; }
  .group { border: var(--outline); margin: 0; padding: 0.5rem 0.7rem; display: flex; flex-wrap: wrap; align-items: center; gap: 0.3rem 0.8rem; background: var(--paper); }
  legend { padding: 0 0.3rem; background: var(--pop-yellow); border: 3px solid var(--ink); }
  .mode { display: inline-flex; gap: 0.3rem; align-items: center; }
  .on { font-weight: 700; }
  select { margin-left: 0.3rem; max-width: 16rem; }
  .set { border: 3px solid var(--ink); background: var(--pop-yellow); padding: 0.2rem 0.7rem; cursor: pointer; }
  .set:disabled { opacity: 0.5; cursor: not-allowed; }
  .note { flex-basis: 100%; margin: 0; font-weight: 700; }
</style>
