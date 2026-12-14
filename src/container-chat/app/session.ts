import { FeedReducer, type FeedState, type Frame } from '../state/reducer';
import { get, writable, readonly } from 'svelte/store';
import { parseSurface, type PickerSurface } from '../shell/picker';
import { choiceInOptions, isChatMode, parsePickerChoice, type PickerChoice, type PickerOptions } from '../../chat/native-routing';
import type { ChatMode } from '../../chat/chat-mode';
import type { SealedComponent } from '../catalog/sealed-catalog';
import { ReceiptError, type Door, type Receipt } from '../door/types';

/**
 * One browser session against the door (design §3, §4, §5). No polling:
 * - sealed components from `json_render.list_components` load independently of the picker
 *   schema arriving in Subscribe. Neither waits for `fuse.get_catalog`;
 * - state from the Subscribe stream into one reducer; data_loss, disconnect or a catalog
 *   change resets it and hydrates again.
 */

export type Subscribe = (pluginIds: string[], signal?: AbortSignal) => AsyncIterable<Frame>;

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
  }
  status: SessionStatus = 'disconnected';
  private reducer = new FeedReducer();
  private listeners = new Set<(s: FeedState) => void>();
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
      this.replacePicker('Chat picker subscription ended.');
    };
    if (signal?.aborted) return stop();
    signal?.addEventListener('abort', stop, { once: true });
    this.reducer.reset();
    this.catalogHash = '';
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
          if (f.catalog_hash && !this.catalogHash) this.catalogHash = f.catalog_hash;
          else if (f.catalog_hash && f.catalog_hash !== this.catalogHash) {
            resealed = true;
            break;
          }
          // Only the pinned Subscribe stream can supply host controls.
          // applyFrame() also accepts untrusted chat data, so never use its reducer here.
          if (f.plugin_id === 'threetched' && f.schema) {
            clearTimeout(deadline);
            received = true;
            this.replacePicker(f.schema_hash && f.catalog_hash ? parseSurface(f.value) : 'Unpinned chat picker schema.');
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
    if (context !== get(this.current) || this.contextUnknown || this.unknownModels.has(context.mode)) {
      throw new Error('The current chat selection is not confirmed. Refresh before sending.');
    }
    return context.mode;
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
    const selection = result.mode === mode && result.provider === '' && result.model === ''
      ? { mode, provider: '', model: '' }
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
