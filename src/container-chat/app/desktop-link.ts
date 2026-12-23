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

type Stage = {
  frame: number;
  epoch: number;
  canvas: OffscreenCanvas;
  pending: number;
  ended: boolean;
  token: number;
};

/** One admitted desktop socket. A canvas may attach and detach; that does not end the socket. */
export class DesktopLink {
  readonly ended: Promise<void>;
  #resolveEnded: () => void;
  #wire = new DesktopWire();
  #socket: WebSocket;
  #decoded = 0n;
  #token = 0;
  #stage: Stage | undefined;
  #published: OffscreenCanvas | undefined;
  #present: { frame: number; epoch: number } | undefined;
  #canvas: HTMLCanvasElement | undefined;
  #notify: ((note: string) => void) | undefined;
  #spec: Spec | null = null;
  #onSpec: ((spec: Spec | null) => void) | undefined;
  #cursor: ImageBitmap | null = null;
  #cursorAt = { x: 0, y: 0, hotX: 0, hotY: 0 };
  #failed = false;
  #note = 'Opening the desktop';

  private constructor() {
    const { promise, resolve } = Promise.withResolvers<void>();
    this.ended = promise;
    this.#resolveEnded = resolve;
    const url = new URL('/api/desktop', window.location.href);
    url.protocol = url.protocol === 'https:' ? 'wss:' : 'ws:';
    this.#socket = new WebSocket(url, DESKTOP_PROTOCOL);
    this.#socket.binaryType = 'arraybuffer';
    this.#socket.onmessage = (event) => this.#receive(event);
    this.#socket.onerror = () => {
      this.#note = 'Desktop unavailable';
      this.#notify?.(this.#note);
    };
    this.#socket.onclose = () => {
      this.#spec = null;
      this.#onSpec?.(null);
      if (!this.#failed) {
        this.#note = 'Desktop disconnected';
        this.#notify?.(this.#note);
      }
      this.#resolveEnded();
    };
  }

  static connect(): DesktopLink {
    return new DesktopLink();
  }

  /** Show the last published frame. Detach on rerender; the socket stays open. */
  attach(canvas: HTMLCanvasElement, notify: (note: string) => void): () => void {
    this.#canvas = canvas;
    this.#notify = notify;
    notify(this.#note);
    if (this.#blit() && this.#present && this.#socket.readyState === WebSocket.OPEN) {
      const present = this.#present;
      this.#present = undefined;
      this.#socket.send(this.#wire.encode(present.epoch, { type: 'presented', frame: present.frame }));
    }
    return () => {
      if (this.#canvas === canvas) this.#canvas = undefined;
      if (this.#notify === notify) this.#notify = undefined;
    };
  }

  /** Attach a @json-render/svelte SpecStream consumer. Detach on rerender; the socket stays open. */
  attachSpec(onSpec: (spec: Spec | null) => void, notify: (note: string) => void): () => void {
    this.#onSpec = onSpec;
    this.#notify = notify;
    notify(this.#note);
    onSpec(this.#spec);
    return () => {
      if (this.#onSpec === onSpec) this.#onSpec = undefined;
      if (this.#notify === notify) this.#notify = undefined;
    };
  }

  /** Dispatch a structured xfceCatalog action over 3tched.desktop.v1. */
  sendAction(action: string, params: Record<string, unknown> = {}): void {
    if (this.#failed || this.#socket.readyState !== WebSocket.OPEN) return;
    try {
      this.#socket.send(this.#wire.encode(0, { type: 'action', action, params }));
    } catch {
      /* Ignore if wire is not yet ready or already closed. */
    }
  }

  /** Explicit Disconnect. A chatbot rerender must not call this. */
  close(): void {
    this.#stage = undefined;
    this.#present = undefined;
    if (this.#socket.readyState === WebSocket.OPEN) {
      try {
        this.#socket.send(this.#wire.encode(0, { type: 'disconnect' }));
      } catch {
        /* The socket already rejected the session. */
      }
    }
    this.#socket.close();
    this.#cursor?.close();
    this.#cursor = null;
  }

  #credit(epoch: number, size: number) {
    this.#decoded += BigInt(size);
    if (this.#socket.readyState !== WebSocket.OPEN) return;
    this.#socket.send(this.#wire.encode(epoch, { type: 'credit', bytes: this.#decoded }));
  }

  #blit(): boolean {
    const published = this.#published;
    const canvas = this.#canvas;
    if (!published || !canvas) return false;
    canvas.width = published.width;
    canvas.height = published.height;
    const view = canvas.getContext('2d', { alpha: false });
    if (!view) return false;
    view.drawImage(published, 0, 0);
    if (this.#cursor) view.drawImage(this.#cursor, this.#cursorAt.x - this.#cursorAt.hotX, this.#cursorAt.y - this.#cursorAt.hotY);
    return true;
  }

  #publishIfReady() {
    const stage = this.#stage;
    if (!stage || !stage.ended || stage.pending !== 0) return;
    this.#published = stage.canvas;
    this.#present = { frame: stage.frame, epoch: stage.epoch };
    this.#stage = undefined;
    if (!this.#blit() || !this.#present || this.#socket.readyState !== WebSocket.OPEN) return;
    const present = this.#present;
    this.#present = undefined;
    this.#socket.send(this.#wire.encode(present.epoch, { type: 'presented', frame: present.frame }));
  }

  #fail(message: string) {
    this.#failed = true;
    this.#stage = undefined;
    this.#present = undefined;
    this.#note = message;
    this.#notify?.(message);
    this.#socket.close();
  }

  #receive(event: MessageEvent) {
    if (!(event.data instanceof ArrayBuffer)) {
      this.#fail('Desktop record rejected');
      return;
    }
    const bytes = new Uint8Array(event.data);
    let record: DisplayRecord;
    try {
      record = this.#wire.decode(bytes);
      if (record.type === 'ping') {
        this.#socket.send(this.#wire.encode(record.epoch, { type: 'pong', challenge: record.challenge }));
      }
    } catch {
      this.#fail('Desktop record rejected');
      return;
    }
    if (record.type === 'state') {
      this.#note = stateLabel[record.state] ?? record.state;
      this.#notify?.(this.#note);
      if (record.state !== 'starting' && record.state !== 'ready' && record.state !== 'viewOnly') {
        this.#spec = null;
        this.#onSpec?.(null);
      }
      return;
    }
    if (record.type === 'patch') {
      this.#spec = applyDesktopPatches(this.#spec, record.patches);
      this.#onSpec?.(this.#spec);
      return;
    }
    if (record.type === 'begin') {
      const canvas = new OffscreenCanvas(record.width, record.height);
      const ctx = canvas.getContext('2d', { alpha: false });
      if (!ctx) {
        this.#fail('Desktop record rejected');
        return;
      }
      if (record.full) ctx.fillRect(0, 0, record.width, record.height);
      else if (this.#published) ctx.drawImage(this.#published, 0, 0);
      else {
        this.#fail('Desktop record rejected');
        return;
      }
      this.#token += 1;
      this.#stage = {
        frame: record.frame, epoch: record.epoch, canvas, pending: 0, ended: false, token: this.#token
      };
      this.#credit(record.epoch, bytes.byteLength);
      return;
    }
    if (record.type === 'tile') {
      const stage = this.#stage;
      if (!stage || stage.epoch !== record.epoch) {
        this.#fail('Desktop record rejected');
        return;
      }
      const ctx = stage.canvas.getContext('2d', { alpha: false });
      if (!ctx) {
        this.#fail('Desktop record rejected');
        return;
      }
      if (record.encoding === 'rgb24') {
        const image = ctx.createImageData(record.width, record.height);
        const src = record.pixels;
        for (let i = 0, j = 0; i + 2 < src.length; i += 3, j += 4) {
          image.data[j] = src[i];
          image.data[j + 1] = src[i + 1];
          image.data[j + 2] = src[i + 2];
          image.data[j + 3] = 255;
        }
        ctx.putImageData(image, record.x, record.y);
        this.#credit(record.epoch, bytes.byteLength);
        return;
      }
      const token = stage.token;
      const frame = stage.frame;
      const size = bytes.byteLength;
      const point = { x: record.x, y: record.y };
      stage.pending += 1;
      createImageBitmap(new Blob([record.pixels], { type: 'image/png' })).then((bitmap) => {
        const current = this.#stage;
        if (!current || current.token !== token || current.frame !== frame) {
          bitmap.close();
          return;
        }
        current.canvas.getContext('2d', { alpha: false })?.drawImage(bitmap, point.x, point.y);
        bitmap.close();
        current.pending -= 1;
        this.#credit(record.epoch, size);
        this.#publishIfReady();
      }).catch(() => this.#fail('Desktop tile rejected'));
      return;
    }
    if (record.type === 'end') {
      const stage = this.#stage;
      if (!stage || stage.frame !== record.frame) {
        this.#fail('Desktop record rejected');
        return;
      }
      stage.ended = true;
      this.#credit(record.epoch, bytes.byteLength);
      this.#publishIfReady();
      return;
    }
    if (record.type === 'cursor') {
      this.#cursorAt = { x: record.x, y: record.y, hotX: record.hotX, hotY: record.hotY };
      if (record.width === 0 || record.height === 0) {
        this.#credit(record.epoch, bytes.byteLength);
        this.#blit();
        return;
      }
      const rgba = new Uint8ClampedArray(record.rgba);
      createImageBitmap(new ImageData(rgba, record.width, record.height)).then((bitmap) => {
        if (this.#failed || this.#socket.readyState === WebSocket.CLOSED) {
          bitmap.close();
          return;
        }
        this.#cursor?.close();
        this.#cursor = bitmap;
        this.#credit(record.epoch, bytes.byteLength);
        this.#blit();
      }).catch(() => this.#fail('Desktop cursor rejected'));
    }
  }
}
