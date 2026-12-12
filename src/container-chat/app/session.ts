import { FeedReducer, type FeedState, type Frame } from '../state/reducer';
import type { SealedComponent } from '../catalog/sealed-catalog';
import { ReceiptError, type Door, type Receipt } from '../door/types';

/**
 * One browser session against the door (design §3, §4, §5). No polling, no timers:
 * - sealed components from `json_render.list_components`, reloaded when a frame reports a new
 *   catalog_hash; schema arrives in the Subscribe stream, so nothing waits for `fuse.get_catalog`;
 * - state from the Subscribe stream into one reducer; data_loss, disconnect or a catalog
 *   change resets it and hydrates again.
 */

export type Subscribe = (pluginIds: string[], signal?: AbortSignal) => AsyncIterable<Frame>;

export type SessionStatus = 'disconnected' | 'connecting' | 'live' | 'stopped' | 'error';

/** One authenticated provider profile the sealed picker offers (`<family>.<alias>`), with the
 * models already configured on that profile. The key stays in ZeroClaw; this is the reference. */
export type PickerProfile = { reference: string; label: string; models: string[] };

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
  /** The model of this container's ZeroClaw profile, once the picker reads or sets it. */
  model: string | undefined = undefined;
  /** The selected chat mode, once read from or selected through the project plugin. */
  mode: string | undefined = undefined;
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
    await this.acquireCallSlot();
    try {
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
    for (;;) {
      this.reducer.reset();
      let again = false;
      try {
        if (reload) await this.loadComponents();
        this.catalogHash = '';
        for await (const f of this.subscribeFeed([], signal)) {
          if (signal?.aborted) break;
          if (f.kind !== 'heartbeat') this.status = 'live';
          const s = this.reducer.apply(f);
          for (const l of this.listeners) l(s);
          if (f.catalog_hash && !this.catalogHash) this.catalogHash = f.catalog_hash;
          else if (f.catalog_hash && f.catalog_hash !== this.catalogHash) {
            again = true; // catalog changed: reload and hydrate again
            break;
          }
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
  }

  // ---- model and mode ----
  // Mode and project stay with the project plugin. The model is the authenticated profile the
  // sealed picker already offers (threetched PickerOptions / PickerSelection / PickerSelect):
  // anthropic, openai, opencode, each with its own key. Selecting writes that profile onto the
  // agent for the chosen mode. The picker does not name the agent and does not call config.set.

  private pickerBody(receipt: Receipt, method: string): Record<string, unknown> {
    const body = inner(receipt);
    if (receipt.success === false) {
      throw new Error(typeof body.error === 'string' && body.error ? body.error : (receipt.outcome ?? `${method} refused`));
    }
    return body;
  }
  /** Authenticated profiles the sealed picker offers, each with the models configured on it. */
  async pickerProfiles(): Promise<PickerProfile[]> {
    const body = this.pickerBody(await this.call('threetched', 'PickerOptions', {}), 'PickerOptions');
    const providers = Array.isArray(body.providers) ? body.providers : [];
    const profiles: PickerProfile[] = [];
    for (const entry of providers) {
      if (!entry || typeof entry !== 'object') continue;
      const record = entry as Record<string, unknown>;
      const reference = typeof record.ref === 'string' ? record.ref : '';
      const label = typeof record.label === 'string' ? record.label : reference;
      const models = Array.isArray(record.models) ? record.models.filter((model): model is string => typeof model === 'string' && model.length > 0) : [];
      if (reference && models.length) profiles.push({ reference, label, models });
    }
    return profiles;
  }
  /** The profile and model currently bound for a mode. */
  async pickerSelection(mode: string): Promise<{ provider: string; model: string }> {
    const body = this.pickerBody(await this.call('threetched', 'PickerSelection', { mode }), 'PickerSelection');
    return {
      provider: typeof body.provider === 'string' ? body.provider : '',
      model: typeof body.model === 'string' ? body.model : ''
    };
  }
  /** Bind the mode's agent to an offered profile. One sealed select; the model must be on that profile. */
  async pickerSelect(mode: string, provider: string, model: string): Promise<void> {
    this.pickerBody(await this.call('threetched', 'PickerSelect', { mode, provider, model }), 'PickerSelect');
    this.model = model;
  }
  /** Offered modes and the current mode and project, from the project plugin. */
  async readContext(): Promise<{ allowed: string[]; mode?: string; project_id?: string }> {
    const receipt = await this.call('project', 'get_context', {});
    const body = inner(receipt);
    if (receipt.success === false) {
      throw new Error(typeof body.error === 'string' && body.error ? body.error : (receipt.outcome ?? 'refused'));
    }
    const text = (v: unknown) => (typeof v === 'string' ? v : undefined);
    this.mode = text(body.mode) ?? this.mode;
    return {
      allowed: Array.isArray(body.allowed_modes) ? body.allowed_modes.filter((m): m is string => typeof m === 'string') : [],
      mode: this.mode,
      project_id: text(body.project_id)
    };
  }
  listProjects() {
    return this.call('project', 'list', {});
  }
  async selectContext(mode: string, project_id?: string) {
    const receipt = await this.call('project', 'select_context', project_id ? { mode, project_id } : { mode });
    if (receipt.success !== false) {
      const selected = inner(receipt).mode;
      this.mode = typeof selected === 'string' ? selected : mode;
    }
    return receipt;
  }
}
