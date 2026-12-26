<script lang="ts">
  import { onMount } from 'svelte';
  import type { DesktopMode, DesktopPhase, DesktopView } from '../app/session';
  import { getDesktopSession } from '../app/session';

  let { props: _props }: { props: Record<string, never> } = $props();
  const session = getDesktopSession()();
  const phases: Record<DesktopPhase, string> = {
    unknown: 'Unknown',
    inactive: 'Inactive',
    starting: 'Starting',
    running: 'Running',
    attached: 'Viewing',
    stopping: 'Stopping',
    stop_pending: 'Stop pending'
  };
  const desktop = session?.desktop;
  const unavailable = session?.desktopUnavailable;
  const link = session?.desktopLink;
  let held = $state(false);
  let committed = $state<DesktopView>();
  let choice = $state<{ revision: number; mode: DesktopMode }>();
  let busy = $state(false);
  let status = $state('');
  let error = $state('');
  let warning = $state<{ revision: number; confirmation: string }>();
  let expected = $state<DesktopView>();
  const configure = session?.desktopConfigure;
  const selected = $derived(committed && choice?.revision === committed.revision ? choice.mode : (committed?.mode ?? 'off'));
  const liveWarning = $derived(warning && committed && warning.revision === committed.revision ? warning : undefined);
  const staleWarning = $derived(!!warning && !!committed && warning.revision !== committed.revision);
  const pendingStop = $derived(committed?.phase === 'stop_pending' || committed?.phase === 'stopping');
  const matched = $derived(!!expected && !!committed && committed.mode === expected.mode && committed.phase === expected.phase && committed.revision === expected.revision);
  const shown = $derived(
    matched
      ? (committed?.phase === 'stop_pending'
        ? 'Stop pending. The desktop is not off yet.'
        : `Committed desktop is ${committed?.mode === 'off' ? 'Off' : 'On demand'} (${committed ? phases[committed.phase] : ''}).`)
      : staleWarning
        ? 'The desktop changed. Review turning it off again.'
        : status
  );

  onMount(() => {
    const unsubscribe = desktop?.subscribe(next => {
      committed = next;
      if (expected && next && next.mode === expected.mode && next.phase === expected.phase && next.revision === expected.revision) {
        busy = false;
      }
    });
    const unheld = link?.subscribe(next => { held = next !== null; });
    return () => {
      unsubscribe?.();
      unheld?.();
    };
  });

  async function submit(mode: DesktopMode, confirmation?: string) {
    if (!session || !committed || busy) return;
    const revision = confirmation ? liveWarning?.revision : committed.revision;
    if (revision === undefined) return;
    busy = true;
    error = '';
    status = 'Submitting the desktop setting…';
    try {
      const result = await session.changeDesktop({ mode, expected_revision: revision, confirmation });
      if (result === 'refused') {
        error = 'Desktop setting was refused.';
        status = '';
      } else if (result === 'unconfirmed') {
        error = 'Desktop setting was not confirmed. Wait for the committed state before retrying.';
        status = '';
      } else if (result.confirmation) {
        warning = { revision, confirmation: result.confirmation };
        status = '';
      } else {
        warning = undefined;
        expected = result.state;
        status = 'Waiting for the committed desktop state…';
      }
    } catch {
      error = 'Desktop setting could not be submitted.';
      status = '';
    } finally {
      if (!expected) busy = false;
    }
  }

  function cancel() {
    warning = undefined;
    error = '';
    status = 'Turn-off cancelled. The committed desktop is unchanged.';
  }

  function openDesktop() {
    session?.openDesktop();
  }

  function disconnect() {
    session?.closeDesktop();
    error = '';
    status = 'Disconnect ends only the view. It does not turn the desktop off.';
  }
</script>

<section aria-label="Desktop settings">
  <h2>Desktop</h2>
  {#if committed}
    <p>Desired mode: {committed.mode === 'off' ? 'Off (no graphics)' : 'On demand'}. Actual phase: {phases[committed.phase]}. Revision {committed.revision}.</p>
    {#if $configure === undefined}
      <p role="status">Checking whether desktop settings are granted…</p>
    {:else}
      <form onsubmit={(event) => { event.preventDefault(); void submit(selected); }}>
        <fieldset disabled={!$configure || busy || !!liveWarning}>
          <legend>Desktop setting</legend>
          <label><input type="radio" name="desktop-mode" value="off" checked={selected === 'off'} onchange={() => choice = { revision: committed.revision, mode: 'off' }} /> Off (no graphics)</label>
          <label><input type="radio" name="desktop-mode" value="on_demand" checked={selected === 'on_demand'} onchange={() => choice = { revision: committed.revision, mode: 'on_demand' }} /> On demand</label>
        </fieldset>
        {#if !$configure}<p>Desktop settings are read only.</p>{/if}
        {#if liveWarning}
          <p id="desktop-warning">Turning off Desktop closes its applications. Unsaved work in the desktop may be lost. Chat stays open.</p>
          <button type="button" disabled={busy} aria-describedby="desktop-warning" onclick={() => void submit('off', liveWarning.confirmation)}>Confirm turn off</button>
          <button type="button" disabled={busy} onclick={cancel}>Cancel</button>
        {:else}
          <button type="submit" disabled={!$configure || busy || (selected === committed.mode && !pendingStop)}>{selected === 'off' ? 'Turn off Desktop' : 'Allow desktop on demand'}</button>
          {#if committed.phase === 'stop_pending'}
            <button type="button" disabled={!$configure || busy} onclick={() => void submit('off')}>Retry stop</button>
          {/if}
        {/if}
      </form>
      {#if $unavailable && !held}
        <p>{committed.mode === 'off' ? 'Desktop setup was not confirmed.' : 'The desktop connection ended. Select Open desktop to reconnect.'}</p>
      {/if}
    {/if}
  {:else if $unavailable}
    <p class="note">No committed desktop record; it opens on demand anyway.</p>
  {:else}
    <p class="note">Reading the desktop state…</p>
  {/if}
  <!-- The settings only persist what is already true: the view opens from the
       link, so these stay usable with no record at all. -->
  <div class="row">
    <button type="button" disabled={busy || !held} onclick={disconnect}>Disconnect</button>
    <button type="button" disabled={held || busy || committed?.mode === 'off'} onclick={openDesktop}>Open desktop</button>
  </div>
  {#if error}<p role="alert">{error}</p>{/if}
  {#if staleWarning}<p role="alert">The desktop changed. Review turning it off again.</p>{/if}
  {#if shown}<p role="status">{shown}</p>{/if}
</section>
<style>
  section { border-top: 1px solid var(--ink); padding-top: .45rem; }
  h2 { margin: 0; font-size: 1rem; }
  p { margin: .25rem 0; }
  .note { font-weight: 400; }
  .row { display: flex; flex-wrap: wrap; gap: .35rem; margin: .3rem 0; }
  legend, label, [role='alert'], [role='status'] { font-weight: 700; }
  fieldset { display: flex; flex-wrap: wrap; gap: .5rem 1rem; border: 2px solid var(--ink); min-width: 0; }
  fieldset label { display: flex; align-items: center; min-height: 2rem; }
  button { min-height: 2rem; padding: .25rem .55rem; border: 2px solid var(--ink); background: var(--pop-yellow); color: var(--ink); font-weight: 700; cursor: pointer; }
  button:disabled { opacity: .6; cursor: default; }
</style>
