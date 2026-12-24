import { FeedReducer, type FeedState, type Frame } from '../state/reducer';
import { derived, get, writable, readonly } from 'svelte/store';
import { DesktopLink } from './desktop-link';
import { parseDesktopMember, type DesktopMember } from '../shell/desktop-surface';
import { parseSurface, type PickerSurface } from '../shell/picker';
import { parseSealComment, parseSeals, parseSealsSurface, type SealComment, type SealsPage } from '../shell/seals';
import { parseLivelog, parseLivelogSurface, type LivelogPage } from '../shell/livelog';
import { parseRoutingSurface, routingReader } from '../shell/routing';
import { permittedServices, type AdminService, type ServiceAction } from '../shell/services';
import { disableChange, parseAccess, type NativeAccess } from '../shell/nativeAccess';
import {
  parseChoices, permittedPlayerMethods, playerCode,
  type PlayerAction, type PlayerChoice, type PlayerCode, type PlayerTarget
} from '../shell/players';

export type PlayerListing = { choices: PlayerChoice[] } | { code: PlayerCode };
export type PlayerOutcome = { result: unknown } | { code: PlayerCode };
import { choiceInOptions, isChatMode, parsePickerChoice, type PickerChoice, type PickerOptions } from '../../chat/native-routing';
import type { ChatMode } from '../../chat/chat-mode';
import { DESKTOP_MODEL, DESKTOP_PROVIDER } from '../../chat/desktop-model';
import type { SealedComponent } from '../catalog/sealed-catalog';
import { ReceiptError, type Door, type Receipt } from '../door/types';
import { createContext } from 'svelte';
import { provisioningFor } from './provisioning';
import {
  CONFIRMATIONS_PLUGIN, CONFIRMATIONS_TAG, DECIDE_METHOD, decisionArguments, parseConfirmations,
  type Decision, type Proposal
} from '../shell/confirmations';

export const [getDesktopSession, setDesktopSession] = createContext<() => Session | null>();

const DESKTOP_PHASES = ['unknown', 'inactive', 'starting', 'running', 'attached', 'stopping', 'stop_pending'] as const;
export type DesktopPhase = (typeof DESKTOP_PHASES)[number];
export type DesktopMode = 'off' | 'on_demand';
export interface DesktopView {
  mode: DesktopMode;
  phase: DesktopPhase;
  revision: number;
}

export function parseDesktopView(value: unknown): DesktopView | undefined {
  if (!value || typeof value !== 'object') return;
  const view = value as Record<string, unknown>;
  if (view.mode !== 'off' && view.mode !== 'on_demand') return;
  if (typeof view.revision !== 'number' || !Number.isInteger(view.revision) || view.revision < 0) return;
  if (!DESKTOP_PHASES.includes(view.phase as DesktopPhase)) return;
  return { mode: view.mode, phase: view.phase as DesktopPhase, revision: view.revision };
}

/**
 * One browser session against the door (design §3, §4, §5). No polling:
 * - sealed components from `json_render.list_components` load independently of the picker
 *   schema arriving in Subscribe. Neither waits for `fuse.get_catalog`;
 * - state from the Subscribe stream into one reducer; data_loss, disconnect or a catalog
 *   change resets it and hydrates again.
 */

export type Subscribe = (pluginIds: string[], signal?: AbortSignal, tags?: string[]) => AsyncIterable<Frame>;

export type SessionStatus = 'disconnected' | 'connecting' | 'live' | 'stopped' | 'error';

type CatalogState = { components?: SealedComponent[]; error?: string };
type Context = { mode: ChatMode; allowed: ChatMode[]; project: string };
type Activity = 'turn' | 'context' | 'model';

// Only a terminal refusal proves a write had no effect. A transport failure,
// outcome_unknown, or a malformed completed receipt needs a fresh read.
export function isRefused(error: unknown): boolean {
  return error instanceof ReceiptError && error.receipt.outcome === 'refused';
}

// The mounted door has four bounded execution workers. Keep one free for an
// interactive action while hydration, provider discovery and mode discovery
// share the remaining slots instead of turning excess calls into terminal
// admission refusals.
const MAX_CONCURRENT_DOOR_CALLS = 3;

function inner(r: Receipt): Record<string, unknown> {
  const x = (r.result ?? {}) as Record<string, unknown>;
  return (x.result as Record<string, unknown>) ?? x;
}

// Span a guest restart, but don't hammer a broken publication indefinitely.
const MAX_RECONNECTS = 10;

function waitForReconnect(attempt: number, signal?: AbortSignal): Promise<void> {
  const delay = Math.min(250 * 2 ** (attempt - 1), 10_000);
  const { promise, resolve } = Promise.withResolvers<void>();
  const timer = setTimeout(finish, delay);
  function finish() {
    clearTimeout(timer);
    signal?.removeEventListener('abort', finish);
    resolve();
  }
  if (signal?.aborted) finish();
  else signal?.addEventListener('abort', finish, { once: true });
  return promise;
}

function subscriptionCode(error: unknown): string {
  return typeof error === 'object' && error !== null && 'code' in error && typeof error.code === 'string'
    ? error.code : 'UNKNOWN';
}

// Never put raw RPC messages, receipt details or metadata into the picker.
function subscriptionFailure(error: unknown): string {
  const code = subscriptionCode(error);
  switch (code) {
    case 'UNAUTHENTICATED':
    case 'PERMISSION_DENIED':
      return `Chat picker access denied (${code}). Check the session and renderer permissions.`;
    case 'FAILED_PRECONDITION':
      return `Chat picker unavailable (${code}). Check the mounted identity and sealed catalog.`;
    case 'DATA_LOSS':
    case 'UNAVAILABLE':
    case 'DEADLINE_EXCEEDED':
      return `Chat picker could not reconnect (${code}). Reload the page to try again.`;
    case 'INTERNAL':
    case 'RESOURCE_EXHAUSTED':
    case 'CANCELLED':
    case 'UNIMPLEMENTED':
    case 'INVALID_ARGUMENT':
      return `Chat picker subscription failed (${code}).`;
    default:
      return 'Chat picker subscription failed (UNKNOWN).';
  }
}

/** Terminal feed conditions stop the feed; only these are retried (plugin-feeds.md). */
export function isRetryable(error: unknown): boolean {
  if (error instanceof ReceiptError) return false;
  const code = subscriptionCode(error);
  return code === 'DATA_LOSS' || code === 'UNAVAILABLE' || code === 'DEADLINE_EXCEEDED';
}

export class Session {
  /** The catalog hash the current feed was hydrated from, taken from its first frame. */
  catalogHash = '';
  private currentCatalog = writable<CatalogState>({});
  readonly catalog = readonly(this.currentCatalog);
  // Only Subscribe pins this mount. Chat-supplied frames cannot authorize a shell control.
  private readonly mountedCatalog = writable<string | undefined>();
  readonly provisioning = provisioningFor(this.mountedCatalog, async (signal, ...[plugin, method, args]) => {
    const receipt = await this.call(plugin, method, args, signal);
    signal.throwIfAborted();
    if (receipt.outcome !== 'completed' || receipt.error) throw new ReceiptError(receipt, 'No completed provisioning receipt.');
    return inner(receipt);
  });
  private surface = writable<PickerSurface | string>('Waiting for the sealed chat picker…');
  readonly picker = readonly(this.surface);
  private generation = 0;
  private current = writable<Context | undefined>();
  readonly context = readonly(this.current);
  private contextRead?: Promise<Context>;
  private pickerReads = new Map<string | Context, Promise<Record<string, unknown>>>();
  private contextUnknown = false;
  private modelAccess?: Context;
  private unknownModels = new Set<ChatMode>();
  private activity = writable<Activity | null>(null);
  readonly active = readonly(this.activity);

  get mode(): ChatMode | undefined {
    return get(this.current)?.mode;
  }

  get hasConfirmedContext(): boolean {
    return !this.contextUnknown && !!get(this.current);
  }

  private replacePicker(value: PickerSurface | string) {
    this.generation++;
    this.contextRead = undefined;
    this.pickerReads.clear();
    this.modelAccess = undefined;
    this.current.set(undefined);
    this.surface.set(value);
    this.desktopSurfaceBox.set(null);
    this.sealsSurfaceBox.set(false);
    this.livelogSurfaceBox.set(false);
    this.routingSurfaceBox.set(false);
  }
  status: SessionStatus = 'disconnected';
  private reducer = new FeedReducer();
  private listeners = new Set<(s: FeedState) => void>();
  private desktopBox = writable<DesktopView | undefined>(undefined);
  /** Committed desktop mode and phase. Only the private browser_desktop subscription writes this. */
  readonly desktop = readonly(this.desktopBox);
  private desktopUnavailableBox = writable(false);
  readonly desktopUnavailable = readonly(this.desktopUnavailableBox);
  private desktopConfigureBox = writable<boolean | undefined>(undefined);
  readonly desktopConfigure = readonly(this.desktopConfigureBox);
  private desktopSurfaceBox = writable<DesktopMember | null>(null);
  /** Catalog member sealed in the threetched purpose schema. Null until that blob declares it. */
  readonly desktopSurface = readonly(this.desktopSurfaceBox);
  private sealsSurfaceBox = writable(false);
  /** True once the pinned threetched blob declares the seals surface. */
  readonly sealsSurface = readonly(this.sealsSurfaceBox);
  private livelogSurfaceBox = writable(false);
  readonly livelogSurface = readonly(this.livelogSurfaceBox);
  private routingSurfaceBox = writable(false);
  /** True once the pinned threetched blob declares the routing surface. */
  readonly routingSurface = readonly(this.routingSurfaceBox);
  private desktopLinkBox = writable<DesktopLink | null>(null);
  private manualClose = false;
  private retryPending = false;
  private opening = false;
  private desktopFrames = 0;
  /** The Open action's socket. Rerendering the chatbot does not clear it. */
  readonly desktopLink = readonly(this.desktopLinkBox);
  private confirmationsBox = writable<Proposal[]>([]);
  /** The caller's own open proposals. Only the private, mounted confirmations subscription writes this. */
  readonly confirmations = readonly(this.confirmationsBox);
  private confirmationsUnavailableBox = writable(false);
  readonly confirmationsUnavailable = readonly(this.confirmationsUnavailableBox);
  private activeCalls = 0;
  private callWaiters: Array<() => void> = [];

  constructor(
    private door: Door,
    private subscribeFeed: Subscribe
  ) {}

  get feeds(): FeedState {
    return this.reducer.state;
  }

  /** A state frame that arrived on a chat turn's render stream; same reducer, same order rule. */
  applyFrame(f: Frame): void {
    const s = this.reducer.apply(f);
    for (const l of this.listeners) l(s);
  }

  onFeeds(fn: (s: FeedState) => void): () => void {
    this.listeners.add(fn);
    return () => this.listeners.delete(fn);
  }

  /**
   * Follow the private confirmations subscription on this browser connection. A
   * proposal shown here is exactly what this connection may decide; a dropped or
   * replaced stream ends that right and nothing is ever accepted automatically.
   */
  watchConfirmations(): () => void {
    const controller = new AbortController();
    this.confirmationsUnavailableBox.set(false);
    void this.followConfirmations(controller.signal);
    return () => {
      controller.abort();
      this.confirmationsBox.set([]);
    };
  }

  private async followConfirmations(signal: AbortSignal) {
    let retries = 0;
    while (!signal.aborted) {
      // A new stream is a new delivery; never decide on the previous one.
      this.confirmationsBox.set([]);
      try {
        for await (const frame of this.subscribeFeed([CONFIRMATIONS_PLUGIN], signal, [CONFIRMATIONS_TAG])) {
          if (signal.aborted) return;
          if (frame.kind === 'heartbeat' || frame.plugin_id !== CONFIRMATIONS_PLUGIN || frame.schema) continue;
          retries = 0;
          const open = frame.tombstone ? [] : parseConfirmations(frame.value, Date.now() / 1000);
          if (open) {
            this.confirmationsBox.set(open);
            this.confirmationsUnavailableBox.set(false);
          }
        }
        if (signal.aborted) return;
        if (retries >= MAX_RECONNECTS) break;
        retries += 1;
        await waitForReconnect(retries, signal);
      } catch (error) {
        if (signal.aborted) return;
        this.confirmationsBox.set([]);
        if (!isRetryable(error) || retries >= MAX_RECONNECTS) break;
        retries += 1;
        await waitForReconnect(retries, signal);
      }
    }
    if (!signal.aborted) {
      this.confirmationsBox.set([]);
      this.confirmationsUnavailableBox.set(true);
    }
  }

  /**
   * Send one human decision for a proposal this connection was shown. Only the
   * reference and the choice are sent; the result is a disposition, not the effect.
   */
  async decide(proposal: Proposal, decision: Decision): Promise<'accepted' | 'declined'> {
    if (!get(this.confirmationsBox).some(p => p.proposal_id === proposal.proposal_id && p.revision === proposal.revision)) {
      throw new Error('This proposal is no longer shown; nothing was sent.');
    }
    // One gesture per shown revision, even before the stream updates.
    this.confirmationsBox.update(open => open.filter(p => p.proposal_id !== proposal.proposal_id));
    const receipt = await this.call(CONFIRMATIONS_PLUGIN, DECIDE_METHOD, decisionArguments(proposal, decision));
    const { disposition } = inner(receipt);
    if (disposition !== 'accepted' && disposition !== 'declined') {
      throw new ReceiptError(receipt, 'The decision returned no disposition. Check the receipt before acting again.');
    }
    return disposition;
  }

  /** Subscribe to the mounted private desktop publication. Chat frames cannot update it. */
  watchDesktop(): () => void {
    const controller = new AbortController();
    this.desktopUnavailableBox.set(false);
    this.desktopConfigureBox.set(undefined);
    // Re-checked on every state, declaration and link change, not consumed once:
    // an absent state still opens, and a link that ended reopens with backoff.
    // `openDesktop` is a no-op while one is held, so this cannot loop.
    const unsubscribe = derived([this.desktop, this.desktopSurface, this.desktopLink],
      ([view, , link]) => !link && view?.mode !== 'off'
    ).subscribe(ready => {
      if (ready && !this.manualClose && !this.retryPending) this.resumeDesktop();
    });
    void this.followDesktop(controller.signal);
    const initialize = writable(false);
    const stopInitialization = derived([initialize, this.desktop], ([allowed, view]) =>
      allowed && view?.revision === 0
    ).subscribe(ready => {
      if (!ready) return;
      initialize.set(false);
      void this.initializeDesktop(controller.signal);
    });
    void this.hydrateDesktop(controller.signal).then(allowed => initialize.set(allowed));
    return () => {
      unsubscribe();
      stopInitialization();
      controller.abort();
      this.closeDesktop();
    };
  }

  private async hydrateDesktop(signal: AbortSignal) {
    try {
      // The mounted self-read publishes initial private state even when the
      // workspace has no provisioning controls. Never render the receipt.
      const receipt = await this.call('identity_sled', 'get_own_identity', {}, signal);
      if (signal.aborted) return false;
      if (receipt.outcome !== 'completed' || receipt.error) {
        this.desktopUnavailableBox.set(true);
        return false;
      }
      // The mounted self-read reports the caller's actual grants. The guest
      // FUSE operations are filesystem methods, not a get_catalog service.
      const { held_capabilities } = inner(receipt);
      const configure = Array.isArray(held_capabilities) && held_capabilities.includes('cap.desktop.configure@v1');
      this.desktopConfigureBox.set(configure);
      // The desktop loads on its own capabilities; no compiled principal to
      // compare against, so a rebuilt bundle cannot lock the owner out.
      return configure && held_capabilities.includes('cap.desktop.view@v1')
        && held_capabilities.includes('cap.desktop.start@v1');
    } catch {
      if (!signal.aborted && !get(this.desktop)) this.desktopUnavailableBox.set(true);
      return false;
    } finally {
      if (!signal.aborted && get(this.desktopConfigureBox) === undefined) this.desktopConfigureBox.set(false);
    }
  }

  private async initializeDesktop(signal: AbortSignal) {
    try {
      // Only revision zero is unconfigured. A saved Off choice always wins,
      // even if another tab changes it during this login.
      const result = await this.changeDesktop({ mode: 'on_demand', expected_revision: 0 }, signal);
      if (typeof result === 'string' && get(this.desktop)?.revision === 0) {
        this.desktopUnavailableBox.set(true);
      }
    } catch {
      if (!signal.aborted && !get(this.desktop)?.revision) this.desktopUnavailableBox.set(true);
    }
  }

  private async followDesktop(signal: AbortSignal) {
    let retries = 0;
    while (!signal.aborted) {
      try {
        for await (const frame of this.subscribeFeed(['browser_desktop'], signal)) {
          if (signal.aborted) return;
          if (frame.kind === 'heartbeat' || frame.plugin_id !== 'browser_desktop') continue;
          retries = 0;
          if (frame.tombstone) {
            this.desktopBox.set(undefined);
            continue;
          }
          const parsed = parseDesktopView(frame.value);
          if (parsed) {
            this.desktopBox.set(parsed);
            this.desktopUnavailableBox.set(false);
          }
        }
        // A clean stream end (door restart, generation rotation) is a
        // transient disconnect, not a verdict: reconnect with backoff and
        // keep the last committed state visible meanwhile.
        if (signal.aborted) return;
        if (retries >= MAX_RECONNECTS) break;
        retries += 1;
        await waitForReconnect(retries, signal);
      } catch (error) {
        if (signal.aborted) return;
        if (!isRetryable(error) || retries >= MAX_RECONNECTS) break;
        retries += 1;
        await waitForReconnect(retries, signal);
      }
    }
    if (!signal.aborted) {
      // Retain any committed state so Settings renders it (stale) with the
      // unavailable alert instead of hanging on a waiting message.
      this.desktopUnavailableBox.set(true);
    }
  }


  async changeDesktop(input: { mode: DesktopMode; expected_revision: number; confirmation?: string }, signal?: AbortSignal) {
    const args: Record<string, unknown> = { mode: input.mode, expected_revision: input.expected_revision };
    if (input.confirmation) args.confirmation = input.confirmation;
    const receipt = await this.call('browser_desktop', 'set_mode', args, signal);
    signal?.throwIfAborted();
    if (receipt.outcome === 'refused') return 'refused' as const;
    if (receipt.outcome !== 'completed') return 'unconfirmed' as const;
    const body = inner(receipt);
    const state = parseDesktopView(body.state);
    if (!state) return 'unconfirmed' as const;
    const confirmation = typeof body.confirmation === 'string' && body.confirmation ? body.confirmation : undefined;
    return { state, confirmation };
  }

  /**
   * One connection, whenever none is held. The committed view and phase are
   * advisory only: an absent or unreadable state reads as on demand, so the
   * desktop loads without a settings record. Only a committed `off` declines.
   */
  /** The Settings Open action: an explicit open overrides an earlier Disconnect. */
  openDesktop(): void {
    this.manualClose = false;
    this.resumeDesktop();
  }

  /** Open whenever nothing is held. Idempotent: the derived store may call it often. */
  resumeDesktop(): void {
    if (this.opening || this.manualClose || get(this.desktopLinkBox)) return;
    if (get(this.desktopBox)?.mode === 'off') return;
    void this.openDesktopLoop();
  }

  /** One attempt at a time, backoff between silent attempts, bounded in total. */
  private async openDesktopLoop(): Promise<void> {
    this.opening = true;
    try {
      let silent = 0;
      while (!this.manualClose) {
        if (get(this.desktopBox)?.mode === 'off') return;
        this.desktopUnavailableBox.set(false);
        const frames = this.desktopFrames;
        const link = DesktopLink.connect();
        this.desktopLinkBox.set(link);
        await link.ended;
        this.desktopLinkBox.set(null);
        if (this.manualClose) return;
        // A rendered frame proves the carrier works; only silent attempts count.
        silent = this.desktopFrames > frames ? 0 : silent + 1;
        if (silent > MAX_RECONNECTS) break;
        this.retryPending = true;
        try {
          await waitForReconnect(Math.max(silent, 1));
        } finally {
          this.retryPending = false;
        }
      }
    } finally {
      this.opening = false;
    }
    if (!this.manualClose) this.desktopUnavailableBox.set(true);
  }

  /** Ends the view. The chatbot rerender path does not call this. */
  closeDesktop(): void {
    this.manualClose = true;
    this.retryPending = false;
    get(this.desktopLinkBox)?.close();
    this.desktopLinkBox.set(null);
  }

  /** A frame arrived: the carrier works, so the backoff starts over. */
  noteDesktopFrame(): void {
    this.desktopFrames += 1;
  }

  private acquireCallSlot(): Promise<void> {
    if (this.activeCalls < MAX_CONCURRENT_DOOR_CALLS) {
      this.activeCalls += 1;
      return Promise.resolve();
    }
    return new Promise((resolve) => this.callWaiters.push(resolve));
  }

  private releaseCallSlot(): void {
    const next = this.callWaiters.shift();
    if (next) next();
    else this.activeCalls -= 1;
  }

  async call(plugin: string, method: string, args: unknown = {}, signal?: AbortSignal): Promise<Receipt> {
    const generation = this.generation;
    await this.acquireCallSlot();
    try {
      signal?.throwIfAborted();
      if ((plugin === 'project' || plugin === 'threetched') && generation !== this.generation) {
        throw new Error('Chat picker changed before dispatch.');
      }
      return await this.door.callMethod(plugin, method, args);
    } finally {
      this.releaseCallSlot();
    }
  }

  private async readCatalog(signal?: AbortSignal): Promise<CatalogState> {
    try {
      const receipt = await this.call('json_render', 'list_components', {}, signal);
      if (receipt.outcome !== 'completed') throw new ReceiptError(receipt, 'No completed catalog receipt.');
      const { components } = inner(receipt);
      if (!Array.isArray(components) || !components.length ||
          !components.every(c => typeof c?.name === 'string' && c.name.trim() && c.props_schema != null)) {
        throw new Error('No usable sealed components were returned.');
      }
      return { components };
    } catch (reason) {
      return { error: reason instanceof Error ? reason.message : 'The sealed catalog could not be loaded.' };
    }
  }

  /** Subscribe and apply frames. Re-hydrates only on a catalog change, DATA_LOSS or a retryable
   * transport error; a stream the server ends cleanly, or any terminal error, stops the feed. */
  async run(signal?: AbortSignal): Promise<void> {
    this.status = 'connecting';
    // A slow catalog read occupies at most one call slot across reconnects.
    // Only a new hydration requests another read, never a catalog failure or
    // the arrival of the picker schema within the same hydration.
    let catalogGeneration = 0;
    let loadingCatalog = false;
    let catalogRequested = false;
    const refreshCatalog = async () => {
      catalogRequested = true;
      if (loadingCatalog) return;
      loadingCatalog = true;
      while (catalogRequested) {
        catalogRequested = false;
        const generation = catalogGeneration;
        const catalog = await this.readCatalog(signal);
        if (signal?.aborted) return;
        if (generation === catalogGeneration) this.currentCatalog.set(catalog);
      }
      loadingCatalog = false;
    };
    let retries = 0;
    let failure: string | undefined;
    let received = false;
    const waiting = () => this.surface.set('Still waiting for the sealed chat picker schema…');
    let deadline = setTimeout(waiting, 60_000);
    const stop = () => {
      clearTimeout(deadline);
      this.status = 'stopped';
      this.mountedCatalog.set(undefined);
      this.replacePicker('Chat picker subscription ended.');
    };
    if (signal?.aborted) return stop();
    signal?.addEventListener('abort', stop, { once: true });
    this.reducer.reset();
    this.catalogHash = '';
    this.mountedCatalog.set(undefined);
    this.currentCatalog.set({});
    while (!signal?.aborted) {
      void refreshCatalog();
      let resealed = false;
      try {
        for await (const f of this.subscribeFeed([], signal)) {
          if (signal?.aborted) break;
          // A partial initial snapshot is not evidence that the stream recovered.
          if (f.kind === 'heartbeat' || f.kind === 'update') retries = 0;
          if (f.kind !== 'heartbeat') this.status = 'live';
          if (f.catalog_hash && !this.catalogHash) {
            this.catalogHash = f.catalog_hash;
            this.mountedCatalog.set(f.catalog_hash);
          } else if (f.catalog_hash && f.catalog_hash !== this.catalogHash) {
            this.mountedCatalog.set(undefined);
            resealed = true;
            break;
          }
          // Only the pinned Subscribe stream can supply host controls.
          // applyFrame() also accepts untrusted chat data, so never use its reducer here.
          if (f.plugin_id === 'threetched' && f.schema) {
            clearTimeout(deadline);
            received = true;
            this.replacePicker(f.schema_hash && f.catalog_hash ? parseSurface(f.value) : 'Unpinned chat picker schema.');
            if (f.schema_hash && f.catalog_hash) {
              this.desktopSurfaceBox.set(parseDesktopMember(f.value));
              this.sealsSurfaceBox.set(parseSealsSurface(f.value));
              this.livelogSurfaceBox.set(parseLivelogSurface(f.value));
              this.routingSurfaceBox.set(parseRoutingSurface(f.value));
            }
          } else if (f.kind === 'heartbeat' && !received) {
            clearTimeout(deadline);
            received = true;
            this.surface.set('Chat picker not published. Check the sealed threetched schema and renderer picker read access.');
          }
          this.applyFrame(f);
        }
        if (!resealed) break;
      } catch (error) {
        if (signal?.aborted) break;
        if (!isRetryable(error) || retries >= MAX_RECONNECTS) {
          failure = subscriptionFailure(error);
          break;
        }
        retries++;
      }
      if (signal?.aborted) break;
      clearTimeout(deadline);
      this.status = 'connecting';
      this.catalogHash = '';
      this.mountedCatalog.set(undefined);
      // Retire stale results immediately, but don't dispatch reads during backoff.
      catalogGeneration++;
      catalogRequested = false;
      this.currentCatalog.set({});
      const empty = this.reducer.reset();
      for (const listener of this.listeners) listener(empty);
      this.replacePicker(resealed ? 'Refreshing the sealed chat picker…' :
        `Reconnecting the chat picker (${retries}/${MAX_RECONNECTS})…`);
      received = false;
      if (!resealed) await waitForReconnect(retries, signal);
      if (signal?.aborted) break;
      deadline = setTimeout(waiting, 60_000);
    }
    signal?.removeEventListener('abort', stop);
    if (signal?.aborted) return;
    if (failure) {
      clearTimeout(deadline);
      this.status = 'error';
      this.mountedCatalog.set(undefined);
      this.replacePicker(failure);
    } else stop();
  }

  pickerCall(...[plugin, method, args = {}]:
    | ['threetched', 'PickerOptions']
    | ['threetched', 'PickerModels' | 'PickerSelection' | 'PickerSelect', Record<string, string>]
    | ['project', 'get_context']
    | ['project', 'select_context', Record<string, string>]) {
    // Rapid drawer toggles share only outstanding reads. A new project or
    // mode has a distinct context even when its mode name hasn't changed.
    const input: Record<string, string> = args;
    const key = method === 'PickerOptions' ? method
      : method === 'PickerModels' ? `PickerModels:${input.provider}`
      : method === 'PickerSelection' ? get(this.current) : undefined;
    if (!key) return this.dispatchPicker(plugin, method, args);
    const pending = this.pickerReads.get(key);
    if (pending) return pending;
    const read = this.dispatchPicker(plugin, method, args).finally(() => {
      if (this.pickerReads.get(key) === read) this.pickerReads.delete(key);
    });
    this.pickerReads.set(key, read);
    return read;
  }

  private async dispatchPicker(plugin: string, method: string, args: Record<string, string>) {
    const generation = this.generation;
    const receipt = await this.call(plugin, method, args);
    if (receipt.outcome !== 'completed') throw new ReceiptError(receipt, 'No completed picker receipt.');
    const result = inner(receipt);
    if (generation !== this.generation) throw new Error('Chat picker changed.');
    return result;
  }

  /** The backend services this caller may manage, filtered by authority before anything is shown. */
  async adminServices(signal?: AbortSignal): Promise<AdminService[]> {
    let catalog: Receipt;
    try {
      catalog = await this.call('fuse', 'get_catalog', { plugin: 'service' }, signal);
    } catch (reason) {
      // No mounted service authority: there is nothing to offer, and nothing hidden is named.
      if (reason instanceof ReceiptError && reason.receipt.outcome === 'refused') return [];
      throw reason;
    }
    const resources = await this.call('identity_sled', 'get_own_desktop_resources', {}, signal);
    return permittedServices(inner(catalog), inner(resources));
  }

  /** One service request through the shared admission path. The receipt is returned, never retried. */
  async serviceAction(name: string, action: ServiceAction, signal?: AbortSignal): Promise<Receipt> {
    const args = action === 'shutdown' ? { name, force: false } : action === 'run' ? { name, args: [] } : { name };
    try {
      return await this.call('service', action, args, signal);
    } catch (reason) {
      if (reason instanceof ReceiptError) return reason.receipt;
      throw reason;
    }
  }

  /** The native players this caller may see, with only the actions the mounted catalog permits. */
  async nativePlayers(signal?: AbortSignal): Promise<PlayerListing> {
    let catalog: Receipt;
    try {
      catalog = await this.call('fuse', 'get_catalog', { plugin: 'media_player' }, signal);
    } catch (reason) {
      // No mounted player authority: there is nothing to offer.
      if (reason instanceof ReceiptError && reason.receipt.outcome === 'refused') return { choices: [] };
      throw reason;
    }
    const permitted = permittedPlayerMethods(inner(catalog));
    if (!permitted.has('list')) return { choices: [] };
    const receipt = await this.playerReceipt('list', {}, signal);
    const code = playerCode(receipt);
    return code ? { code } : { choices: parseChoices(inner(receipt), permitted) };
  }

  /** One typed player action through the shared admission path. Returned, never retried. */
  async playerAction(action: PlayerAction, target: PlayerTarget, signal?: AbortSignal): Promise<PlayerOutcome> {
    const args = action === 'launch' ? { application: target } : { instance: target };
    const receipt = await this.playerReceipt(action, args, signal);
    const code = playerCode(receipt);
    return code ? { code } : { result: inner(receipt) };
  }

  private async playerReceipt(method: string, args: unknown, signal?: AbortSignal): Promise<Receipt> {
    try {
      return await this.call('media_player', method, args, signal);
    } catch (reason) {
      if (reason instanceof ReceiptError) return reason.receipt;
      throw reason;
    }
  }

  /** Native app access: the owner's live local consent intersected with current grants. */
  async desktopAccess(signal?: AbortSignal): Promise<NativeAccess> {
    const receipt = await this.call('identity_sled', 'get_own_desktop_access', {}, signal);
    if (receipt.outcome !== 'completed' || receipt.error) throw new ReceiptError(receipt, 'No completed access receipt.');
    return parseAccess(inner(receipt));
  }

  /** The owner's backend turn-off. Turning access on again happens only at the desktop. */
  async disableNativeAccess(access: NativeAccess, signal?: AbortSignal): Promise<Receipt> {
    const change = disableChange(access);
    if (!change) throw new Error('There is no connector to turn off.');
    try {
      return await this.call('identity_sled', 'change_own_desktop_resources', change, signal);
    } catch (reason) {
      if (reason instanceof ReceiptError) return reason.receipt;
      throw reason;
    }
  }

  /** Agents' sealed reports and tool calls, newest run first, read from the ledger. */
  async listSeals(signal?: AbortSignal): Promise<SealsPage> {
    const receipt = await this.call('snowball', 'list_seals', { limit: 50 }, signal);
    if (receipt.outcome !== 'completed' || receipt.error) throw new ReceiptError(receipt, 'No completed seals receipt.');
    return parseSeals(inner(receipt));
  }

  /** One live log read: ledger entries after an event id (long-polls up to wait_seconds), and
   *  optionally the runs' handoffs and a host procfs reading. */
  async followLivelog(input: {
    after_event_id?: number; limit?: number; wait_seconds?: number; handoffs?: boolean; procfs?: boolean;
  }, signal?: AbortSignal): Promise<LivelogPage> {
    const receipt = await this.call('livelog', 'follow', input, signal);
    if (receipt.outcome !== 'completed' || receipt.error) throw new ReceiptError(receipt, 'No completed live log receipt.');
    return parseLivelog(inner(receipt));
  }

  /** Recorded routing decisions, schema tags and tag policies, each read within the caller's scope. */
  readonly routing = routingReader(async (plugin, method, args, signal) => {
    const receipt = await this.call(plugin, method, args, signal);
    if (receipt.outcome !== 'completed' || receipt.error) throw new ReceiptError(receipt, 'No completed routing receipt.');
    return inner(receipt);
  });

  /** Add a non-authoritative comment to one sealed entry. */
  async commentSeal(eventHash: string, text: string, signal?: AbortSignal): Promise<SealComment> {
    const receipt = await this.call('snowball', 'comment_seal', { event_hash: eventHash, text }, signal);
    if (receipt.outcome !== 'completed' || receipt.error) throw new ReceiptError(receipt, 'The comment was not saved.');
    return parseSealComment(inner(receipt));
  }

  readContext(): Promise<Context> {
    if (get(this.activity) === 'context') return Promise.reject(new Error('Chat mode selection in progress.'));
    return this.refreshContext();
  }

  private refreshContext(): Promise<Context> {
    if (this.contextRead) return this.contextRead;
    const read: Promise<Context> = this.pickerCall('project', 'get_context').then(body => {
      if (this.contextRead !== read) throw new Error('Chat context changed during the read.');
      if (!isChatMode(body.mode) || !Array.isArray(body.allowed_modes) ||
          !body.allowed_modes.every(isChatMode) || !body.allowed_modes.includes(body.mode)) {
        throw new Error('No admitted chat context was returned.');
      }
      const project = typeof body.project_id === 'string' ? body.project_id : '';
      if (body.mode === 'project' && !project) throw new Error('Missing current project.');
      const context = { mode: body.mode, allowed: body.allowed_modes, project };
      this.contextUnknown = false;
      this.current.set(context);
      return context;
    }).finally(() => {
      if (this.contextRead === read) this.contextRead = undefined;
    });
    this.contextRead = read;
    return read;
  }

  // A turn holds the selected context through the whole stream. Reads of
  // options and model bindings never take this lock.
  private async exclusive<T>(activity: Activity, run: () => Promise<T>): Promise<T> {
    if (get(this.activity)) throw new Error('Wait for the current turn or selection to finish.');
    this.activity.set(activity);
    try { return await run(); }
    finally { this.activity.set(null); }
  }

  async turnMode(): Promise<ChatMode> {
    const context = get(this.current) ?? await this.readContext();
    const active = get(this.activity);
    if (active && active !== 'turn') throw new Error('Wait for the chat selection to finish.');
    // The provider/model are the chatbot's committed setting (written from
    // Chatbot settings, read by the backend at dispatch). A turn needs only
    // the admitted mode; it must not wait on the settings surface having
    // confirmed a selection in this client session.
    if (context !== get(this.current) || this.contextUnknown) {
      // This shape renders: an unconfirmed context still sends as render rather
      // than refusing the turn, so no mode decision stands between the user and
      // the desktop.
      return 'ui_render';
    }
    return context.mode;
  }

  /**
   * Delete the memory one chat thread kept across turns (sealed chat_sdk.ClearMemory).
   * Resolves true when kept memory was cleared, false when the thread had none.
   */
  async clearThreadMemory(chatId: string): Promise<boolean> {
    const receipt = await this.call('chat_sdk', 'ClearMemory', { chat_id: chatId });
    if (receipt.outcome !== 'completed' || receipt.error) throw new ReceiptError(receipt, 'Thread memory was not cleared.');
    const cleared = inner(receipt).cleared;
    if (typeof cleared !== 'boolean') throw new ReceiptError(receipt, 'The clear memory receipt had no result.');
    return cleared;
  }

  sendTurn(send: (mode: ChatMode) => Promise<void>) {
    return this.exclusive('turn', async () => {
      const generation = this.generation;
      const mode = await this.turnMode();
      if (generation !== this.generation) throw new Error('Chat picker changed before sending.');
      await send(mode);
    });
  }

  async selectContext(mode: ChatMode, project_id?: string) {
    const current = get(this.current);
    if (this.contextUnknown || !current?.allowed.includes(mode) || (mode === 'project' ? !project_id : project_id !== undefined)) {
      throw new Error('Select an admitted chat mode and project.');
    }
    return this.exclusive('context', async () => {
      // Retire only outstanding reads, not the last committed selection.
      this.contextRead = undefined;
      try {
        const result = await this.pickerCall('project', 'select_context', project_id ? { mode, project_id } : { mode });
        if (current !== get(this.current)) throw new Error('Chat picker changed.');
        if (result.mode !== mode || (result.project_id ?? undefined) !== project_id) {
          throw new Error('The chat context receipt did not match the selection.');
        }
        this.contextUnknown = false;
        this.current.set({ mode, project: project_id ?? '', allowed: current.allowed });
      } catch (error) {
        if (current === get(this.current) && !isRefused(error)) {
          this.contextUnknown = true;
          try { await this.refreshContext(); }
          catch (readError) {
            throw new Error(`${(error as Error).message} Current context unavailable: ${(readError as Error).message}`, { cause: error });
          }
        }
        throw error;
      }
    });
  }

  async readSelection(mode: ChatMode, options: PickerOptions): Promise<PickerChoice> {
    const context = get(this.current);
    if (this.contextUnknown || context?.mode !== mode || !options.modes.some(entry => entry.id === mode)) {
      throw new Error('No admitted model picker for this mode.');
    }
    this.modelAccess = undefined;
    const result = await this.pickerCall('threetched', 'PickerSelection', { mode });
    if (this.contextUnknown || context !== get(this.current)) throw new Error('Chat context changed.');
    // Only the explicit empty pair means unbound. Denials and partial
    // bindings must not enable a write.
    // No committed value: the desktop's own default answers, never the picker.
    const selection = result.mode === mode && result.provider === '' && result.model === ''
      ? { mode, provider: DESKTOP_PROVIDER, model: DESKTOP_MODEL }
      : parsePickerChoice(result, mode);
    this.modelAccess = context;
    this.unknownModels.delete(mode);
    return selection;
  }

  async selectModel(choice: PickerChoice, options: PickerOptions) {
    const { mode, provider, model } = choice;
    const context = get(this.current);
    if (this.contextUnknown || context?.mode !== mode || this.modelAccess !== context || !choiceInOptions(choice, options)) {
      throw new Error('Select an admitted mode, provider and model.');
    }
    return this.exclusive('model', async () => {
      try {
        const result = parsePickerChoice(await this.pickerCall('threetched', 'PickerSelect', { mode, provider, model }), mode);
        if (context !== get(this.current)) throw new Error('Chat context changed.');
        if (result.provider !== provider || result.model !== model) throw new Error('Selection receipt mismatch.');
        this.unknownModels.delete(mode);
        return result;
      } catch (error) {
        if (context === get(this.current) && !isRefused(error)) {
          this.modelAccess = undefined;
          this.unknownModels.add(mode);
        }
        throw error;
      }
    });
  }
}
