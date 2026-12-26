<script lang="ts">
  import { onDestroy, untrack, type Snippet } from 'svelte';
  import { Chat } from '@ai-sdk/svelte';
  import { createStateStore } from '@json-render/core';
  import { buildSpecFromParts, defineRegistry, getTextFromParts, JsonUIProvider, Renderer, type Spec } from '@json-render/svelte';
  import { catalogFromSealed } from '../catalog/sealed-catalog';
  import Select from '../canvas/registry/Select.svelte';
  import Switch from '../canvas/registry/Switch.svelte';
  import Button from '../canvas/registry/Button.svelte';
  import { references, referenceAttachment } from './references';
  import { DEFAULT_TURN_OPTIONS, doorChatTransport, type ChatTurnOptions } from '../../chat/door-chat-http';
  import type { ChatMode } from '../../chat/chat-mode';
  import type { Session } from './session';
  import ChatModeControl from '../shell/ChatModeControl.svelte';
  import { stateFrame, statusLabel, turnMeta, turnStatus } from './render-stream';

  let { session, onview, oncomplete, desktopSettings }: {
    desktopSettings?: Snippet;
    session: Session;
    onview: (spec: Spec, mode: ChatMode, messageId: string) => void;
    oncomplete: (spec: Spec, mode: ChatMode) => void;
  } = $props();
  const active = $derived(session.active);
  const context = $derived(session.context);
  const catalog = $derived(session.catalog);
  const select = $derived($catalog.components?.find(item => item.name === 'Select'));
  const registry = $derived(select ? defineRegistry(catalogFromSealed([select]), { components: { Select } as never }).registry : null);
  const noReference = 'No reference';
  let attachment = $state(noReference);
  const referenceControl: Spec = { root: 'reference', elements: {
    reference: { type: 'Select', props: {
      label: 'Attach a UI example to this message', name: 'reference',
      options: [noReference, ...references.map(item => item.label)],
      placeholder: null, value: { $bindState: '/reference' }, checks: null, validateOn: null
    } }
  } };
  // Semantic search is independent of the thread's mode-based retention.
  const turnTimes = [
    { label: '15 minutes', seconds: 15 * 60 },
    { label: '1 hour', seconds: 60 * 60 },
    { label: '3 hours', seconds: 3 * 60 * 60 },
    { label: '6 hours', seconds: 6 * 60 * 60 }
  ];
  const sealed = (name: string) => $catalog.components?.find(item => item.name === name);
  const controlParts = $derived([sealed('Switch'), sealed('Select'), sealed('Button')]);
  const controlRegistry = $derived(controlParts.every(Boolean)
    ? defineRegistry(catalogFromSealed(controlParts as NonNullable<(typeof controlParts)[number]>[]), {
      components: { Switch, Select, Button } as never
    }).registry
    : null);
  const controls = createStateStore({
    semantic: DEFAULT_TURN_OPTIONS.semantic_search,
    memory: true,
    time: turnTimes.find(item => item.seconds === DEFAULT_TURN_OPTIONS.max_seconds)?.label ?? turnTimes[0].label,
    clear: false
  });
  const controlElements: Spec['elements'] = {
    semantic: { type: 'Switch', props: {
      label: 'Semantic search (Qdrant)', name: 'semantic_search', checked: { $bindState: '/semantic' }
    } },
    memory: { type: 'Switch', props: {
      label: 'Keep thread memory', name: 'keep_memory', checked: { $bindState: '/memory' }
    } },
    clear: { type: 'Button', props: { label: 'Clear thread memory', variant: 'outline', disabled: null },
      on: { press: { action: 'setState', params: { statePath: '/clear', value: true } } } },
    time: { type: 'Select', props: {
      label: 'Session time', name: 'max_seconds', options: turnTimes.map(item => item.label),
      placeholder: null, value: { $bindState: '/time' }, checks: null, validateOn: null
    } }
  };
  // One spec per control, all on the same local state store.
  const controlSpecs: Spec[] = ['semantic', 'clear', 'time'].map(root => ({ root, elements: controlElements }));
  const memorySpec = { root: 'memory', elements: controlElements };
  let clearing = $state(false);
  let clearNote = $state('');
  function turnOptions(): ChatTurnOptions {
    const time = turnTimes.find(item => item.label === controls.get('/time'));
    return {
      semantic_search: controls.get('/semantic') === true,
      keep_memory: controls.get('/memory') !== false,
      max_seconds: (time ?? turnTimes[0]).seconds
    };
  }
  async function clearMemory() {
    if (clearing || busy) return;
    clearing = true;
    clearNote = '';
    try {
      clearNote = await session.clearThreadMemory(chat.id)
        ? 'Thread memory cleared.'
        : 'This thread had no kept memory to clear.';
    } catch (error) {
      clearNote = `Thread memory was not cleared: ${(error as Error).message}`;
    } finally { clearing = false; }
  }
  const stopClearWatch = controls.subscribe(() => {
    if (controls.get('/clear') !== true) return;
    controls.set('/clear', false);
    void clearMemory();
  });
  let turnMode: ChatMode | undefined;
  let disposed = false;
  let sendError = $state('');
  const chat = new Chat({
    id: crypto.randomUUID(),
    transport: doorChatTransport(() => {
      if (disposed || !turnMode || session.mode !== turnMode) throw new Error('Chat context changed before sending.');
      return { api: '/api/chat', mode: turnMode, options: turnOptions() };
    }),
    onData(part) {
      if (part.type !== 'data-state') return;
      const frame = stateFrame(part.data);
      if (frame) session.applyFrame(frame);
    },
    onFinish({ message, isAbort, isDisconnect, isError }) {
      if (disposed || !turnMode || isAbort || isDisconnect || isError || turnMeta(message.metadata)?.status !== 'complete') return;
      const spec = buildSpecFromParts(message.parts);
      if (spec?.elements[spec.root]) {
        // The door emits the receipt's patches immediately before finish.
        // Publish before send() clears turnMode, even when Svelte batches both.
        onview(spec, turnMode, message.id);
        oncomplete(spec, turnMode);
      }
    },
  });
  onDestroy(() => { disposed = true; stopClearWatch(); void chat.stop(); });
  let text = $state('');
  const busy = $derived(!!$active || chat.status === 'submitted' || chat.status === 'streaming');
  const latest = $derived(chat.messages.at(-1));
  const meta = $derived(latest?.role === 'assistant' ? turnMeta(latest.metadata) : null);
  const phase = $derived(turnStatus(chat.status, meta, chat.error));
  $effect(() => {
    const message = latest;
    if (chat.status !== 'streaming' || message?.role !== 'assistant') return;
    const spec = buildSpecFromParts(message.parts);
    const mode = turnMode;
    if (spec?.elements[spec.root] && mode) untrack(() => onview(spec, mode, message.id));
  });

  async function send() {
    const message = text.trim();
    if (busy || !message) return;
    sendError = '';
    try {
      const selected = registry && references.find(item => item.label === attachment);
      await session.sendTurn(async mode => {
        const data = selected ? await referenceAttachment(selected.id) : undefined;
        if (disposed) return;
        if (session.mode !== mode) throw new Error('Chat context changed before sending.');
        turnMode = mode;
        if (text.trim() === message) text = '';
        if (data) {
          attachment = noReference;
          await chat.sendMessage({ parts: [{ type: 'text', text: message }, { type: 'text', text: data }] });
        } else await chat.sendMessage({ text: message });
      });
    } catch (error) {
      sendError = (error as Error).message;
    } finally { turnMode = undefined; }
  }
</script>

<div class="chat">
  <div class="history">
    <ol class="msgs" role="log" aria-live="polite" aria-label="Conversation">
      {#each chat.messages as m (m.id)}
        {@const prose = getTextFromParts(m.parts)}
        <li class={m.role}>
          {#if m.role === 'user' && m.parts[0]?.type === 'text' && m.parts[1]?.type === 'text'}
            <div class="bubble">
              {m.parts[0].text}
              <details><summary>{m.parts[1].text.split(' (')[0]}</summary><pre>{m.parts[1].text}</pre></details>
            </div>
          {:else if prose}
            <p class="bubble">{prose}</p>
          {:else if m.parts.some(part => part.type === 'data-spec')}
            <p class="bubble">View returned on the canvas.</p>
          {:else if turnMeta(m.metadata)?.status === 'complete'}
            <p class="bubble" role="alert">No text or usable canvas was returned. For the workspace display, use Open desktop.</p>
          {/if}
        </li>
      {/each}
    </ol>
    {#if phase}<p class="display busy" role="status">{statusLabel(phase, meta?.model)}</p>{/if}
    {#if sendError || chat.error}
      <p class="err" role="alert">{sendError || chat.error?.message || 'The chat request failed.'}</p>
    {/if}
  </div>
  <details class="settings">
    <summary>Mode &amp; settings</summary>
    <div class="settings-body">
      <ChatModeControl {session} />
      {#if registry}
        <fieldset disabled={busy} class="attachment">
          <JsonUIProvider initialState={{ reference: attachment }} onStateChange={changes => {
            for (const { path, value } of changes) if (path === '/reference' && typeof value === 'string') attachment = value;
          }}>
            <Renderer {registry} spec={referenceControl} />
          </JsonUIProvider>
        </fieldset>
      {/if}
      {#if controlRegistry}
        <fieldset disabled={busy || clearing} class="attachment controls" aria-label="Turn settings">
          <JsonUIProvider store={controls}>
            {#if $context?.mode === 'ui_render'}<Renderer registry={controlRegistry} spec={memorySpec} />{/if}
            {#each controlSpecs as spec (spec.root)}<Renderer registry={controlRegistry} {spec} />{/each}
          </JsonUIProvider>
          <p class="note" role="status" aria-live="polite">{clearing ? 'Clearing thread memory…' : clearNote ||
            ($context?.mode === 'ui_render' ? 'Thread memory follows the switch for this turn.' : 'Thread memory on.')}</p>
        </fieldset>
      {/if}
      {@render desktopSettings?.()}
    </div>
  </details>
  <form onsubmit={(e) => { e.preventDefault(); send(); }}>
    <textarea bind:value={text} rows="1" aria-label="Message" placeholder="Type your question…"
      onkeydown={(e) => { if (e.key === 'Enter' && !e.shiftKey) { e.preventDefault(); send(); } }}></textarea>
    <button type="submit" class="display" aria-label="Send" disabled={busy}>Pow!</button>
  </form>
</div>
<style>
  .chat { display: flex; flex-direction: column; height: 100%; min-height: 0; min-width: 0; }
  .history { flex: 1 1 0; min-height: 0; overflow: auto; overscroll-behavior: contain; }
  .settings { flex: 0 1 auto; max-height: 65%; min-height: 0; overflow: auto; overscroll-behavior: contain; background: var(--paper); border-top: 2px solid var(--ink); }
  .settings > summary { position: sticky; top: 0; z-index: 1; padding: .4rem .7rem; font-size: .9rem; font-weight: 700; background: var(--paper); }
  .settings-body { display: grid; gap: .55rem; padding: .15rem .65rem .65rem; font-size: .85rem; }
  .msgs { list-style: none; margin: 0; padding: 0.75rem; overflow: auto; display: flex; flex-direction: column; gap: 0.65rem; min-height: 0; }
  .msgs li { display: flex; }
  .msgs li.user { justify-content: flex-end; }
  .bubble { margin: 0; max-width: min(85%, 68ch); padding: 0.6rem 0.75rem; border: 3px solid var(--ink); font-weight: 700; line-height: 1.35; white-space: pre-wrap; overflow-wrap: anywhere; }
  .assistant .bubble { background: var(--paper); border-radius: 14px 14px 14px 2px; box-shadow: 3px 3px 0 var(--ink); }
  .user .bubble { background: var(--pop-yellow); border-radius: 14px 14px 2px 14px; box-shadow: -3px 3px 0 var(--ink); }
  .busy { margin: 0 0.75rem 0.4rem; }
  .err { margin: 0 0.75rem 0.4rem; color: var(--pop-red); font-weight: 700; }
  .attachment { min-width: 0; border: 0; margin: 0; padding: 0; background: var(--paper); font-size: .85rem; }
  .attachment :global(select) { width: 100%; min-width: 0; }
  .controls { display: grid; grid-template-columns: repeat(auto-fit, minmax(min(100%, 10rem), 1fr)); gap: .35rem .65rem; align-items: center; }
  .controls :global(.btn) { padding: .2rem .6rem; font-size: .85rem; box-shadow: 2px 2px 0 var(--ink); }
  .note { grid-column: 1 / -1; margin: 0; min-height: 0; }
  .note:empty { display: none; }
  summary { cursor: pointer; font-weight: normal; }
  pre { font-size: .8rem; white-space: pre-wrap; overflow-wrap: anywhere; }
  form { flex: none; display: flex; gap: 0.4rem; padding: 0.5rem; background: var(--pop-yellow); border-top: 3px solid var(--ink); }
  textarea { flex: 1; min-width: 0; min-height: 2.5rem; border: 3px solid var(--ink); font: inherit; font-weight: 700; padding: 0.4rem 0.6rem; resize: none; }
  button { border: 3px solid var(--ink); background: var(--pop-red); color: var(--paper); padding: 0 0.9rem; font-size: 1.1rem; box-shadow: 3px 3px 0 var(--ink); cursor: pointer; }
  button:active { transform: translate(3px, 3px); box-shadow: 1px 1px 0 var(--ink); }
</style>
