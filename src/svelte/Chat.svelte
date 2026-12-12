<script lang="ts">
  import { untrack } from "svelte";
  import { Chat, type UIMessage } from "@ai-sdk/svelte";
  import type { Spec } from "@json-render/core";
  import type { DoorChatAdapter } from "../chat/door-chat-adapter";
  import { doorChatApi, type DoorChatTarget } from "../chat/door-chat-http";
  import { ChatSession, type ChatRuntime, type ThreadMessage } from "./chat-session";
  import { sessionChatTransport } from "./session-chat-transport";
  import ModeStrip from "./ModeStrip.svelte";
  import SpecRenderer from "./SpecRenderer.svelte";
  import { tryGetRuntime } from "./runtime.svelte";

  let {
    session,
    runtime,
    showModes = true,
  }: {
    session: ChatSession;
    runtime: ChatRuntime;
    showModes?: boolean;
  } = $props();

  // The live runtime applies a mode change; the snapshot prop only reads it.
  const live = tryGetRuntime();
  let draft = $state("");
  let shownScope = "";
  let threadError = $state<string | null>(null);
  let thread = $state.raw(untrack(() => session.current));
  function doorTarget(): DoorChatTarget | null {
    const adapter = runtime.adapter;
    if (adapter.kind !== "remote" || !runtime.context?.mode) return null;
    if (!("door" in adapter) || typeof adapter.door !== "string") return null;
    if (!("chatAuthHeaders" in adapter) || typeof adapter.chatAuthHeaders !== "function") return null;
    // ChatAdapter does not declare the door fields; only the remote adapter has them.
    const remote = adapter as DoorChatAdapter;
    return {
      api: doorChatApi(remote.door),
      mode: runtime.context.mode,
      headers: () => remote.chatAuthHeaders(),
    };
  }

  const conversations = new Map<string, string>();
  function conversationId(scope: string) {
    const known = conversations.get(scope);
    if (known) return known;
    const id = crypto.randomUUID();
    conversations.set(scope, id);
    return id;
  }

  class ConversationChat extends Chat<UIMessage> {
    activeId = "";
    override get id() {
      return this.activeId;
    }
  }

  const chat = new ConversationChat({
    transport: sessionChatTransport(() => session, doorTarget),
  });
  chat.activeId = conversationId(untrack(() => session.scopeKey));

  function toUi(message: ThreadMessage): UIMessage {
    return {
      id: message.id,
      role: message.role === "user" ? "user" : "assistant",
      parts: [{ type: "text", text: message.content }],
    };
  }

  $effect(() => {
    thread = session.current;
    threadError = thread.error;
    return session.subscribe(() => {
      thread = session.current;
      threadError = thread.error;
    });
  });
  $effect(() => {
    if (!live) return;
    const scope = live.scopeKey;
    const apply = () => {
      if (session.scopeKey !== scope || scope === shownScope) return;
      shownScope = scope;
      chat.activeId = conversationId(scope);
      threadError = session.current.error;
      untrack(() => {
        chat.clearError();
        if (chat.status === "submitted" || chat.status === "streaming") void chat.stop();
        chat.messages = session.current.messages.map(toUi);
      });
    };
    apply();
    return session.subscribe(apply);
  });

  const remote = $derived(runtime.adapter.kind === "remote");
  const ready = $derived(runtime.adapter.kind === "local" || !!runtime.context);
  const composerError = $derived(remote ? (chat.error?.message ?? threadError) : threadError);
  const busy = $derived(chat.status === "submitted" || chat.status === "streaming");
  const clearLabel = $derived(runtime.adapter.kind === "local" ? "Start over" : "Clear view");
  const statusLabel = $derived(
    runtime.adapter.kind === "local"
      ? "Local preview"
      : (runtime.context?.mode.replaceAll("_", " ") ?? ""),
  );

  function isRenderedSpec(data: unknown): data is Spec {
    return !!data && typeof data === "object" && !Array.isArray(data) && "root" in data && typeof data.root === "string" && "elements" in data && !!data.elements && typeof data.elements === "object" && !Array.isArray(data.elements);
  }

  function specsOf(message: UIMessage): Spec[] {
    const specs: Spec[] = [];
    for (const part of message.parts) {
      if (part.type !== "data-spec" || !("data" in part) || !isRenderedSpec(part.data)) continue;
      specs.push(part.data);
    }
    return specs;
  }

  async function send() {
    const text = draft;
    if (!ready || busy || !text.trim()) return;
    draft = "";
    await chat.sendMessage({ text });
  }

  function onKeydown(event: KeyboardEvent) {
    if (event.key !== "Enter" || event.shiftKey || event.isComposing) return;
    event.preventDefault();
    void send();
  }

  function clear(event: MouseEvent) {
    session.clear();
    chat.messages = [];
    chat.clearError();
    const field = (event.currentTarget as HTMLElement)
      .closest("section")
      ?.querySelector<HTMLTextAreaElement>("#svelte-chat-message");
    field?.focus();
  }
</script>

<section class="sc-conversation" aria-label="Conversation">
  <div class="sc-thread-toolbar">
    <span class="sc-model">Model selected by server</span>
    {#if chat.messages.length > 0}
      <button
        type="button"
        disabled={busy}
        title="Clear the visible transcript. The server session is retained."
        onclick={clear}
      >{clearLabel}</button>
    {/if}
  </div>
  <div class="sc-messages">
    {#if (remote ? chat.messages.length : thread.messages.length) === 0 && !busy}
      <div class="sc-empty">
        <h2>Start a conversation</h2>
        <p>Type a message below to begin chatting</p>
      </div>
    {:else if remote}
      <div class="sc-thread">
        {#each chat.messages as message (message.id)}
          <article class="sc-message" class:sc-message--user={message.role === "user"}>
            {#each specsOf(message) as spec, index (`${message.id}-spec-${index}`)}
              <SpecRenderer {spec} />
            {/each}
            <p class="sc-message-text">{#each message.parts as part}{#if part.type === "text"}{part.text}{/if}{/each}</p>
          </article>
        {/each}
        {#if busy}<p class="sc-thinking" aria-hidden="true">Thinking…</p>{/if}
      </div>
    {:else}
      <div class="sc-thread">
        {#each thread.messages as message (message.id)}
          <article class="sc-message" class:sc-message--user={message.role === "user"}>
            {#if message.role === "user"}
              <p class="sc-message-text">{message.content}</p>
            {:else}
              {#if message.execution}
                <p class="sc-execution">Tracked {message.execution.tool} · {message.execution.status} · {message.execution.id}</p>
              {/if}
              {#if message.canvasSpec}
                <SpecRenderer spec={message.canvasSpec} />
              {/if}
              <p class="sc-message-text">{message.content}</p>
            {/if}
          </article>
        {/each}
        {#if busy}<p class="sc-thinking" aria-hidden="true">Thinking…</p>{/if}
      </div>
    {/if}
  </div>
  <form
    class="sc-composer-area"
    onsubmit={(event) => {
      event.preventDefault();
      void send();
    }}
  >
    {#if composerError}<p class="sc-error" role="alert">{composerError}</p>{/if}
    <div class="sc-composer">
      <textarea
        id="svelte-chat-message"
        aria-label="Message"
        placeholder="Message"
        bind:value={draft}
        disabled={!ready}
        onkeydown={onKeydown}
      ></textarea>
      <div class="sc-composer-bottom">
        {#if showModes && runtime.adapter.kind === "remote" && live?.chatContext}
          <div class="sc-composer-mode">
            <ModeStrip adapter={runtime.adapter} initialContext={live.chatContext} onContextChange={live.setChatContext} />
          </div>
        {:else}
          <span>{statusLabel}</span>
        {/if}
        <button
          type="submit"
          aria-label={busy ? "Sending" : "Send"}
          disabled={!ready || busy || !draft.trim()}>↑</button
        >
      </div>
    </div>
    <p class="sc-composer-hint">Enter to send · Shift + Enter for a new line</p>
  </form>
  <p class="sr-only" role="status" aria-live="polite">
    {busy ? "Waiting for a response." : "Ready."}
  </p>
</section>
