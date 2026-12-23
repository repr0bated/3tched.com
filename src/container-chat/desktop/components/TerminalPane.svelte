<script lang="ts">
  import type { BaseComponentProps } from '@json-render/svelte';
  import { getDesktopActionDispatcher } from '../action-context';

  interface TerminalProps {
    cwd: string;
    output: string;
    lastExit: number | null;
    running: boolean;
  }

  let { props }: BaseComponentProps<TerminalProps> = $props();
  const dispatch = getDesktopActionDispatcher();
  let cmd = $state('');
  let outputEl = $state<HTMLPreElement>();

  $effect(() => {
    void props.output;
    if (outputEl) {
      outputEl.scrollTop = outputEl.scrollHeight;
    }
  });

  function submit(event: SubmitEvent) {
    event.preventDefault();
    const trimmed = cmd.trim();
    if (!trimmed) return;
    cmd = '';
    dispatch('runCommand', { cmd: trimmed, cwd: props.cwd });
  }
</script>

<div class="terminal-pane">
  <div class="term-meta">
    <span class="cwd">{props.cwd}</span>
    {#if props.lastExit !== null}
      <span class="exit" class:err={props.lastExit !== 0}>exit {props.lastExit}</span>
    {/if}
  </div>
  <pre class="term-output" bind:this={outputEl}>{props.output}</pre>
  <form class="term-input" onsubmit={submit}>
    <span class="prompt" aria-hidden="true">$</span>
    <input
      type="text"
      bind:value={cmd}
      placeholder="Run command in Gnoppix..."
      aria-label="Terminal command"
      disabled={props.running}
    />
    <button type="submit" disabled={props.running}>Run</button>
  </form>
</div>

<style>
  .terminal-pane {
    display: flex;
    flex-direction: column;
    flex: 1;
    min-height: 15rem;
    font-family: monospace;
    font-size: 0.82rem;
  }
  .term-meta {
    display: flex;
    justify-content: space-between;
    padding: 0.25rem 0.6rem;
    font-size: 0.74rem;
    opacity: 0.75;
    border-bottom: 1px solid color-mix(in srgb, var(--paper, #f6f4ef) 12%, transparent);
  }
  .exit.err {
    color: #ff8a80;
  }
  .term-output {
    flex: 1;
    margin: 0;
    padding: 0.6rem;
    overflow: auto;
    max-height: 22rem;
    white-space: pre-wrap;
    word-break: break-word;
    line-height: 1.4;
  }
  .term-input {
    display: flex;
    align-items: center;
    gap: 0.4rem;
    padding: 0.4rem 0.6rem;
    border-top: 1px solid color-mix(in srgb, var(--paper, #f6f4ef) 18%, transparent);
  }
  .prompt {
    opacity: 0.75;
  }
  input {
    flex: 1;
    background: transparent;
    border: none;
    color: inherit;
    font: inherit;
    outline: none;
  }
  button {
    appearance: none;
    border: 1px solid color-mix(in srgb, var(--paper, #f6f4ef) 28%, transparent);
    background: transparent;
    color: inherit;
    font: inherit;
    padding: 0.15rem 0.6rem;
    cursor: pointer;
  }
  button:hover {
    background: color-mix(in srgb, var(--paper, #f6f4ef) 14%, transparent);
  }
</style>
