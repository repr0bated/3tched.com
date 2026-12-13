<script lang="ts">
  import { onMount } from 'svelte';
  import type { BaseComponentProps } from '@json-render/svelte';
  import { getGallery, type Candidate, type CandidateSummary, type EntrySummary } from '../app/gallery';
  import Canvas from '../canvas/Canvas.svelte';

  let { props }: BaseComponentProps<{ view: 'candidates' | 'catalog' }> = $props();
  const context = getGallery();
  const { api, show } = context();
  let candidates = $state.raw<CandidateSummary[]>([]);
  let entries = $state.raw<EntrySummary[]>([]);
  let reviewed = $state.raw<Candidate>();
  let before = $state<string>();
  let total = $state(0);
  let busy = $state(false);
  let error = $state('');
  let status = $state('');
  let alive = true;
  const privateView = $derived(props.view === 'candidates');

  async function run(action: () => Promise<void>) {
    if (busy || !alive) return;
    busy = true;
    status = error = '';
    reviewed = undefined;
    try { await action(); }
    catch (e) { error = e instanceof Error ? e.message : 'Gallery operation not confirmed.'; }
    finally { busy = false; }
  }

  async function load(cursor?: string) {
    if (!alive) return;
    const page = privateView ? await api.listCandidates(cursor) : await api.listCatalog(cursor);
    if ('candidates' in page) candidates = cursor ? [...candidates, ...page.candidates] : page.candidates;
    else entries = cursor ? [...entries, ...page.entries] : page.entries;
    before = page.next_before ?? undefined;
    total = page.total;
  }

  function publish(candidate: Candidate) {
    void run(async () => {
      const entry = await api.promoteCandidate(candidate);
      status = `Published “${entry.name}” to the shared catalog.`;
      await load();
    });
  }

  onMount(() => {
    void run(load);
    return () => { alive = false; };
  });
</script>

<section class="panel" aria-label={privateView ? 'Candidate gallery' : 'Active catalog'}>
  <header>
    <h2 class="display">{privateView ? 'My candidates' : 'Shared catalog'} ({total})</h2>
    <button type="button" disabled={busy} onclick={() => void run(load)}>Refresh</button>
  </header>
  {#if privateView}
    <p>Completed canvases are private until you review and publish them.</p>
    {#each candidates as item (item.candidate_id)}
      <article>
        <strong>{item.name}</strong>
        <small>{new Date(item.created_at).toLocaleString()}</small>
        <button type="button" disabled={busy} onclick={() => void run(async () => {
          const candidate = await api.getCandidate(item);
          if (alive) show(candidate.spec);
        })}>Show</button>
        {#if item.promoted_entry_id}
          <span>Published</span>
        {:else}
          <button type="button" disabled={busy} aria-expanded={reviewed?.candidate_id === item.candidate_id}
            onclick={() => void run(async () => { reviewed = await api.getCandidate(item); })}>Review for publication</button>
        {/if}
        <button type="button" disabled={busy} onclick={() => {
          if (confirm(`Delete the private candidate “${item.name}”? Published entries are not affected.`)) {
            void run(async () => { await api.deleteCandidate(item.candidate_id); await load(); });
          }
        }}>Delete</button>
        {#if reviewed?.candidate_id === item.candidate_id}
          {@const candidate = reviewed}
          <div class="review">
            <svelte:boundary>
              <Canvas spec={candidate.spec} components={context().components} feeds={context().feeds} label="Publication preview" compact />
              {#if candidate.description}<p>{candidate.description}</p>{/if}
              {#if candidate.promoted_entry_id}
                <p>This candidate is already published.</p>
              {:else if Object.keys(candidate.cozo_relations ?? {}).length}
                <p>This candidate includes backend changes. Canvas review alone cannot approve them.</p>
              {:else if !context().canPreview(candidate.spec)}
                <p>This canvas contains components unavailable in this browser. Publication is disabled.</p>
              {:else}
                <p>Publishing shares this view and its embedded data with everyone. Check it for private information.</p>
                <button type="button" disabled={busy} onclick={() => publish(candidate)}>Publish to shared catalog</button>
              {/if}
              {#snippet failed()}<p role="alert">This candidate could not be previewed. Publication is disabled.</p>{/snippet}
            </svelte:boundary>
            <button type="button" onclick={() => (reviewed = undefined)}>Cancel</button>
          </div>
        {/if}
      </article>
    {:else}
      {#if !busy && !error}<p>No saved candidates.</p>{/if}
    {/each}
  {:else}
    {#each entries as item (item.entry_id)}
      <article>
        <strong>{item.name}</strong>
        <small>{new Date(item.promoted_at).toLocaleString()}</small>
        {#if item.description}<span>{item.description}</span>{/if}
        <button type="button" disabled={busy} onclick={() => void run(async () => {
          const entry = await api.getCatalogEntry(item.entry_id);
          if (alive) show(entry.spec);
        })}>Show</button>
        <button type="button" disabled={busy} onclick={() => {
          if (confirm(`Retire “${item.name}” from the shared catalog for everyone?`)) {
            void run(async () => { await api.retireCatalogEntry(item.entry_id); await load(); });
          }
        }}>Retire</button>
      </article>
    {:else}
      {#if !busy && !error}<p>No published entries.</p>{/if}
    {/each}
  {/if}
  {#if before}<button type="button" disabled={busy} onclick={() => void run(() => load(before))}>Load older</button>{/if}
  {#if error}<p role="alert">{error}</p>{/if}
  <p role="status">{busy ? 'Working…' : status}</p>
</section>

<style>
  header, article { display: flex; flex-wrap: wrap; align-items: center; gap: .6rem; padding: .6rem 0; }
  article { border-top: 2px solid var(--ink); overflow-wrap: anywhere; }
  strong, h2 { margin: 0 auto 0 0; }
  .review { flex: 1 1 100%; min-width: 0; overflow: auto; }
  button { cursor: pointer; border: 2px solid var(--ink); background: var(--pop-yellow); color: var(--ink); padding: .35rem .6rem; font-weight: 700; }
  button:disabled { cursor: default; opacity: .6; }
</style>
