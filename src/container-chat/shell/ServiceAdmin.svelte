<script lang="ts">
  import { onMount } from 'svelte';
  import { getDesktopSession } from '../app/session';
  import {
    ACTION_LABELS, describeReceipt, isStale, observation,
    type AdminService, type Observation, type ReceiptView, type ServiceAction
  } from './services';

  let { props: _props }: { props: Record<string, never> } = $props();
  const session = getDesktopSession()();
  let services = $state.raw<AdminService[]>([]);
  let loaded = $state(false);
  let error = $state('');
  let busy = $state('');
  let receipts = $state<Record<string, ReceiptView>>({});
  let seen = $state<Record<string, Observation>>({});
  let acted = $state<Record<string, number>>({});
  let controller: AbortController | undefined;

  async function load() {
    if (!session) return;
    controller?.abort();
    const current = new AbortController();
    controller = current;
    error = '';
    try {
      const listed = await session.adminServices(current.signal);
      if (controller !== current) return;
      services = listed;
      loaded = true;
    } catch (reason) {
      if (controller !== current) return;
      services = [];
      error = reason instanceof Error ? reason.message : 'Backend services could not be listed.';
    }
  }

  async function inspect(service: AdminService) {
    if (!session) return;
    const receipt = await session.serviceAction(service.name, 'inspect');
    seen[service.name] = observation(service.name, receipt);
  }

  async function act(event: MouseEvent, service: AdminService, action: ServiceAction) {
    if (!session || busy || !event.isTrusted) return;
    busy = `${service.name}:${action}`;
    try {
      if (action === 'inspect') {
        await inspect(service);
        return;
      }
      acted[service.name] = Date.now();
      const view = describeReceipt(await session.serviceAction(service.name, action));
      receipts[service.name] = view;
      // The receipt says what was accepted; only a separate, permitted read says what is running.
      if (view.kind === 'accepted' && service.actions.includes('inspect')) await inspect(service);
    } catch (reason) {
      receipts[service.name] = {
        kind: 'uncertain',
        detail: reason instanceof Error ? reason.message : 'The outcome is unknown. Check the status before trying again.'
      };
    } finally {
      busy = '';
    }
  }

  function describe(seenNow: Observation): string {
    if (seenNow.kind === 'absent') return 'Not present on the backend host.';
    if (seenNow.kind === 'unavailable') return 'The current status could not be read.';
    const parts = [`${seenNow.active_state} (${seenNow.sub_state})`];
    if (seenNow.main_pid) parts.push(`process ${seenNow.main_pid}`);
    if (seenNow.up_time) parts.push(`for ${seenNow.up_time}`);
    return parts.join(', ');
  }

  onMount(() => {
    void load();
    return () => controller?.abort();
  });
</script>

<section class="panel" aria-labelledby="service-admin-title">
  <h2 id="service-admin-title">Backend services</h2>
  {#if error}
    <p role="alert">{error}</p>
    <button type="button" onclick={() => void load()}>Try again</button>
  {:else if !loaded}
    <p role="status">Loading the services you can manage…</p>
  {:else if !services.length}
    <p>No backend services are available to you.</p>
  {:else}
    <ul>
      {#each services as service (service.name)}
        {@const receipt = receipts[service.name]}
        {@const current = seen[service.name]}
        <li>
          <p><strong>{service.name}</strong> <span class="scope">{service.scope}</span></p>
          <div class="actions">
            {#each service.actions as action (action)}
              <button type="button" disabled={!!busy} aria-busy={busy === `${service.name}:${action}`}
                onclick={(event) => void act(event, service, action)}>{ACTION_LABELS[action]}</button>
            {/each}
          </div>
          {#if receipt}
            <p role="status">Request: {receipt.detail}{#if receipt.operation_id} <span class="ref">Receipt {receipt.operation_id}</span>{/if}</p>
          {/if}
          {#if current}
            <p>Observed: {describe(current)}{#if isStale(current, acted[service.name])} This was read before your last request.{/if}</p>
          {:else if receipt?.kind === 'accepted' && !service.actions.includes('inspect')}
            <p>You may not read this service's status, so its current state is not shown.</p>
          {/if}
        </li>
      {/each}
    </ul>
  {/if}
</section>

<style>
  ul { list-style: none; margin: 0; padding: 0; display: grid; gap: 0.75rem; }
  .actions { display: flex; gap: 0.5rem; flex-wrap: wrap; }
  .scope { font-size: 0.85em; opacity: 0.8; }
  .ref { font-family: monospace; font-size: 0.85em; }
</style>
