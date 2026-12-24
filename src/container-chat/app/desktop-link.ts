import type { Spec } from '@json-render/core';
import { DESKTOP_PROTOCOL, DesktopWire, type DisplayRecord } from '../desktop/wire';
import { applyDesktopPatches } from '../desktop/xfce-catalog';

const stateLabel: Record<string, string> = {
  starting: 'Starting the desktop',
  ready: 'Desktop ready',
  viewOnly: 'View only',
  interrupted: 'Desktop interrupted',
  denied: 'Desktop denied',
  unavailable: 'Desktop unavailable',
  busy: 'Desktop busy',
  inUse: 'Desktop already in use',
  off: 'Desktop off',
  outcomeUnknown: 'Desktop outcome unknown',
  disconnected: 'Desktop disconnected'
};

const WORKING: Record<string, true> = { starting: true, ready: true, viewOnly: true };
/** One desktop turn may outlive the chat's default; six hours is the door's ceiling. */
const TURN_SECONDS = 6 * 60 * 60;
const CHUNK = 0x8000;

function decode64(value: string): Uint8Array {
  const raw = atob(value);
  const bytes = new Uint8Array(raw.length);
  for (let index = 0; index < raw.length; index += 1) bytes[index] = raw.charCodeAt(index);
  return bytes;
}

function encode64(bytes: Uint8Array): string {
  let raw = '';
  for (let index = 0; index < bytes.length; index += CHUNK) {
    raw += String.fromCharCode(...bytes.subarray(index, index + CHUNK));
  }
  return btoa(raw);
}

/**
 * One admitted desktop carried by its own chat turn. The door mixes `data-xfce`
 * tab parts into that turn's chunked body; actions return on the same URL.
 */
export class DesktopLink {
  readonly ended: Promise<void>;
  #resolveEnded!: () => void;
  #turn = crypto.randomUUID();
  #abort = new AbortController();
  #wire = new DesktopWire();
  #spec: Spec | null = null;
  #onSpec: ((spec: Spec | null) => void) | undefined;
  #notify: ((note: string) => void) | undefined;
  #failed = false;
  #note = 'Opening the desktop';

  private constructor() {
    this.ended = new Promise<void>((resolve) => { this.#resolveEnded = resolve; });
    void this.#load();
  }

  static connect(): DesktopLink {
    return new DesktopLink();
  }

  async #load(): Promise<void> {
    try {
      const response = await fetch('/api/chat', {
        method: 'POST',
        headers: { 'content-type': 'application/json', accept: 'text/event-stream' },
        cache: 'no-store',
        signal: this.#abort.signal,
        body: JSON.stringify({
          id: this.#turn,
          desktop: true,
          messages: [{
            id: crypto.randomUUID(),
            role: 'user',
            parts: [{ type: 'text', text: 'Show my desktop.' }]
          }],
          mode: 'ui_render',
          options: { semantic_search: false, keep_memory: false, max_seconds: TURN_SECONDS }
        })
      });
      if (!response.ok || !response.body) throw new Error(`Desktop turn refused (${response.status})`);
      await this.#read(response.body);
      this.#setNote('Desktop disconnected');
    } catch {
      if (!this.#abort.signal.aborted) {
        this.#failed = true;
        this.#setNote('Desktop unavailable');
      }
    } finally {
      this.#spec = null;
      this.#onSpec?.(null);
      this.#resolveEnded();
    }
  }

  /** Read the turn's SSE body until the door ends it. */
  async #read(body: ReadableStream<Uint8Array>): Promise<void> {
    const reader = body.getReader();
    const decoder = new TextDecoder();
    let buffer = '';
    for (;;) {
      const { value, done } = await reader.read();
      if (done) return;
      buffer += decoder.decode(value, { stream: true }).replaceAll('\r\n', '\n');
      for (let split = buffer.indexOf('\n\n'); split >= 0; split = buffer.indexOf('\n\n')) {
        const block = buffer.slice(0, split);
        buffer = buffer.slice(split + 2);
        this.#event(block);
      }
    }
  }

  #event(block: string): void {
    let kind = 'message';
    const data: string[] = [];
    for (const line of block.split('\n')) {
      if (!line || line.startsWith(':')) continue;
      const colon = line.indexOf(':');
      const field = colon < 0 ? line : line.slice(0, colon);
      const value = colon < 0 ? '' : line.slice(colon + 1).replace(/^ /, '');
      if (field === 'event') kind = value;
      else if (field === 'data') data.push(value);
    }
    if (!data.length) return;
    const text = data.join('\n');
    if (kind !== 'message') return;
    if (text === '[DONE]') return;
    let chunk: unknown;
    try { chunk = JSON.parse(text); } catch { return; }
    if (!chunk || typeof chunk !== 'object') return;
    const { type } = chunk as { type?: unknown };
    if (type === 'error') {
      const errorText = 'errorText' in chunk && typeof chunk.errorText === 'string'
        ? chunk.errorText : 'Desktop unavailable';
      this.#failed = true;
      this.#setNote(errorText);
      return;
    }
    if (type !== 'data-xfce' || !('data' in chunk)) return;
    const data_ = chunk.data;
    if (!data_ || typeof data_ !== 'object' || !('tab' in data_) || typeof data_.tab !== 'string') return;
    this.#tab(data_.tab);
  }

  #tab(base64: string): void {
    let record: DisplayRecord;
    try {
      record = this.#wire.decode(decode64(base64));
    } catch {
      this.#setNote('Desktop record rejected');
      return;
    }
    if (record.type === 'ping') {
      this.#send(this.#wire.encode(record.epoch, { type: 'pong', challenge: record.challenge }));
      return;
    }
    if (record.type === 'state') {
      this.#setNote(stateLabel[record.state] ?? record.state);
      if (!WORKING[record.state]) {
        this.#spec = null;
        this.#onSpec?.(null);
      }
      return;
    }
    if (record.type !== 'patch') return;
    this.#spec = applyDesktopPatches(this.#spec, record.patches);
    this.#onSpec?.(this.#spec);
  }

  #setNote(note: string): void {
    this.#note = note;
    this.#notify?.(note);
  }

  /** Show the current note on attach. Detach on rerender; the turn stays open. */
  attachSpec(onSpec: (spec: Spec | null) => void, notify: (note: string) => void): () => void {
    this.#onSpec = onSpec;
    this.#notify = notify;
    notify(this.#note);
    if (this.#spec) onSpec(this.#spec);
    return () => {
      if (this.#onSpec === onSpec) this.#onSpec = undefined;
      if (this.#notify === notify) this.#notify = undefined;
    };
  }

  /** Dispatch a structured xfceCatalog action back to the live attachment. */
  sendAction(action: string, params: Record<string, unknown> = {}): void {
    if (this.#failed || this.#abort.signal.aborted) return;
    this.#send(this.#wire.encode(0, { type: 'action', action, params }));
  }

  #send(tab: Uint8Array): void {
    void fetch('/api/chat', {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ id: this.#turn, action: encode64(tab) }),
      keepalive: true
    }).catch(() => {});
  }

  /** Explicit Disconnect. Dropping the body releases the attachment. */
  close(): void {
    if (!this.#abort.signal.aborted && !this.#failed) {
      try { this.#send(this.#wire.encode(0, { type: 'disconnect' })); } catch { /* already closed */ }
    }
    this.#abort.abort();
    this.#spec = null;
    this.#onSpec?.(null);
  }
}
