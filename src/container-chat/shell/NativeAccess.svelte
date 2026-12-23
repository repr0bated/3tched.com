<script lang="ts">
  import { onMount } from 'svelte';
  import { getDesktopSession } from '../app/session';
  import { ACCESS_LABELS, canDisable, type NativeAccess } from './nativeAccess';

  let { props: _props }: { props: Record<string, never> } = $props();
  const session = getDesktopSession()();
  let access = $state<NativeAccess>();
  let busy = $state(false);
  let status = $state('');
  let error = $state('');

  async function refresh() {
    if (!session) return;
    try {
      access = await session.desktopAccess();
      error = '';
    } catch {
      access = undefined;
      error = 'Native app access is unavailable.';
    }
  }

  onMount(() => { void refresh(); });

  async function disable() {
    if (!session || !access || busy) return;
    busy = true;
    error = '';
    status = 'Turning off native app access…';
    try {
      const receipt = await session.disableNativeAccess(access);
      if (receipt.outcome === 'completed') {
        status = 'Native app access is off. Only the desktop owner can turn it on again, at the desktop.';
      } else {
        status = '';
        error = 'Turning off native app access was refused.';
      }
    } catch {
      status = '';
      error = 'Turning off native app access could not be submitted.';
    } finally {
      busy = false;
      await refresh();
    }
  }
</script>

<section aria-label="Native app access">
  <h2>Native apps</h2>
  {#if access}
    <p role="status">Access: {ACCESS_LABELS[access.state]}.</p>
    {#if access.state === 'revocation_pending'}
      <p>The desktop has not acknowledged the last turn-off yet. Nothing runs there meanwhile.</p>
    {/if}
    <button type="button" disabled={busy || !canDisable(access)} onclick={() => void disable()}>Turn off native app access</button>
  {:else if !error}
    <p>Checking native app access…</p>
  {/if}
  {#if error}<p role="alert">{error}</p>{/if}
  {#if status}<p role="status">{status}</p>{/if}
</section>
<style>
  section { margin-bottom: 1.25rem; }
  h2 { margin: 0 0 .5rem; }
  p { margin: .55rem 0; }
  [role='alert'], [role='status'] { font-weight: 700; }
  button { min-height: 2rem; padding: .45rem .7rem; border: 2px solid var(--ink); background: var(--pop-yellow); color: var(--ink); font-weight: 700; cursor: pointer; }
  button:disabled { opacity: .6; cursor: default; }
</style>
