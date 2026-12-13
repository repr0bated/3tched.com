<script lang="ts">
  import { onDestroy, untrack } from 'svelte';
  import { Chat } from '@ai-sdk/svelte';
  import { buildSpecFromParts, defineRegistry, getTextFromParts, JsonUIProvider, Renderer, type Spec } from '@json-render/svelte';
  import { catalogFromSealed } from '../catalog/sealed-catalog';
  import Select from '../canvas/registry/Select.svelte';
  import { references, referenceAttachment } from './references';
  import { doorChatTransport } from '../../chat/door-chat-http';
  import type { ChatMode } from '../../chat/chat-mode';
  import type { Session } from './session';
  import { stateFrame, statusLabel, turnMeta, turnStatus } from './render-stream';

  let { session, onview, oncomplete }: {
    session: Session;
    onview: (spec: Spec) => void;
    oncomplete: (spec: Spec, mode: ChatMode) => void;
  } = $props();
  const active = $derived(session.active);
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
  let turnMode: ChatMode | undefined;
  let disposed = false;
  let sendError = $state('');
  const chat = new Chat({
    id: crypto.randomUUID(),
    transport: doorChatTransport(() => {
      if (disposed || !turnMode || session.mode !== turnMode) throw new Error('Chat context changed before sending.');
      return { api: '/api/chat', mode: turnMode };
    }),
    onData(part) {
      if (part.type !== 'data-state') return;
      const frame = stateFrame(part.data);
      if (frame) session.applyFrame(frame);
    },
    onFinish({ message, isAbort, isDisconnect, isError }) {
      if (disposed || !turnMode || isAbort || isDisconnect || isError || turnMeta(message.metadata)?.status !== 'complete') return;
      const spec = buildSpecFromParts(message.parts);
      if (spec) oncomplete(spec, turnMode);
    },
  });
  onDestroy(() => { disposed = true; void chat.stop(); });
  let text = $state('');
  const busy = $derived(!!$active || chat.status === 'submitted' || chat.status === 'streaming');
  const latest = $derived(chat.messages.at(-1));
  const meta = $derived(latest?.role === 'assistant' ? turnMeta(latest.metadata) : null);
  const phase = $derived(turnStatus(chat.status, meta, chat.error));
  $effect(() => {
    if (latest?.role !== 'assistant') return;
    const spec = buildSpecFromParts(latest.parts);
    if (spec) untrack(() => onview(spec));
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
  <ol class="msgs" role="log" aria-live="polite" aria-label="Conversation">
    {#each chat.messages as m (m.id)}
      <li class={m.role}>
        {#if m.role === 'user' && m.parts[0]?.type === 'text' && m.parts[1]?.type === 'text'}
          <div class="bubble">
            {m.parts[0].text}
            <details><summary>{m.parts[1].text.split(' (')[0]}</summary><pre>{m.parts[1].text}</pre></details>
          </div>
        {:else}
          <p class="bubble">{getTextFromParts(m.parts)}</p>
        {/if}
      </li>
    {/each}
  </ol>
  {#if phase}<p class="display busy" role="status">{statusLabel(phase, meta?.model)}</p>{/if}
  {#if sendError || chat.error}
    <p class="err" role="alert">{sendError || chat.error?.message || 'The chat request failed.'}</p>
  {/if}
  {#if registry}
    <fieldset disabled={busy} class="attachment">
      <JsonUIProvider initialState={{ reference: attachment }} onStateChange={changes => {
        for (const { path, value } of changes) if (path === '/reference' && typeof value === 'string') attachment = value;
      }}>
        <Renderer {registry} spec={referenceControl} />
      </JsonUIProvider>
    </fieldset>
  {/if}
  <form onsubmit={(e) => { e.preventDefault(); send(); }}>
    <textarea bind:value={text} rows="1" aria-label="Message" placeholder="Type your question…"
      onkeydown={(e) => { if (e.key === 'Enter' && !e.shiftKey) { e.preventDefault(); send(); } }}></textarea>
    <button type="submit" class="display" aria-label="Send" disabled={busy}>Pow!</button>
  </form>
</div>
<style>
  .chat { display: grid; grid-template-rows: 1fr auto auto auto; height: 100%; min-height: 0; }
  .msgs { list-style: none; margin: 0; padding: 0.75rem; overflow: auto; display: flex; flex-direction: column; gap: 0.65rem; min-height: 0; }
  .msgs li { display: flex; }
  .msgs li.user { justify-content: flex-end; }
  .bubble { margin: 0; max-width: min(85%, 68ch); padding: 0.6rem 0.75rem; border: 3px solid var(--ink); font-weight: 700; line-height: 1.35; white-space: pre-wrap; overflow-wrap: anywhere; }
  .assistant .bubble { background: var(--paper); border-radius: 14px 14px 14px 2px; box-shadow: 3px 3px 0 var(--ink); }
  .user .bubble { background: var(--pop-yellow); border-radius: 14px 14px 2px 14px; box-shadow: -3px 3px 0 var(--ink); }
  .busy { margin: 0 0.75rem 0.4rem; }
  .err { margin: 0 0.75rem 0.4rem; color: var(--pop-red); font-weight: 700; }
  .attachment { min-width: 0; border: 0; margin: 0; padding: 0 .5rem; background: var(--paper); font-size: .85rem; }
  .attachment :global(select) { width: 100%; min-width: 0; }
  summary { cursor: pointer; font-weight: normal; }
  pre { font-size: .8rem; white-space: pre-wrap; overflow-wrap: anywhere; }
  form { display: flex; gap: 0.4rem; padding: 0.5rem; background: var(--pop-yellow); border-top: 3px solid var(--ink); }
  textarea { flex: 1; border: 3px solid var(--ink); font: inherit; font-weight: 700; padding: 0.4rem 0.6rem; resize: none; }
  button { border: 3px solid var(--ink); background: var(--pop-red); color: var(--paper); padding: 0 0.9rem; font-size: 1.1rem; box-shadow: 3px 3px 0 var(--ink); cursor: pointer; }
  button:active { transform: translate(3px, 3px); box-shadow: 1px 1px 0 var(--ink); }
</style>
