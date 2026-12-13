import { FeedReducer, type FeedState, type Frame } from '../state/reducer';
import { writable, readonly } from 'svelte/store';
import { parseSurface, type PickerSurface } from '../shell/picker';
import { isChatMode } from '../../chat/native-routing';
import type { ChatMode } from '../../chat/chat-mode';
import type { SealedComponent } from '../catalog/sealed-catalog';
import { ReceiptError, type Door, type Receipt } from '../door/types';

/**
 * One browser session against the door (design §3, §4, §5). No polling:
 * - sealed components from `json_render.list_components`, reloaded when a frame reports a new
 *   catalog_hash; schema arrives in the Subscribe stream, so nothing waits for `fuse.get_catalog`;
 * - state from the Subscribe stream into one reducer; data_loss, disconnect or a catalog
 *   change resets it and hydrates again.
 */

export type Subscribe = (pluginIds: string[], signal?: AbortSignal) => AsyncIterable<Frame>;

export type SessionStatus = 'disconnected' | 'connecting' | 'live' | 'stopped' | 'error';


// The mounted door has four bounded execution workers. Keep one free for an
// interactive action while hydration, provider discovery and mode discovery
// share the remaining slots instead of turning excess calls into terminal
// admission refusals.
const MAX_CONCURRENT_DOOR_CALLS = 3;

function inner(r: Receipt): Record<string, unknown> {
  const x = (r.result ?? {}) as Record<string, unknown>;
  return (x.result as Record<string, unknown>) ?? x;
}

/** Terminal feed conditions stop the feed; only these are retried (plugin-feeds.md). */
export function isRetryable(error: unknown): boolean {
  if (error instanceof ReceiptError) return false;
  const code = (error as { code?: string })?.code ?? '';
  return code === 'DATA_LOSS' || code === 'UNAVAILABLE' || code === 'DEADLINE_EXCEEDED';
}

export class Session {
  /** The catalog hash the current feed was hydrated from, taken from its first frame. */
  catalogHash = '';
  components: SealedComponent[] = [];
  mode?: string;
  private surface = writable<PickerSurface | string>('Waiting for the sealed chat picker…');
  readonly picker = readonly(this.surface);
  private generation = 0;
  private selecting = false;
  private contextRead?: Promise<{ mode: ChatMode; allowed: ChatMode[]; project: string }>;

  private replacePicker(value: PickerSurface | string) {
    this.generation++;
    this.contextRead = undefined;
    this.mode = undefined;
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

  async call(plugin: string, method: string, args: unknown = {}): Promise<Receipt> {
    const generation = this.generation;
    await this.acquireCallSlot();
    try {
      if ((plugin === 'project' || plugin === 'threetched') && generation !== this.generation) {
        throw new Error('Chat picker changed before dispatch.');
      }
      return await this.door.callMethod(plugin, method, args);
    } finally {
      this.releaseCallSlot();
    }
  }

  async loadComponents(): Promise<void> {
    const listed = inner(await this.call('json_render', 'list_components', {}));
    this.components = Array.isArray(listed.components) ? (listed.components as SealedComponent[]) : [];
  }

  /** Subscribe and apply frames. Re-hydrates only on a catalog change, DATA_LOSS or a retryable
   * transport error; a stream the server ends cleanly, or any terminal error, stops the feed. */
  async run(signal?: AbortSignal): Promise<void> {
    this.status = 'connecting';
    // The entry point loads the catalog before mounting the canvas. A new
    // hydration is needed only if this feed loses its cursor or reconnects.
    let reload = false;
    let received = false;
    const missing = () => {
      if (!received) {
        received = true;
        this.replacePicker('The chat picker schema was not supplied by this subscription.');
      }
    };
    let deadline = setTimeout(missing, 60_000);
    for (;;) {
      this.reducer.reset();
      if (reload) {
        this.replacePicker('Refreshing the sealed chat picker…');
        received = false;
        clearTimeout(deadline);
        deadline = setTimeout(missing, 60_000);
      }
      let again = false;
      try {
        if (reload) await this.loadComponents();
        this.catalogHash = '';
        for await (const f of this.subscribeFeed([], signal)) {
          if (signal?.aborted) break;
          if (f.kind !== 'heartbeat') this.status = 'live';
          if (f.catalog_hash && !this.catalogHash) this.catalogHash = f.catalog_hash;
          else if (f.catalog_hash && f.catalog_hash !== this.catalogHash) {
            again = true; // catalog changed: reload and hydrate again
            break;
          }
          // Only the pinned Subscribe stream can supply host controls.
          // applyFrame() also accepts untrusted chat data, so never use its reducer here.
          if (f.plugin_id === 'threetched' && f.schema) {
            clearTimeout(deadline);
            received = true;
            this.replacePicker(f.schema_hash && f.catalog_hash ? parseSurface(f.value) : 'Unpinned chat picker schema.');
          } else if (f.kind === 'heartbeat') missing();
          this.applyFrame(f);
        }
      } catch (e) {
        if (!signal?.aborted) {
          again = isRetryable(e);
          if (!again) this.status = 'error';
        }
      }
      if (!again || signal?.aborted) break;
      reload = true;
    }
    if (this.status !== 'error') this.status = 'stopped';
    clearTimeout(deadline);
    this.replacePicker(this.status === 'error' ? 'Chat picker subscription failed.' : 'Chat picker subscription ended.');
  }

  async pickerCall(...[plugin, method, args = {}]:
    | ['threetched', 'PickerOptions']
    | ['threetched', 'PickerSelection' | 'PickerSelect', Record<string, string>]
    | ['project', 'get_context' | 'list']
    | ['project', 'select_context', Record<string, string>]) {
    const generation = this.generation;
    const receipt = await this.call(plugin, method, args);
    if (receipt.outcome !== 'completed') throw new ReceiptError(receipt, 'No completed picker receipt.');
    const result = inner(receipt);
    if (generation !== this.generation) throw new Error('Chat picker changed.');
    return result;
  }

  readContext() {
    if (!this.contextRead) {
      const read = this.fetchContext().finally(() => {
        if (this.contextRead === read) this.contextRead = undefined;
      });
      this.contextRead = read;
    }
    return this.contextRead;
  }

  private async fetchContext() {
    const body = await this.pickerCall('project', 'get_context');
    if (!isChatMode(body.mode) || !Array.isArray(body.allowed_modes) ||
        !body.allowed_modes.every(isChatMode) || !body.allowed_modes.includes(body.mode)) {
      throw new Error('No admitted chat context was returned.');
    }
    const project = typeof body.project_id === 'string' ? body.project_id : '';
    if (body.mode === 'project' && !project) throw new Error('Missing current project.');
    this.mode = body.mode;
    return { mode: body.mode, allowed: body.allowed_modes, project };
  }

  async turnMode() {
    if (this.selecting) throw new Error('Wait for the chat mode selection to finish.');
    return this.mode ?? (await this.readContext()).mode;
  }

  async selectContext(mode: string, project_id?: string) {
    this.selecting = true;
    this.mode = undefined;
    try {
      const result = await this.pickerCall('project', 'select_context', project_id ? { mode, project_id } : { mode });
      if (result.mode !== mode || (result.project_id ?? undefined) !== project_id) {
        throw new Error('The chat context receipt did not match the selection.');
      }
      this.mode = mode;
    } finally {
      this.selecting = false;
    }
  }
}
