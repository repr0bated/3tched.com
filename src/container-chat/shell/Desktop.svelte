<script lang="ts" module>
  import { defineCatalog } from '@json-render/core';
  import { defineRegistry, JsonUIProvider, Renderer, schema } from '@json-render/svelte';
  import { z } from 'zod';
  import GalleryControls from './GalleryControls.svelte';
  import DesktopProvisioning from './DesktopProvisioning.svelte';
  import DesktopFrame from './DesktopFrame.svelte';
  import DesktopSettings from './DesktopSettings.svelte';
  import SealsPanel from './SealsPanel.svelte';
  import LiveLogPanel from './LiveLogPanel.svelte';
  import RoutingPanel from './RoutingPanel.svelte';
  import { setRoutingReader } from './routing';
  import ConfirmationShell from './ConfirmationShell.svelte';
  import ServiceAdmin from './ServiceAdmin.svelte';
  import NativeAccess from './NativeAccess.svelte';
  import NativePlayers from './NativePlayers.svelte';
  import { provisioningProps, setProvisioning } from '../app/provisioning';
  import { setDesktopSession } from '../app/session';

  // Never expose provisioning or publication controls to model-authored canvas elements.
  const hostCatalog = defineCatalog(schema, { components: {
    DesktopProvisioning: {
      props: provisioningProps,
      description: 'Review and confirm an authorized human provisioning plan and its Desktop choice.'
    },
    GalleryControls: {
      props: z.strictObject({ view: z.enum(['candidates', 'catalog']) }),
      description: 'Review private candidates and manage shared catalog entries.'
    },
    DesktopSettings: {
      props: z.strictObject({}),
      description: 'Show the committed desktop mode and phase and change them only through the sealed setting.'
    },
    DesktopFrame: {
      props: z.strictObject({}),
      description: 'Admitted desktop. Fills the chatbot canvas background while the workspace is attached.'
    },
    SealsPanel: {
      props: z.strictObject({}),
      description: "Agents' sealed reports with their tool calls, read from the Snowball ledger."
    },
    LiveLogPanel: {
      props: z.strictObject({}),
      description: 'Live log of the Snowball ledger: every entry, agents\' handoffs as they work, and host procfs readings.'
    },
    RoutingPanel: {
      props: z.strictObject({}),
      description: 'Recorded routing decisions with the schema tags and policies behind them, read from the sealed routing methods.'
    },
    ConfirmationShell: {
      props: z.strictObject({}),
      description: 'Show the caller\'s own pending disruptive actions and send an explicit accept or decline.'
    },
    ServiceAdmin: {
      props: z.strictObject({}),
      description: 'List the backend services the caller may manage and send only the permitted actions.'
    },
    NativeAccess: {
      props: z.strictObject({}),
      description: 'Show native app access (local consent intersected with grants) and turn it off. Never turns it on.'
    },
    NativePlayers: {
      props: z.strictObject({}),
      description: 'List the native media players the caller may see and send only their permitted, typed actions.'
    }
  }, actions: {} });
  const { registry } = defineRegistry(hostCatalog, { components: { DesktopProvisioning, DesktopSettings, DesktopFrame, GalleryControls, SealsPanel, LiveLogPanel, RoutingPanel, ConfirmationShell, ServiceAdmin, NativeAccess, NativePlayers } });
</script>

<script lang="ts">
  // The desktop: full-bleed canvas with the floating chat drawer and model
  // picker over it, all on one mounted session. Named for what it composes —
  // it hosts the json-render `Desktop*` elements (DesktopFrame, DesktopSettings,
  // DesktopProvisioning) — not for the SDK layers it sits between:
  //   transport  `src/chat/door-chat-http.ts` (AI SDK `DefaultChatTransport`)
  //   stream     `src/container-chat/app/ChatPanel.svelte` + `render-stream.ts`
  //              (chat-sdk turn chunks, one per door `/api/chat` event)
  //   renderer   `@json-render/svelte` `JsonUIProvider` + `Renderer` here
  import Canvas from '../canvas/Canvas.svelte';
  import ChatPanel from '../app/ChatPanel.svelte';
  import { onDestroy } from 'svelte';
  import { createStateStore } from '@json-render/core';
  import { catalogFromSealed } from '../catalog/sealed-catalog';
  import { galleryFor, setGallery, type Gallery } from '../app/gallery';
  import { comicComponents } from '../canvas/registry';
  import { withComicComponents } from '../catalog/comic-components';
  import ChatDock, { type DockSize } from './ChatDock.svelte';
  import TopBar from './TopBar.svelte';
  import ModelModePicker from './ModelModePicker.svelte';
  import { builtInSkeleton, splitSpec, type Slot } from './skeleton';
  import type { DesktopLink } from '../app/desktop-link';
  import type { Session } from '../app/session';
  import type { ChatMode } from '../../chat/chat-mode';
  import '../canvas/forma.css';
  import { toStateTree } from '../state/reducer';
  import type { Spec } from '@json-render/svelte';
  let { session = null, openChat = false }: { session?: Session | null; openChat?: boolean } = $props();
  // Specs are replaced wholesale, never mutated: keep them out of deep
  // reactive proxies so a streamed rebuild does not pay proxy traversal
  // over the whole element tree on every chunk.
  let spec = $state.raw<Spec | null>(null);
  // A gallery preview has no originating turn. A mode change must never
  // restyle a generator response as an ordinary chat response or vice versa.
  let viewMode = $state<ChatMode>();
  const context = $derived(session?.context);
  const forma = $derived(viewMode !== undefined && viewMode !== 'ui_render' && viewMode === $context?.mode);
  // Gallery mutations happen once on a completed render, never on a partial patch.
  let galleryRevision = $state(0);
  let saveStatus = $state.raw<{ gallery: Gallery; message: string; error?: boolean }>();
  let galleryView = $state<'candidates' | 'catalog'>('candidates');
  const catalog = $derived(session?.catalog);
  const provisioning = $derived(session?.provisioning);
  // The desktop is whatever the link carries. The sealed surface member only
  // declares it (and names the frame); it must not decide whether it shows.
  const desktopDeclared = $derived(session?.desktopSurface);
  const sealsSurface = $derived(session?.sealsSurface);
  const livelogSurface = $derived(session?.livelogSurface);
  const routingSurface = $derived(session?.routingSurface);
  // The sealed surface shown in place of the canvas and gallery, if any.
  let surfaceView = $state<'seals' | 'livelog' | 'routing' | null>(null);
  let ownedLink = $state<DesktopLink | null>(null);
  const background = createStateStore({ view: 'Generated UI' });
  let preferDesktop = $state(false);
  const stopBackground = background.subscribe(() => {
    preferDesktop = background.get('/view') === 'Desktop';
  });
  let toolsOpen = $state(false);
  let toolsVisited = $state(false);
  function toggleTools() {
    toolsOpen = !toolsOpen;
    if (toolsOpen) toolsVisited = true;
    else showProvisioning = false;
  }
  let showProvisioning = $state(false);
  // A streaming turn rebuilds its spec per chunk. Apply the latest spec
  // at most once per animation frame; intermediate patches are superseded
  // before they can trigger layout.
  let pendingTurn: { next: Spec; mode: ChatMode; messageId: string } | undefined;
  let displayedMessage: string | undefined;
  let turnFrame = 0;
  onDestroy(() => {
    stopBackground();
    if (turnFrame) cancelAnimationFrame(turnFrame);
  });
  function showTurn(next: Spec, mode: ChatMode, messageId: string) {
    pendingTurn = { next, mode, messageId };
    if (turnFrame) return;
    turnFrame = requestAnimationFrame(() => {
      turnFrame = 0;
      const turn = pendingTurn;
      pendingTurn = undefined;
      if (!turn) return;
      viewMode = turn.mode;
      spec = turn.next;
      if (turn.messageId !== displayedMessage) {
        displayedMessage = turn.messageId;
        background.set('/view', 'Generated UI');
        toolsOpen = false;
      }
    });
  }
  setProvisioning(() => $provisioning!);
  setDesktopSession(() => session ?? null);
  setRoutingReader(() => session?.routing ?? null);
  const components = $derived($catalog?.components);
  const galleryApi = $derived(session && components ? galleryFor(session) : null);
  // Plugin state for the canvas's read-only /plugins tree: the feed, plus frames a chat turn's
  // render stream carries.
  let feeds = $state<Record<string, unknown>>({});
  $effect(() => {
    const s = session;
    if (!s) return;
    feeds = toStateTree(s.feeds);
    const stopFeeds = s.onFeeds((state) => (feeds = toStateTree(state)));
    const stopDesktop = s.watchDesktop();
    const stopLink = s.desktopLink.subscribe(value => { ownedLink = value; });
    return () => {
      stopFeeds();
      stopDesktop();
      stopLink();
    };
  });
  const skeleton = builtInSkeleton;
  let navHeight = $state(0);
  let topHeight = $state(0);
  const available = $derived.by(() => {
    const names = new Set<string>();
    if (components?.length) {
      for (const { name } of withComicComponents(components)) {
        // Navigation and compliance are shell views, not shareable chat elements.
        if (name !== 'ContainerNavigation' && name !== 'CompliancePage' && Object.hasOwn(comicComponents, name)) names.add(name);
      }
    }
    return names;
  });
  function canPreview(view: Spec) {
    return Object.values(view.elements).every(el => available.has(el.type));
  }
  setGallery(() => ({
    api: galleryApi!, components: components!, feeds, canPreview,
    show: (shown) => {
      viewMode = undefined;
      spec = shown;
      background.set('/view', 'Generated UI');
      toolsOpen = false;
    }
  }));
  async function saveRendering(next: Spec) {
    const gallery = galleryApi;
    if (!gallery) return;
    saveStatus = { gallery, message: 'Saving private candidate…' };
    try {
      if (!canPreview(next)) throw new Error('The reply used an unavailable component. Ask for a view using the current canvas catalog.');
      const saved = await gallery.saveCandidate(next);
      if (gallery === galleryApi) {
        saveStatus = { gallery, message: `Saved “${saved.name}” to your private candidates.` };
        galleryRevision += 1;
      }
    } catch (reason) {
      if (gallery === galleryApi) {
        saveStatus = { gallery, error: true, message: reason instanceof Error ? reason.message : 'The rendering could not be saved.' };
      }
    }
  }
  type Drawer = Extract<Slot, { kind: 'drawer' }>;
  type Row = Extract<Slot, { kind: 'row' }>;
  const drawer = (holds: Drawer['holds']) => skeleton.slots.find((s): s is Drawer => s.kind === 'drawer' && s.holds === holds);
  const picker = $derived(drawer('model_mode'));
  const chat = $derived(drawer('chat'));
  const nav = $derived(skeleton.slots.find((s): s is Row => s.kind === 'row'));
  const views = $derived(splitSpec(spec, nav ? [nav.id] : []));
  const hasCanvas = $derived(!!views.canvas && !!components?.length);
  const showingCanvas = $derived(hasCanvas && (!ownedLink || !preferDesktop));
  const backgroundSelect = $derived(components?.find(component => component.name === 'Select'));
  const backgroundRegistry = $derived(backgroundSelect
    ? defineRegistry(catalogFromSealed([backgroundSelect]), { components: { Select: comicComponents.Select } as never }).registry
    : null);
  const backgroundControl: Spec = { root: 'background', elements: {
    background: { type: 'Select', props: { label: 'Background', name: 'background',
      options: ['Desktop', 'Generated UI'], value: { $bindState: '/view' } } }
  } };
  const navSpec = $derived(nav ? (views.slots[nav.id] ?? null) : null);
  const navigationSpec = {
    root: 'container-navigation',
    elements: {
      'container-navigation': {
        type: 'ContainerNavigation',
        props: { current: 'workspace' }
      }
    }
  } as unknown as Spec;
  // The skeleton's open flags are the starting state; the user's changes stay in memory.
  let pickerOpen = $state(false);
  let chatSize = $state<DockSize>('min');
  let seeded = false;
  $effect(() => {
    if (seeded || !chat) return;
    seeded = true;
    pickerOpen = picker?.open ?? false;
    chatSize = openChat || chat.open ? 'normal' : 'min';
  });
</script>
{#snippet pickerView()}<ModelModePicker {session} ondone={() => (pickerOpen = false)} />{/snippet}
<div class="page" style:--nav-h="{navSpec ? navHeight : 0}px" style:--top-h="{topHeight}px">
  <div class="header" bind:clientHeight={topHeight}>
    <TopBar bind:open={pickerOpen} children={picker ? pickerView : undefined} />
    <Canvas spec={navigationSpec} {components} label="Identity pages" compact />
    {#if session}
      <!-- Trusted shell, host catalog only: generated specs cannot reach it. -->
      <JsonUIProvider>
        <Renderer {registry} spec={{ root: 'confirmations', elements: {
          confirmations: { type: 'ConfirmationShell', props: {} }
        } }} />
      </JsonUIProvider>
    {/if}
  </div>
  <main class="canvas" aria-label="Canvas">
    {#if ownedLink}
      {#key ownedLink}
        <div class="background-frame" hidden={showingCanvas} data-declared={$desktopDeclared ? 'yes' : 'no'}>
          <JsonUIProvider>
            <Renderer {registry} spec={{ root: 'desktop', elements: {
              desktop: { type: 'DesktopFrame', props: {} }
            } }} />
          </JsonUIProvider>
        </div>
      {/key}
    {/if}
    {#if views.canvas && components?.length}
      <div class="background-frame generated" hidden={!showingCanvas}>
        <Canvas spec={views.canvas} {components} {feeds} {forma} />
      </div>
    {/if}
    {#if session}
      <button class="tools" type="button" aria-expanded={toolsOpen} aria-controls="workspace-tools"
        onclick={toggleTools}>
        {toolsOpen ? 'Hide tools' : 'Gallery & tools'}
      </button>
    {/if}
    <div class="column" id="workspace-tools" hidden={!!session && !toolsOpen}>
      {#if !session || toolsVisited}
        {#if ownedLink && hasCanvas && backgroundRegistry}
          <JsonUIProvider store={background}>
            <Renderer registry={backgroundRegistry} spec={backgroundControl} />
          </JsonUIProvider>
        {/if}
        {#if $provisioning}
          <button type="button" aria-expanded={showProvisioning}
            onclick={() => (showProvisioning = !showProvisioning)}>
            {showProvisioning ? 'Hide workspace provisioning' : 'Review workspace provisioning'}
          </button>
        {/if}
        {#if $provisioning && showProvisioning}
          {#key $provisioning}
            <JsonUIProvider>
              <Renderer {registry} spec={{ root: 'provision', elements: {
                provision: { type: 'DesktopProvisioning', props: $provisioning.props }
              } }} />
            </JsonUIProvider>
          {/key}
        {/if}
        {#if session}
          <JsonUIProvider>
            <Renderer {registry} spec={{ root: 'service-admin', elements: {
              'service-admin': { type: 'ServiceAdmin', props: {} }
            } }} />
          </JsonUIProvider>
          <JsonUIProvider>
            <Renderer {registry} spec={{ root: 'native-access', elements: {
              'native-access': { type: 'NativeAccess', props: {} }
            } }} />
          </JsonUIProvider>
          <JsonUIProvider>
            <Renderer {registry} spec={{ root: 'native-players', elements: {
              'native-players': { type: 'NativePlayers', props: {} }
            } }} />
          </JsonUIProvider>
        {/if}
        {#if $sealsSurface || $livelogSurface || $routingSurface}
          <nav class="gallery-switch" aria-label="View">
            <button type="button" aria-pressed={!surfaceView} onclick={() => (surfaceView = null)}>Gallery</button>
            {#if $sealsSurface}
              <button type="button" aria-pressed={surfaceView === 'seals'} onclick={() => (surfaceView = 'seals')}>Seals</button>
            {/if}
            {#if $livelogSurface}
              <button type="button" aria-pressed={surfaceView === 'livelog'} onclick={() => (surfaceView = 'livelog')}>Live log</button>
            {/if}
            {#if $routingSurface}
              <button type="button" aria-pressed={surfaceView === 'routing'} onclick={() => (surfaceView = 'routing')}>Routing</button>
            {/if}
          </nav>
        {/if}
        {#if $sealsSurface && surfaceView === 'seals'}
          <JsonUIProvider>
            <Renderer {registry} spec={{ root: 'seals', elements: {
              seals: { type: 'SealsPanel', props: {} }
            } }} />
          </JsonUIProvider>
        {:else if $livelogSurface && surfaceView === 'livelog'}
          <JsonUIProvider>
            <Renderer {registry} spec={{ root: 'livelog', elements: {
              livelog: { type: 'LiveLogPanel', props: {} }
            } }} />
          </JsonUIProvider>
        {:else if $routingSurface && surfaceView === 'routing'}
          <JsonUIProvider>
            <Renderer {registry} spec={{ root: 'routing', elements: {
              routing: { type: 'RoutingPanel', props: {} }
            } }} />
          </JsonUIProvider>
        {:else if galleryApi}
          <nav class="gallery-switch" aria-label="Gallery">
            <button type="button" aria-pressed={galleryView === 'candidates'} onclick={() => (galleryView = 'candidates')}>Candidates</button>
            <button type="button" aria-pressed={galleryView === 'catalog'} onclick={() => (galleryView = 'catalog')}>Catalog</button>
          </nav>
          {#if saveStatus?.gallery === galleryApi}
            <p class="panel" role={saveStatus.error ? 'alert' : 'status'}>{saveStatus.message}</p>
          {/if}
          {#key galleryApi}
            {#key `${galleryView}:${galleryRevision}`}
              <JsonUIProvider>
                <Renderer {registry} spec={{ root: 'gallery', elements: {
                  gallery: { type: 'GalleryControls', props: { view: galleryView } }
                } }} />
              </JsonUIProvider>
            {/key}
          {/key}
        {:else if $catalog?.error}
          <p role="alert">Canvas and gallery unavailable: {$catalog.error}</p>
        {:else}
          <p role="status">Loading the sealed catalog for canvas and gallery…</p>
        {/if}
      {/if}
    </div>
  </main>
  {#if chat}
    <ChatDock bind:size={chatSize} title="Chat" bottom="{navSpec ? navHeight : 0}px" top="{topHeight}px">
      {#if session}
        <ChatPanel {session} onview={showTurn} oncomplete={saveRendering}>
          {#snippet desktopSettings()}
            <JsonUIProvider>
              <Renderer {registry} spec={{ root: 'desktop-settings', elements: {
                'desktop-settings': { type: 'DesktopSettings', props: {} }
              } }} />
            </JsonUIProvider>
          {/snippet}
        </ChatPanel>
      {:else}
        <p class="placeholder">Not connected yet.</p>
      {/if}
    </ChatDock>
  {/if}
  {#if nav && navSpec}
    <nav class="nav-row" aria-label="Navigation" bind:clientHeight={navHeight}>
      <Canvas spec={navSpec} {components} label="Navigation" compact />
    </nav>
  {/if}
</div>
<style>
  .page {
    min-height: 100vh;
    background: var(--paper);
  }
  .header {
    position: sticky;
    top: 0;
    z-index: 7;
    background: var(--paper);
  }
  .background-frame {
    position: fixed;
    inset: var(--top-h) 0 var(--nav-h);
    z-index: 0;
  }
  .generated { overflow: auto; padding-bottom: 5rem; }
  .tools {
    position: fixed;
    left: .75rem;
    bottom: calc(var(--nav-h) + .5rem);
    z-index: 5;
    border: 3px solid var(--ink);
    background: var(--pop-yellow);
    color: var(--ink);
    padding: .4rem .65rem;
    font-weight: 700;
    cursor: pointer;
  }
  .column {
    position: fixed;
    inset: calc(var(--top-h) + .5rem) auto calc(var(--nav-h) + 4rem) .75rem;
    z-index: 1;
    width: min(36rem, calc(100% - 1.5rem));
    padding: 1rem;
    box-sizing: border-box;
    overflow: auto;
    border: var(--outline);
    background: var(--paper);
  }
  .nav-row {
    position: fixed;
    left: 0;
    right: 0;
    bottom: 0;
    z-index: 4;
    background: var(--ink);
    border-top: var(--outline);
    padding: 0.45rem 0.5rem;
    max-height: 30vh;
    overflow: auto;
  }
  /* Whatever the chatbot puts in the row reads as a strip of panels. */
  .nav-row :global(button) {
    border: 3px solid var(--ink);
    box-shadow: 0 3px 0 var(--paper);
  }
  .placeholder {
    margin: 1rem;
    font-weight: 700;
  }
  .gallery-switch {
    display: flex;
    gap: 0.4rem;
    margin-bottom: 0.6rem;
  }
  .gallery-switch button {
    border: 3px solid var(--ink, #000);
    background: var(--paper, #fff);
    font-weight: 700;
    padding: 0.25rem 0.7rem;
    cursor: pointer;
  }
  .gallery-switch button[aria-pressed='true'] {
    background: var(--pop-red, #e10600);
    color: var(--paper, #fff);
  }
</style>
