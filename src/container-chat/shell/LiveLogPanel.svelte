<script lang="ts">
  import { onMount } from 'svelte';
  import { getDesktopSession } from '../app/session';
  import type { HandoffRun, LedgerEntry, ProcfsReading } from './livelog';

  type LiveItem =
    | { key: string; kind: 'ledger'; at: string; entry: LedgerEntry }
    | { key: string; kind: 'handoff'; at: string; run: string; agent: string; status: string; line: string }
    | { key: string; kind: 'procfs'; at: string; text: string };

  let { props: _props }: { props: Record<string, never> } = $props();
  const session = getDesktopSession()();
  const LIVE_LIMIT = 500;
  const LEDGER_LIMIT = 1000;
  const PROCFS_EVERY_MS = 10_000;

  let tab = $state<'live' | 'handoffs' | 'ledger'>('live');
  let paused = $state(false);
  let error = $state('');
  let connected = $state(false);
  let live = $state.raw<LiveItem[]>([]);
  let ledger = $state.raw<LedgerEntry[]>([]);
  let runs = $state.raw<HandoffRun[]>([]);
  let after: number | undefined;
  let seenLine = 0;
  let lastProcfs = 0;
  let pids: Map<number, string> | undefined;
  let controller: AbortController | undefined;
  let stopped = false;

  const when = (stamp: string) => {
    const date = new Date(stamp);
    return Number.isNaN(date.getTime()) ? stamp : date.toLocaleTimeString();
  };
  const short = (text: string | null | undefined) => (text ?? '').slice(0, 8);
  const kb = (value: number) => `${(value / 1024 / 1024).toFixed(1)} GiB`;

  function procfsItem(reading: ProcfsReading): LiveItem {
    const now = new Map(reading.processes.processes.map((p) => [p.pid, p.name]));
    let change = '';
    if (pids) {
      const started = [...now].filter(([pid]) => !pids!.has(pid)).map(([, name]) => name);
      const exited = [...pids].filter(([pid]) => !now.has(pid)).map(([, name]) => name);
      const list = (names: string[]) => names.slice(0, 8).join(', ') + (names.length > 8 ? ` and ${names.length - 8} more` : '');
      if (started.length) change += ` · started ${list(started)}`;
      if (exited.length) change += ` · exited ${list(exited)}`;
    }
    pids = now;
    const { load1, load5, load15 } = reading.loadavg;
    const { used_kb, total_kb } = reading.memory;
    return {
      key: `procfs-${reading.loadavg.observed_at}`,
      kind: 'procfs',
      at: reading.loadavg.observed_at,
      text: `load ${load1.toFixed(2)} ${load5.toFixed(2)} ${load15.toFixed(2)} · memory ${kb(used_kb)} of ${kb(total_kb)} · ${now.size} processes${change}`
    };
  }

  async function follow() {
    while (!stopped) {
      if (paused || !session) {
        await new Promise((resolve) => setTimeout(resolve, 1000));
        continue;
      }
      const current = new AbortController();
      controller = current;
      const wantProcfs = Date.now() - lastProcfs >= PROCFS_EVERY_MS;
      try {
        const page = await session.followLivelog({
          after_event_id: after,
          limit: 200,
          wait_seconds: after === undefined ? 0 : 25,
          handoffs: true,
          procfs: wantProcfs
        }, current.signal);
        if (stopped) return;
        connected = true;
        error = '';
        after = page.tip_event_id;
        const fresh: LiveItem[] = page.entries.map((entry) => ({
          key: `ledger-${entry.event_id}`, kind: 'ledger', at: entry.timestamp, entry
        }));
        if (page.handoffs) {
          runs = page.handoffs;
          for (const run of page.handoffs) {
            for (const line of run.lines) {
              if (line.event_id > seenLine) {
                fresh.push({
                  key: `handoff-${line.event_id}`, kind: 'handoff', at: line.timestamp,
                  run: run.run_id, agent: run.handoff.agent, status: line.status, line: line.line
                });
              }
            }
          }
          seenLine = Math.max(seenLine, ...page.handoffs.flatMap((run) => run.lines.map((line) => line.event_id)));
        }
        if (page.procfs) {
          lastProcfs = Date.now();
          fresh.push(procfsItem(page.procfs));
        }
        if (page.entries.length) ledger = [...page.entries.slice().reverse(), ...ledger].slice(0, LEDGER_LIMIT);
        if (fresh.length) {
          fresh.sort((a, b) => b.at.localeCompare(a.at));
          live = [...fresh, ...live].slice(0, LIVE_LIMIT);
        }
      } catch (reason) {
        if (stopped || current.signal.aborted) return;
        connected = false;
        error = reason instanceof Error ? reason.message : 'The live log could not be read.';
        await new Promise((resolve) => setTimeout(resolve, 5000));
      }
    }
  }

  onMount(() => {
    void follow();
    return () => {
      stopped = true;
      controller?.abort();
    };
  });
</script>

<section class="livelog" aria-label="Live log">
  <header>
    <h2>Live log</h2>
    <span class="meta" role="status">{connected ? (paused ? 'Paused' : 'Streaming') : 'Connecting…'}</span>
    <button type="button" onclick={() => (paused = !paused)} disabled={!session}>{paused ? 'Resume' : 'Pause'}</button>
  </header>
  <p class="note">Everything here derives from the Snowball ledger, except the procfs readings, which are live only and never on the ledger.</p>
  <nav class="tabs" aria-label="Live log tabs">
    <button type="button" aria-pressed={tab === 'live'} onclick={() => (tab = 'live')}>Live</button>
    <button type="button" aria-pressed={tab === 'handoffs'} onclick={() => (tab = 'handoffs')}>Handoffs</button>
    <button type="button" aria-pressed={tab === 'ledger'} onclick={() => (tab = 'ledger')}>Ledger</button>
  </nav>
  {#if !session}
    <p role="status">Not connected yet.</p>
  {:else if error}
    <p role="alert">{error}</p>
  {/if}

  {#if tab === 'live'}
    <ol class="log">
      {#each live as item (item.key)}
        <li class="item-{item.kind}">
          <span class="meta">{when(item.at)}</span>
          {#if item.kind === 'ledger'}
            <span class="tag">ledger</span> {item.entry.plugin_id}{item.entry.method ? `.${item.entry.method}` : ''} {item.entry.kind}{item.entry.status ? ` ${item.entry.status}` : ''} <span class="meta">#{item.entry.event_id} · {short(item.entry.actor_id)}</span>
          {:else if item.kind === 'handoff'}
            <span class="tag">handoff</span> <strong>{item.agent}</strong> <span class="status status-{item.status}">{item.status}</span> {item.line} <span class="meta">{item.run}</span>
          {:else}
            <span class="tag">procfs</span> {item.text}
          {/if}
        </li>
      {:else}
        <li class="meta">Waiting for the first entries…</li>
      {/each}
    </ol>
  {:else if tab === 'handoffs'}
    {#each runs as run (`${run.actor_id}-${run.run_id}`)}
      {@const h = run.handoff}
      <article class="run">
        <h3>{h.task}</h3>
        <p class="meta">{h.agent} · <span class="status status-{h.status}">{h.status}</span> · updated {when(run.updated_at)} · {run.run_id}</p>
        {#if h.needs_owner}<p class="needs"><strong>Needs you:</strong> {h.needs_owner}</p>{/if}
        {#if h.blockers}<p class="blocked"><strong>Blocked:</strong> {h.blockers}</p>{/if}
        {#if h.steps.length}
          <ol class="steps">
            {#each h.steps as step, index (index)}
              <li class="step-{step.state}"><span aria-hidden="true">{step.state === 'done' ? '✓' : step.state === 'working' ? '✱' : '○'}</span> {step.text}</li>
            {/each}
          </ol>
        {/if}
        {#if h.next}<p><strong>Next:</strong> {h.next}</p>{/if}
        {#if h.commits.length}<p class="meta">Commits: {h.commits.join(', ')}</p>{/if}
        <details>
          <summary>Log ({run.lines.length})</summary>
          <ol class="log">
            {#each run.lines.slice().reverse() as line (line.event_id)}
              <li><span class="meta">{when(line.timestamp)}</span> <span class="status status-{line.status}">{line.status}</span> {line.line}</li>
            {/each}
          </ol>
        </details>
      </article>
    {:else}
      <p role="status">No handoffs posted yet.</p>
    {/each}
  {:else}
    <table class="ledger">
      <thead><tr><th>#</th><th>Time</th><th>Plugin.method</th><th>Kind</th><th>Status</th><th>Actor</th></tr></thead>
      <tbody>
        {#each ledger as entry (entry.event_id)}
          <tr>
            <td>{entry.event_id}</td>
            <td>{when(entry.timestamp)}</td>
            <td>{entry.plugin_id}{entry.method ? `.${entry.method}` : ''}</td>
            <td>{entry.kind}</td>
            <td>{entry.status ?? ''}</td>
            <td title={entry.actor_id}>{short(entry.actor_id)}</td>
          </tr>
        {/each}
      </tbody>
    </table>
  {/if}
</section>

<style>
  .livelog {
    border: 3px solid var(--ink, #000);
    background: var(--paper, #fff);
    padding: 0.7rem;
  }
  header {
    display: flex;
    align-items: center;
    gap: 0.7rem;
  }
  header h2 {
    margin: 0;
    flex: 1;
  }
  h3 {
    margin: 0;
  }
  button {
    border: 3px solid var(--ink, #000);
    background: var(--paper, #fff);
    font-weight: 700;
    padding: 0.25rem 0.7rem;
    cursor: pointer;
  }
  .tabs {
    display: flex;
    gap: 0.4rem;
    margin: 0.5rem 0;
  }
  .tabs button[aria-pressed='true'] {
    background: var(--ink, #000);
    color: var(--paper, #fff);
  }
  .note,
  .meta {
    font-size: 0.85rem;
    opacity: 0.75;
  }
  .log {
    list-style: none;
    padding: 0;
    margin: 0;
    font-family: var(--mono, monospace);
    font-size: 0.85rem;
    max-height: 60vh;
    overflow: auto;
  }
  .log li {
    padding: 0.15rem 0;
    border-bottom: 1px solid var(--outline, #ddd);
  }
  .tag {
    font-weight: 700;
    text-transform: uppercase;
    font-size: 0.75rem;
  }
  .item-procfs {
    opacity: 0.85;
  }
  .run {
    border-top: 3px solid var(--ink, #000);
    padding: 0.5rem 0;
  }
  .steps {
    list-style: none;
    padding-left: 0;
  }
  .step-done {
    opacity: 0.75;
  }
  .step-working {
    font-weight: 700;
  }
  .status {
    font-weight: 700;
    text-transform: uppercase;
    font-size: 0.75rem;
  }
  .status-blocked,
  .blocked {
    color: var(--pop-red, #e10600);
  }
  .needs {
    font-weight: 700;
  }
  .ledger {
    width: 100%;
    border-collapse: collapse;
    font-family: var(--mono, monospace);
    font-size: 0.8rem;
  }
  .ledger th,
  .ledger td {
    text-align: left;
    padding: 0.15rem 0.4rem;
    border-bottom: 1px solid var(--outline, #ddd);
  }
</style>
