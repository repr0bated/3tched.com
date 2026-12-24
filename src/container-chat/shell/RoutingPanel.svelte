<script lang="ts">
  import { onMount } from 'svelte';
  import { getRoutingReader, type RoutingPage, type TagPolicy } from './routing';

  let { props: _props }: { props: Record<string, never> } = $props();
  const reader = getRoutingReader()();

  /** One paged read: the first page replaces the list, a cursor read extends it. */
  function list<T>(read: (cursor: string | undefined, signal: AbortSignal) => Promise<RoutingPage<T>>) {
    let items = $state.raw<T[]>([]);
    let next = $state<string>();
    let loading = $state(false);
    let loaded = $state(false);
    let error = $state('');
    let controller: AbortController | undefined;
    return {
      get items() { return items; },
      get next() { return next; },
      get loading() { return loading; },
      get loaded() { return loaded; },
      get error() { return error; },
      stop: () => controller?.abort(),
      async load(cursor?: string) {
        controller?.abort();
        const current = new AbortController();
        controller = current;
        loading = true;
        error = '';
        try {
          const page = await read(cursor, current.signal);
          if (controller !== current || current.signal.aborted) return;
          items = cursor ? [...items, ...page.items] : page.items;
          next = page.next;
          loaded = true;
        } catch (reason) {
          if (controller !== current || current.signal.aborted) return;
          error = reason instanceof Error ? reason.message : 'This list could not be read.';
        } finally {
          if (controller === current) loading = false;
        }
      }
    };
  }

  const none = { items: [] };
  const decisions = list(async (cursor, signal) => reader?.routingDecisions(cursor, signal) ?? none);
  const tags = list(async (cursor, signal) => reader?.schemaTags(cursor, signal) ?? none);
  const policies = list(async (cursor, signal) => reader?.tagPolicies(cursor, signal) ?? none);
  const loading = $derived(decisions.loading || tags.loading || policies.loading);

  function load() {
    if (!reader) return;
    void decisions.load();
    void tags.load();
    void policies.load();
  }

  onMount(() => {
    load();
    return () => {
      decisions.stop();
      tags.stop();
      policies.stop();
    };
  });

  const words = (value: string) => value.replaceAll('_', ' ');
  const short = (hash: string) => hash.slice(0, 12);

  function describe(rule: TagPolicy['rule']): string {
    switch (rule.kind) {
      case 'field_tag_constraint':
        return rule.selector.kind === 'exact_field'
          ? `Field ${rule.selector.field_path} of ${rule.selector.plugin_id}: ${words(rule.disposition)}`
          : `Fields classified ${words(rule.selector.classification)}: ${words(rule.disposition)}`;
      case 'deny_method':
        return `Deny ${rule.plugin_id}.${rule.method_key}: ${rule.reason}`;
      case 'tag_constraint':
        return `Tag ${rule.tag_id}: ${words(rule.disposition)}`;
      case 'egress_rule':
        return `Egress to ${rule.destination_class} through ${rule.allowed_provider_routes.join(', ')}, from policy revision ${rule.required_policy_revision}`;
    }
  }
</script>

{#snippet progress(source: { loaded: boolean; loading: boolean; error: string; items: unknown[] }, empty: string)}
  {#if source.error}
    <p class="routing-error" role="alert">{source.error}</p>
  {:else if source.loaded && source.items.length === 0}
    <p class="routing-empty" role="status">{empty}</p>
  {:else if !source.loaded}
    <p class="routing-loading" role="status">Reading…</p>
  {/if}
{/snippet}

{#snippet more(source: { next?: string; loading: boolean; load: (cursor?: string) => Promise<void> }, label: string)}
  {#if source.next}
    <button class="routing-more" type="button" disabled={source.loading} onclick={() => void source.load(source.next)}>{label}</button>
  {/if}
{/snippet}

<section class="routing" aria-label="Schema routing">
  <header class="routing-header">
    <h2>Schema routing</h2>
    <button class="routing-refresh" type="button" onclick={load} disabled={loading || !reader}>{loading ? 'Reading…' : 'Refresh'}</button>
  </header>
  {#if !reader}
    <p class="routing-disconnected" role="status">Not connected yet.</p>
  {:else}
    <section class="routing-decisions" aria-label="Routing decisions">
      <h3>Decisions</h3>
      <p class="routing-note">A shadow decision is only recorded. It does not route or block anything.</p>
      {@render progress(decisions, 'No routing decisions recorded yet.')}
      {#if decisions.items.length}
        <ol class="routing-list">
          {#each decisions.items as entry (entry.decision_id)}
            {@const operation = entry.operation_ref}
            <li class="routing-decision outcome-{entry.gate_result.outcome}" class:shadow={entry.shadow_mode}>
              <h4>{operation.plugin_id}.{operation.method_key}</h4>
              <dl class="routing-facts">
                <div><dt>Outcome</dt><dd class="routing-outcome">{words(entry.gate_result.outcome)}</dd></div>
                <div><dt>Mode</dt><dd>{entry.shadow_mode ? 'Shadow' : 'Enforced'}</dd></div>
                {#if entry.gate_result.diagnostic}
                  <div><dt>Reason</dt><dd>{entry.gate_result.diagnostic.detail}</dd></div>
                {/if}
                <div>
                  <dt>Tag</dt>
                  <dd>
                    {#if entry.resolved_tag}
                      {entry.resolved_tag.name} (revision {entry.resolved_tag.revision})
                    {:else if entry.classification_proposal?.tag}
                      {entry.classification_proposal.tag}, proposed and not resolved
                    {:else}
                      None
                    {/if}
                  </dd>
                </div>
                {#if entry.classification_proposal}
                  <div>
                    <dt>Proposed by</dt>
                    <dd>{words(entry.classification_proposal.asserted_origin)}, {entry.classification_origin_verified ? 'verified' : 'not verified'}</dd>
                  </div>
                {/if}
                <div><dt>Policy revision</dt><dd>{entry.policy_revision ?? 'None'}</dd></div>
                <div><dt>Capability</dt><dd>{operation.required_capability ?? 'None'}</dd></div>
                <div><dt>Principal</dt><dd>{entry.verified_identity.principal_id}</dd></div>
                {#if entry.verified_identity.project_scope}
                  <div><dt>Project</dt><dd>{entry.verified_identity.project_scope}</dd></div>
                {/if}
                <div><dt>Schema</dt><dd>{operation.schema_version}, {short(operation.schema_hash)}</dd></div>
                <div><dt>Subid</dt><dd>{operation.subid}</dd></div>
                {#if entry.openflow_binding}
                  <div><dt>OpenFlow binding</dt><dd>{entry.openflow_binding.binding_id} (revision {entry.openflow_binding.revision})</dd></div>
                {/if}
                <div>
                  <dt>Execution</dt>
                  <dd>{entry.execution_ref ? `${entry.execution_ref.operation_id}, ${entry.execution_ref.outcome ?? 'no outcome recorded'}` : 'None linked'}</dd>
                </div>
              </dl>
              {#if operation.schema_field_tags.length}
                <details class="routing-fields">
                  <summary>{operation.schema_field_tags.length} schema field tag{operation.schema_field_tags.length === 1 ? '' : 's'}</summary>
                  <ul>
                    {#each operation.schema_field_tags as path (path)}<li>{path}</li>{/each}
                  </ul>
                </details>
              {/if}
              {#if entry.canonical_mappings.length}
                <details class="routing-mappings">
                  <summary>{entry.canonical_mappings.length} compliance mapping{entry.canonical_mappings.length === 1 ? '' : 's'}</summary>
                  <ul>
                    {#each entry.canonical_mappings as mapped, index (index)}
                      <li>{mapped.mapping_id}, {words(mapped.direction)}, {mapped.resolved ? 'resolved' : 'not resolved'} ({mapped.source})</li>
                    {/each}
                  </ul>
                </details>
              {/if}
            </li>
          {/each}
        </ol>
      {/if}
      {@render more(decisions, 'Load more decisions')}
    </section>

    <section class="routing-tags" aria-label="Schema tags">
      <h3>Schema tags</h3>
      {@render progress(tags, 'No schema tags registered yet.')}
      {#if tags.items.length}
        <ul class="routing-list">
          {#each tags.items as entry (entry.tag_id)}
            <li class="routing-tag">
              <h4>{entry.name}</h4>
              <p>{entry.description}</p>
              <dl class="routing-facts">
                <div><dt>Tag</dt><dd>{entry.tag_id}, revision {entry.revision}</dd></div>
                <div><dt>Default</dt><dd>{entry.default_disposition ? words(entry.default_disposition) : 'None'}</dd></div>
                {#if entry.openflow_binding}
                  <div><dt>OpenFlow binding</dt><dd>{entry.openflow_binding.binding_id} (revision {entry.openflow_binding.revision})</dd></div>
                {/if}
              </dl>
              {#if entry.associations.length}
                <ul class="routing-associations" aria-label="Tagged methods">
                  {#each entry.associations as link (`${link.plugin_id}.${link.method_key}.${link.schema_hash}`)}
                    <li>{link.plugin_id}.{link.method_key}</li>
                  {/each}
                </ul>
              {/if}
            </li>
          {/each}
        </ul>
      {/if}
      {@render more(tags, 'Load more tags')}
    </section>

    <section class="routing-policies" aria-label="Tag policies">
      <h3>Policies</h3>
      {@render progress(policies, 'No policies authored yet.')}
      {#if policies.items.length}
        <ul class="routing-list">
          {#each policies.items as entry (entry.policy_id)}
            <li class="routing-policy" class:revoked={!entry.active}>
              <h4>{entry.policy_id}</h4>
              <p>{describe(entry.rule)}</p>
              <dl class="routing-facts">
                <div><dt>State</dt><dd>{entry.active ? 'Active' : `Revoked: ${entry.revocation_reason ?? 'no reason recorded'}`}</dd></div>
                <div><dt>Revision</dt><dd>{entry.revision}</dd></div>
                <div><dt>Compliance mappings</dt><dd>{entry.canonical_mappings.length}</dd></div>
              </dl>
            </li>
          {/each}
        </ul>
      {/if}
      {@render more(policies, 'Load more policies')}
    </section>
  {/if}
</section>
