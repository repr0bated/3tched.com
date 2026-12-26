<script lang="ts">
  // The trusted confirmation shell. It is declared only in the shell's own host
  // catalog, never the generated-spec catalog: no generated spec, chat text or
  // tool result can instantiate it, dispatch its action or supply what it shows.
  // Only the private mounted subscription does.
  import { onMount } from 'svelte';
  import { getDesktopSession } from '../app/session';
  import { describeResource, type Decision, type Proposal } from './confirmations';

  let { props: _props }: { props: Record<string, never> } = $props();
  const session = getDesktopSession()();
  let open = $state<Proposal[]>([]);
  let unavailable = $state(false);
  let deciding = $state<string>();
  let notice = $state('');
  let error = $state('');
  let now = $state(Date.now() / 1000);

  onMount(() => {
    if (!session) return;
    const stop = session.watchConfirmations();
    const unOpen = session.confirmations.subscribe(next => (open = next));
    const unAvail = session.confirmationsUnavailable.subscribe(next => (unavailable = next));
    const tick = setInterval(() => (now = Date.now() / 1000), 1000);
    return () => {
      clearInterval(tick);
      unOpen();
      unAvail();
      stop();
    };
  });

  const shown = $derived(open.filter(p => p.expires_at > now));

  function remaining(p: Proposal) {
    const seconds = Math.max(0, Math.floor(p.expires_at - now));
    return `${Math.floor(seconds / 60)}:${String(seconds % 60).padStart(2, '0')}`;
  }

  async function decide(event: MouseEvent, p: Proposal, decision: Decision) {
    // Only a real pointer or keyboard gesture on this control decides.
    if (!session || !event.isTrusted || deciding) return;
    deciding = p.proposal_id;
    error = '';
    notice = '';
    try {
      const disposition = await session.decide(p, decision);
      notice = disposition === 'accepted'
        ? 'Accepted. The action runs once if nothing about it has changed; this is not its result.'
        : 'Declined. Nothing was run.';
    } catch (e) {
      error = e instanceof Error ? e.message : 'The decision was not recorded.';
    } finally {
      deciding = undefined;
    }
  }
</script>

{#if shown.length || notice || error || unavailable}
  <section class="confirmations" aria-label="Confirmations" aria-live="polite">
    {#if unavailable}
      <p role="alert">Tool approvals are unavailable in this session.</p>
    {/if}
    {#each shown as p (p.proposal_id)}
      <article class="proposal">
        <h2>Confirm {p.action.plugin}.{p.action.method}</h2>
        <dl>
          <dt>Scope</dt><dd>{p.action.scope}{p.action.target ? ` ${p.action.target}` : ''}</dd>
          <dt>Resource</dt><dd>{describeResource(p.action.resource)}</dd>
          <dt>Action</dt><dd>{p.action.plugin}.{p.action.method}</dd>
          <dt>Arguments</dt><dd><code>{JSON.stringify(p.action.arguments)}</code></dd>
          <dt>Impact</dt><dd>{p.impact}</dd>
          <dt>Expires in</dt><dd>{remaining(p)}</dd>
          {#if p.origin.kind === 'chat'}<dt>From</dt><dd>a chat request</dd>{/if}
        </dl>
        <div class="actions">
          <button type="button" disabled={!!deciding} onclick={e => decide(e, p, 'accept')}>Accept</button>
          <button type="button" disabled={!!deciding} onclick={e => decide(e, p, 'decline')}>Decline</button>
        </div>
      </article>
    {/each}
    {#if notice}<p role="status">{notice}</p>{/if}
    {#if error}<p role="alert">{error}</p>{/if}
  </section>
{/if}

<style>
  .confirmations {
    display: grid;
    gap: .4rem;
    max-height: min(30dvh, 18rem);
    overflow: auto;
    padding: .3rem .75rem;
    border-bottom: 1px solid var(--ink);
    background: var(--paper);
  }
  .confirmations > p { margin: 0; font-size: .85rem; }
  .proposal {
    border: 3px solid var(--ink);
    background: var(--paper);
    padding: .75rem;
  }
  h2 { margin: 0 0 .5rem; font-size: 1rem; }
  dl { display: grid; grid-template-columns: max-content 1fr; gap: .25rem .75rem; margin: 0 0 .75rem; }
  dt { font-weight: 700; }
  dd { margin: 0; overflow-wrap: anywhere; }
  .actions { display: flex; gap: .5rem; }
  button {
    border: 3px solid var(--ink);
    background: var(--pop-yellow);
    color: var(--ink);
    padding: .35rem .75rem;
    font-weight: 700;
    cursor: pointer;
  }
  button:disabled { opacity: .5; cursor: default; }
</style>
