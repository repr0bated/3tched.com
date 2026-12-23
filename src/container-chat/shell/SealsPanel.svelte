<script lang="ts">
  import { onMount } from 'svelte';
  import { getDesktopSession } from '../app/session';
  import type { SealComment, SealedRun, SealSignature } from './seals';

  let { props: _props }: { props: Record<string, never> } = $props();
  const session = getDesktopSession()();
  let runs = $state.raw<SealedRun[]>([]);
  let hasMore = $state(false);
  let loading = $state(false);
  let error = $state('');
  let loaded = $state(false);
  let controller: AbortController | undefined;
  let drafts = $state<Record<string, string>>({});
  let posting = $state('');
  let commentErrors = $state<Record<string, string>>({});

  async function addComment(eventHash: string) {
    const text = (drafts[eventHash] ?? '').trim();
    if (!session || !text || posting) return;
    posting = eventHash;
    commentErrors[eventHash] = '';
    try {
      await session.commentSeal(eventHash, text);
      drafts[eventHash] = '';
      await load();
    } catch (reason) {
      commentErrors[eventHash] = reason instanceof Error ? reason.message : 'The comment was not saved.';
    } finally {
      posting = '';
    }
  }

  async function load() {
    if (!session) return;
    controller?.abort();
    const current = new AbortController();
    controller = current;
    loading = true;
    error = '';
    try {
      const page = await session.listSeals(current.signal);
      if (controller !== current) return;
      runs = page.runs;
      hasMore = page.has_more;
      loaded = true;
    } catch (reason) {
      if (controller !== current) return;
      error = reason instanceof Error ? reason.message : 'The ledger could not be read.';
    } finally {
      if (controller === current) loading = false;
    }
  }

  onMount(() => {
    void load();
    return () => controller?.abort();
  });

  const short = (hash: string) => hash.slice(0, 12);
  const signed = (signature: SealSignature) =>
    signature.status === 'verified'
      ? `signed ${short(signature.perspective_pubkey)}`
      : signature.status === 'control_plane'
        ? `signed by Malkovich ${short(signature.perspective_pubkey)} (no WireGuard identity)`
        : signature.status === 'invalid'
          ? `signature invalid: ${signature.reason}`
          : 'unsigned';
  const when = (stamp: string) => {
    const date = new Date(stamp);
    return Number.isNaN(date.getTime()) ? stamp : date.toLocaleString();
  };
</script>

{#snippet notes(eventHash: string, comments: SealComment[])}
  <div class="comments">
    {#if comments.length}
      <p class="comments-label">Comments, not part of the sealed record</p>
      <ul>
        {#each comments as comment (comment.comment_id)}
          <li><span class="meta">{comment.author} · {when(comment.created_at)}</span> {comment.text}</li>
        {/each}
      </ul>
    {/if}
    <form onsubmit={(event) => { event.preventDefault(); void addComment(eventHash); }}>
      <label>
        <span class="visually-hidden">Comment on this entry</span>
        <input
          type="text"
          maxlength="4096"
          placeholder="Add a comment (not authoritative)"
          value={drafts[eventHash] ?? ''}
          oninput={(event) => (drafts[eventHash] = event.currentTarget.value)}
        />
      </label>
      <button type="submit" disabled={posting !== '' || !(drafts[eventHash] ?? '').trim()}>
        {posting === eventHash ? 'Saving…' : 'Comment'}
      </button>
    </form>
    {#if commentErrors[eventHash]}<p role="alert">{commentErrors[eventHash]}</p>{/if}
  </div>
{/snippet}

<section class="seals" aria-label="Seals">
  <header>
    <h2>Seals</h2>
    <button type="button" onclick={load} disabled={loading || !session}>{loading ? 'Reading…' : 'Refresh'}</button>
  </header>
  <p class="note">Agents' final reports and their tool calls, as sealed on the Snowball ledger. Signed entries carry the sealing identity's perspective key.</p>
  {#if !session}
    <p role="status">Not connected yet.</p>
  {:else if error}
    <p role="alert">{error}</p>
  {:else if loaded && runs.length === 0}
    <p role="status">No sealed reports yet.</p>
  {:else if !loaded}
    <p role="status">Reading the ledger…</p>
  {/if}
  {#each runs as run (run.run_id)}
    <article class="run">
      {#if run.report}
        {@const r = run.report.seal}
        <h3><span class="status status-{r.status}">{r.status}</span> {r.task}</h3>
        <p class="meta">{r.agent} · {when(run.report.timestamp)} · event {run.report.event_id} · {short(run.report.event_hash)} · {run.report.actor_id} · <span class="sig sig-{run.report.signature.status}">{signed(run.report.signature)}</span></p>
        <p class="summary">{r.summary}</p>
        {#if r.commits.length}
          <p class="meta">Commits: {r.commits.join(', ')}</p>
        {/if}
        {#if r.next}<p><strong>Next:</strong> {r.next}</p>{/if}
        {@render notes(run.report.event_hash, run.report.comments)}
      {:else}
        <h3><span class="status status-open">open</span> {run.run_id}</h3>
        <p class="meta">No final report sealed for this run yet.</p>
      {/if}
      {#if run.tool_calls.length}
        <details>
          <summary>{run.tool_calls.length} tool call{run.tool_calls.length === 1 ? '' : 's'}</summary>
          <ol class="calls">
            {#each run.tool_calls as call (call.event_id)}
              <li class:failed={!call.seal.ok}>
                <p><strong>{call.seal.tool}</strong> {call.seal.ok ? 'ok' : 'failed'} · {call.seal.agent} · {when(call.timestamp)} · {short(call.event_hash)} · <span class="sig sig-{call.signature.status}">{signed(call.signature)}</span></p>
                <pre>{call.seal.input}</pre>
                <pre>{call.seal.outcome}</pre>
                {@render notes(call.event_hash, call.comments)}
              </li>
            {/each}
          </ol>
        </details>
      {/if}
    </article>
  {/each}
  {#if hasMore}<p class="meta">Showing the latest 50 runs.</p>{/if}
</section>

<style>
  .seals {
    border: 3px solid var(--ink, #000);
    background: var(--paper, #fff);
    padding: 0.7rem;
  }
  header {
    display: flex;
    align-items: center;
    justify-content: space-between;
  }
  h2,
  h3 {
    margin: 0;
  }
  header button {
    border: 3px solid var(--ink, #000);
    background: var(--paper, #fff);
    font-weight: 700;
    padding: 0.25rem 0.7rem;
    cursor: pointer;
  }
  .note,
  .meta {
    font-size: 0.85rem;
    opacity: 0.75;
  }
  .run {
    border-top: 3px solid var(--ink, #000);
    padding: 0.5rem 0;
  }
  .summary {
    white-space: pre-wrap;
  }
  .status {
    font-size: 0.8rem;
    text-transform: uppercase;
    border: 2px solid var(--ink, #000);
    padding: 0 0.3rem;
  }
  .status-done {
    background: var(--ink, #000);
    color: var(--paper, #fff);
  }
  .status-blocked {
    background: var(--pop-red, #e10600);
    color: var(--paper, #fff);
  }
  .sig-verified,
  .sig-control_plane {
    font-weight: 700;
  }
  .sig-invalid {
    color: var(--pop-red, #e10600);
    font-weight: 700;
  }
  .comments {
    border-left: 3px dashed var(--outline, #888);
    padding-left: 0.5rem;
    margin: 0.4rem 0;
    font-size: 0.85rem;
  }
  .comments-label {
    font-style: italic;
    opacity: 0.75;
    margin: 0 0 0.2rem;
  }
  .comments ul {
    margin: 0 0 0.3rem;
    padding-left: 1rem;
    font-style: italic;
  }
  .comments form {
    display: flex;
    gap: 0.3rem;
  }
  .comments input {
    flex: 1;
    border: 2px solid var(--ink, #000);
    padding: 0.15rem 0.3rem;
  }
  .comments button {
    border: 2px solid var(--ink, #000);
    background: var(--paper, #fff);
    font-weight: 700;
    cursor: pointer;
  }
  .visually-hidden {
    position: absolute;
    width: 1px;
    height: 1px;
    overflow: hidden;
    clip: rect(0 0 0 0);
    white-space: nowrap;
  }
  .calls {
    padding-left: 1.2rem;
  }
  .calls li.failed strong {
    color: var(--pop-red, #e10600);
  }
  pre {
    white-space: pre-wrap;
    word-break: break-word;
    font-size: 0.8rem;
    margin: 0.2rem 0;
    border-left: 3px solid var(--outline, #888);
    padding-left: 0.4rem;
  }
</style>
