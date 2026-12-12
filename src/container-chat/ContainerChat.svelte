<script lang="ts">
  // The container door's chat. The page is this origin, and the container is
  // the identity, so nothing here mints or sends a credential.
  import { onMount } from "svelte";
  import ChatCanvas from "./shell/ChatCanvas.svelte";
  import ComplianceView from "./compliance/ComplianceView.svelte";
  import { Session } from "./app/session";
  import { createDoor } from "./door/client";
  import "./comic/comic.css";

  let { openChat = false, path = '' }: { openChat?: boolean; path?: string } = $props();
  const compliance = $derived(path.replace(/^\/+|\/+$/g, '') === 'compliance');
  let error = $state('');
  let session = $state<Session | null>(null);
  onMount(() => {
    const abort = new AbortController();
    const { door, subscribe } = createDoor({ baseUrl: window.location.origin });
    const next = new Session(door, subscribe);
    void next.loadComponents().then(
      () => {
        if (abort.signal.aborted) return;
        session = next;
        void next.run(abort.signal);
      },
      (reason: unknown) => {
        if (!abort.signal.aborted) error = reason instanceof Error ? reason.message : 'The sealed catalog could not be loaded.';
      },
    );
    return () => abort.abort();
  });
</script>

{#if error}<p role="alert">{error}</p>{/if}
{#if compliance}
  <ComplianceView components={session?.components ?? []} />
{:else}
  <ChatCanvas {session} {openChat} />
{/if}
