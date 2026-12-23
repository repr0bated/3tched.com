<script lang="ts">
  import { onMount } from 'svelte';
  import { getDesktopSession } from '../app/session';
  import {
    CODE_TEXT, PLAYER_ACTION_LABELS, describePlayerResult, distinctLabels,
    type PlayerAction, type PlayerChoice
  } from './players';

  let { props: _props }: { props: Record<string, never> } = $props();
  const session = getDesktopSession()();
  let choices = $state.raw<PlayerChoice[]>([]);
  let loaded = $state(false);
  let error = $state('');
  let busy = $state('');
  let notes = $state<Record<string, string>>({});
  const labels = $derived(distinctLabels(choices));

  // Current state is always read again; an effect is never resent.
  async function refresh() {
    if (!session) return;
    try {
      const listing = await session.nativePlayers();
      if ('code' in listing) {
        choices = [];
        error = CODE_TEXT[listing.code];
      } else {
        choices = listing.choices;
        error = '';
      }
    } catch {
      choices = [];
      error = 'Native players are unavailable.';
    } finally {
      loaded = true;
    }
  }

  onMount(() => {
    void refresh();
    const again = () => { if (document.visibilityState === 'visible') void refresh(); };
    const online = () => void refresh();
    document.addEventListener('visibilitychange', again);
    window.addEventListener('online', online);
    return () => {
      document.removeEventListener('visibilitychange', again);
      window.removeEventListener('online', online);
    };
  });

  async function act(choice: PlayerChoice, action: PlayerAction) {
    if (!session || busy) return;
    const key = choice.target.id;
    busy = key;
    try {
      const outcome = await session.playerAction(action, choice.target);
      let note: string;
      if ('code' in outcome) note = CODE_TEXT[outcome.code];
      else {
        try { note = describePlayerResult(action, outcome.result); }
        catch { note = action === 'status' ? CODE_TEXT.provider_rejected : CODE_TEXT.outcome_unknown; }
      }
      notes = { ...notes, [key]: note };
    } catch {
      notes = { ...notes, [key]: action === 'status' ? CODE_TEXT.desktop_unavailable : CODE_TEXT.outcome_unknown };
    } finally {
      busy = '';
      await refresh();
    }
  }
</script>

<section aria-label="Native players">
  <h2>Players on this desktop</h2>
  <p class="scope">Local Linux desktop</p>
  {#if !loaded}
    <p>Checking players…</p>
  {:else if error}
    <p role="alert">{error}</p>
  {:else if !choices.length}
    <p>No player is available to you here.</p>
  {:else}
    <ul>
      {#each choices as choice, index (choice.target.id)}
        <li>
          <span class="label">{labels[index]}</span>
          {#each choice.actions as action (action)}
            <button type="button" disabled={!!busy} onclick={() => void act(choice, action)}>{PLAYER_ACTION_LABELS[action]}</button>
          {/each}
          {#if notes[choice.target.id]}<p role="status">{notes[choice.target.id]}</p>{/if}
        </li>
      {/each}
    </ul>
  {/if}
</section>
<style>
  section { margin-bottom: 1.25rem; }
  h2 { margin: 0 0 .25rem; }
  .scope { margin: 0 0 .5rem; font-size: .85rem; }
  ul { list-style: none; margin: 0; padding: 0; }
  li { margin: .5rem 0; }
  .label { font-weight: 700; margin-right: .5rem; }
  p { margin: .4rem 0; }
  [role='alert'], [role='status'] { font-weight: 700; }
  button { min-height: 2rem; margin-right: .35rem; padding: .35rem .6rem; border: 2px solid var(--ink); background: var(--pop-yellow); color: var(--ink); font-weight: 700; cursor: pointer; }
  button:disabled { opacity: .6; cursor: default; }
</style>
