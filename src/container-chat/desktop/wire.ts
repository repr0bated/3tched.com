// One binary WebSocket message, not one underlying read. All integers use
// network order: kind:u16, display epoch:u32, sequence:u32, body length:u16.
export const DESKTOP_PROTOCOL = "3tched.desktop.v1";
const HEADER = 12;
const SIDE = 128;
const MAX_SIDE = 3840;
const MAX_SEQUENCE = 0xffff_ffff;
const utf8Decode = new TextDecoder("utf-8", { fatal: true });
const utf8Encode = new TextEncoder();
const states = ["starting", "ready", "viewOnly", "interrupted", "denied", "unavailable",
  "busy", "inUse", "off", "outcomeUnknown", "disconnected"] as const;
const wheels = ["up", "down", "left", "right"] as const;
type Point = { x: number; y: number };
type Size = { width: number; height: number };
type CursorMode = "embedded" | "separate";

export type DesktopJsonPatch = {
  op: "add" | "replace" | "remove";
  path: string;
  value?: unknown;
};

export type DisplayRecord = { epoch: number; sequence: number } & (
  | { type: "state"; state: typeof states[number] }
  | ({ type: "begin"; frame: number; base: number; full: boolean; cursor: CursorMode; tiles: number } & Size)
  | ({ type: "tile"; encoding: "rgb24" | "png"; pixels: Uint8Array } & Point & Size)
  | { type: "end"; frame: number }
  | ({ type: "cursor"; hotX: number; hotY: number; rgba: Uint8Array } & Point & Size)
  | { type: "focus"; accepted: boolean; cancelled: boolean; focus: number }
  | { type: "ping"; challenge: number; acknowledged: number }
  | { type: "patch"; patches: DesktopJsonPatch[] }
);

export type InputEvent =
  | ({ type: "move" } & Point)
  | ({ type: "button"; button: 1 | 2 | 3; down: boolean } & Point)
  | { type: "key"; code: string; down: boolean }
  | ({ type: "wheel"; direction: typeof wheels[number]; steps: number } & Point);

export type TabRecord =
  | { type: "credit"; bytes: bigint }
  | { type: "presented"; frame: number }
  | { type: "resync" }
  | { type: "focusRequest"; frame: number }
  | { type: "release"; focus: number }
  | { type: "input"; focus: number; frame: number; events: readonly InputEvent[] }
  | { type: "pong"; challenge: number }
  | { type: "disconnect" }
  | { type: "action"; action: string; params: Record<string, unknown> };

export class WireError extends Error {
  constructor() {
    super("Invalid desktop record");
  }
}

function check(ok: unknown): asserts ok {
  if (!ok) throw new WireError();
}

// KeyboardEvent.code -> USB HID keyboard page. Never send text, browser key
// numbers, arbitrary guest codes or Escape (the local release gesture).
const usages = new Map<string, number>();
for (const [first, codes] of [
  [0x04, "KeyA KeyB KeyC KeyD KeyE KeyF KeyG KeyH KeyI KeyJ KeyK KeyL KeyM KeyN KeyO KeyP KeyQ KeyR KeyS KeyT KeyU KeyV KeyW KeyX KeyY KeyZ"],
  [0x1e, "Digit1 Digit2 Digit3 Digit4 Digit5 Digit6 Digit7 Digit8 Digit9 Digit0 Enter"],
  [0x2a, "Backspace Tab Space Minus Equal BracketLeft BracketRight Backslash"],
  [0x33, "Semicolon Quote Backquote Comma Period Slash CapsLock F1 F2 F3 F4 F5 F6 F7 F8 F9 F10 F11 F12"],
  [0x49, "Insert Home PageUp Delete End PageDown ArrowRight ArrowLeft ArrowDown ArrowUp NumLock NumpadDivide NumpadMultiply NumpadSubtract NumpadAdd NumpadEnter Numpad1 Numpad2 Numpad3 Numpad4 Numpad5 Numpad6 Numpad7 Numpad8 Numpad9 Numpad0 NumpadDecimal IntlBackslash"],
  [0xe0, "ControlLeft ShiftLeft AltLeft MetaLeft ControlRight ShiftRight AltRight MetaRight"],
] as const) {
  codes.split(" ").forEach((code, index) => usages.set(code, first + index));
}

// Only the matching RGB8, single-image PNG subset is passed to the decoder.
// This bounds decoded geometry before decode, not a substitute for decoding.
function pngTile(data: DataView, start: number, width: number, height: number) {
  check(data.byteLength - start >= 33 && data.getUint32(start) === 0x89504e47 &&
    data.getUint32(start + 4) === 0x0d0a1a0a && data.getUint32(start + 8) === 13 &&
    data.getUint32(start + 12) === 0x49484452 && data.getUint32(start + 16) === width &&
    data.getUint32(start + 20) === height && data.getUint32(start + 24) === 0x08020000 &&
    data.getUint8(start + 28) === 0);
  let pixels = false;
  let offset = start + 33;
  while (data.byteLength - offset >= 12) {
    const size = data.getUint32(offset);
    const kind = data.getUint32(offset + 4);
    check(size <= data.byteLength - offset - 12);
    offset += size + 12;
    if (kind === 0x49454e44) {
      check(pixels && size === 0 && offset === data.byteLength);
      return;
    }
    check(kind === 0x49444154);
    pixels ||= size !== 0;
  }
  throw new WireError();
}

/** A fresh instance per accepted socket. Never reuse this state on reconnect. */
export class DesktopWire {
  #sent = 0;
  #received = 0;
  #epoch = 0;
  #phase: "opening" | "starting" | "ready" | "interrupted" | "closed" = "opening";
  #viewOnly = false;
  #displayBytes = 0n;
  #credited = 0n;
  #challenge = 0;
  #pong = 0;
  #acknowledged = 0;
  #width = 0;
  #height = 0;
  #cursor: CursorMode = "embedded";
  #hotX = -1;
  #hotY = -1;
  #presented = 0;
  #painting = 0;
  #remaining = 0;
  #complete = false;
  readonly #rows = new Uint32Array(MAX_SIDE / SIDE);
  #focus = 0;
  #control: "idle" | "requested" | "active" | "cancelling" | "releasing" = "idle";
  #held = 0n;

  #release() {
    this.#held = 0n;
    this.#control = "idle";
    this.#focus = 0;
  }

  #invalidate() {
    this.#release();
    this.#width = this.#height = this.#presented = this.#painting = this.#remaining = 0;
    this.#complete = false;
    this.#hotX = this.#hotY = -1;
    this.#cursor = "embedded";
  }

  /** Tiles and cursor shapes borrow their message, including nonzero offsets. */
  decode(bytes: Uint8Array): DisplayRecord {
    check(this.#phase !== "closed" && bytes instanceof Uint8Array &&
      bytes.byteLength >= HEADER && bytes.byteLength <= 65536);
    const data = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
    const kind = data.getUint16(0);
    const epoch = data.getUint32(2);
    const sequence = data.getUint32(6);
    const size = data.getUint16(10);
    check(sequence === this.#received + 1 && size === bytes.byteLength - HEADER);
    if (kind !== 2) check(epoch === this.#epoch);
    const media = kind >= 2 && kind <= 5;
    if (media) {
      check(this.#phase === "ready" && this.#displayBytes - this.#credited + BigInt(bytes.byteLength) <= 524288n);
    }
    let record: DisplayRecord;
    switch (kind) {
      case 1: {
        check(size === 1);
        const state = states[data.getUint8(12) - 1];
        check(state !== undefined);
        switch (state) {
          case "starting":
            check(this.#phase === "opening");
            this.#phase = state;
            break;
          case "ready":
            check(this.#phase !== "ready");
            this.#phase = state;
            break;
          case "viewOnly":
            check(!this.#viewOnly && this.#phase === "ready");
            this.#viewOnly = true;
            this.#release();
            break;
          case "interrupted":
            check(this.#phase === "ready");
            this.#invalidate();
            this.#phase = state;
            break;
          default:
            this.#invalidate();
            this.#phase = "closed";
        }
        record = { type: "state", state, epoch, sequence };
        break;
      }
      case 2: {
        check(size === 16);
        const frame = data.getUint32(12), base = data.getUint32(16);
        const width = data.getUint16(20), height = data.getUint16(22);
        const full = data.getUint8(24), mode = data.getUint8(25), tiles = data.getUint16(26);
        check(width > 0 && height > 0 && width <= MAX_SIDE && height <= MAX_SIDE &&
          width * height <= 8_294_400 && full <= 1 && (mode === 1 || mode === 2));
        const cells = Math.ceil(width / SIDE) * Math.ceil(height / SIDE);
        const cursor = mode === 1 ? "embedded" : "separate";
        check(tiles > 0 && tiles <= cells);
        if (full) {
          check(epoch === this.#epoch + 1 && frame === 1 && base === 0 && cells === tiles);
          this.#invalidate();
          this.#epoch = epoch;
          this.#width = width;
          this.#height = height;
          this.#cursor = cursor;
        } else {
          check(epoch === this.#epoch && this.#painting === 0 && this.#presented === base &&
            base > 0 && frame === base + 1 && width === this.#width && height === this.#height &&
            cursor === this.#cursor);
        }
        this.#rows.fill(0);
        this.#remaining = tiles;
        this.#painting = frame;
        record = { type: "begin", epoch, sequence, frame, base, width, height, full: full === 1, cursor, tiles };
        break;
      }
      case 3: {
        check(size >= 9 && this.#remaining > 0);
        const x = data.getUint16(12), y = data.getUint16(14);
        const width = data.getUint16(16), height = data.getUint16(18);
        const format = data.getUint8(20);
        check(x < this.#width && y < this.#height && x % SIDE === 0 && y % SIDE === 0 &&
          width === Math.min(SIDE, this.#width - x) && height === Math.min(SIDE, this.#height - y));
        const bit = 1 << (x / SIDE), row = y / SIDE;
        const occupied = this.#rows[row];
        check(occupied !== undefined && (occupied & bit) === 0);
        const raw = width * height * 3;
        if (format === 1) check(size - 9 === raw);
        else {
          check(format === 2 && size - 9 < raw);
          pngTile(data, 21, width, height);
        }
        this.#rows[row] = occupied | bit;
        this.#remaining--;
        record = { type: "tile", epoch, sequence, x, y, width, height,
          encoding: format === 1 ? "rgb24" : "png", pixels: bytes.subarray(21) };
        break;
      }
      case 4: {
        check(size === 4);
        const frame = data.getUint32(12);
        check(!this.#complete && this.#remaining === 0 && frame !== 0 && frame === this.#painting);
        this.#complete = true;
        record = { type: "end", epoch, sequence, frame };
        break;
      }
      case 5: {
        check(size >= 12 && this.#cursor === "separate");
        const x = data.getUint16(12), y = data.getUint16(14);
        const hotX = data.getUint16(16), hotY = data.getUint16(18);
        const width = data.getUint16(20), height = data.getUint16(22);
        check(x < this.#width && y < this.#height);
        if (width === 0 && height === 0) {
          check(size === 12 && hotX === this.#hotX && hotY === this.#hotY);
        } else {
          check(width <= SIDE && height <= SIDE && hotX < width && hotY < height &&
            size - 12 === width * height * 4);
          this.#hotX = hotX;
          this.#hotY = hotY;
        }
        record = { type: "cursor", epoch, sequence, x, y, hotX, hotY, width, height, rgba: bytes.subarray(24) };
        break;
      }
      case 6: {
        check(size === 5);
        const accepted = data.getUint8(12), focus = data.getUint32(13);
        check(accepted <= 1 && focus > 0 && focus === this.#focus);
        // An approval already on its way when the gesture was cancelled
        // consumes a sequence, but neither grants input nor acknowledges release.
        const cancelled = accepted === 1 && this.#control === "cancelling";
        if (cancelled) this.#control = "releasing";
        else if (accepted) {
          check(this.#control === "requested");
          this.#control = "active";
        } else this.#release();
        record = { type: "focus", epoch, sequence, accepted: accepted === 1 && !cancelled, cancelled, focus };
        break;
      }
      case 7: {
        check(size === 8);
        const challenge = data.getUint32(12), acknowledged = data.getUint32(16);
        check(challenge === this.#challenge + 1 && acknowledged >= this.#acknowledged && acknowledged <= this.#pong);
        this.#challenge = challenge;
        this.#acknowledged = acknowledged;
        record = { type: "ping", epoch, sequence, challenge, acknowledged };
        break;
      }
      case 8: {
        check(this.#phase === "ready" && size > 0);
        let parsed: unknown;
        try {
          parsed = JSON.parse(utf8Decode.decode(bytes.subarray(12)));
        } catch {
          throw new WireError();
        }
        const raw = Array.isArray(parsed) ? parsed : [parsed];
        const patches: DesktopJsonPatch[] = [];
        for (const item of raw) {
          check(item !== null && typeof item === "object");
          const p = item as Record<string, unknown>;
          check((p.op === "add" || p.op === "replace" || p.op === "remove") && typeof p.path === "string" && p.path.startsWith("/"));
          patches.push(p.op === "remove" ? { op: "remove", path: p.path } : { op: p.op, path: p.path, value: p.value });
        }
        record = { type: "patch", epoch, sequence, patches };
        break;
      }
      default: throw new WireError();
    }
    this.#received = sequence;
    if (media) this.#displayBytes += BigInt(bytes.byteLength);
    return record;
  }

  #validateEvents(events: readonly InputEvent[]) {
    check(events.length > 0 && events.length <= 32);
    let held = this.#held;
    for (const event of events) {
      if (event.type !== "key") {
        check(Number.isInteger(event.x) && event.x >= 0 && event.x < this.#width &&
          Number.isInteger(event.y) && event.y >= 0 && event.y < this.#height);
      }
      if (event.type === "move") continue;
      if (event.type === "wheel") {
        check(wheels.includes(event.direction) && Number.isInteger(event.steps) && event.steps >= 1 && event.steps <= 16);
        continue;
      }
      check((event.type === "key" || event.type === "button") && typeof event.down === "boolean");
      const bit = event.type === "key" ? usages.get(event.code) : event.button;
      check(bit !== undefined && Number.isInteger(bit) && (event.type === "key" || (bit >= 1 && bit <= 3)));
      const mask = 1n << BigInt(bit);
      check(((held & mask) !== 0n) !== event.down);
      held ^= mask;
    }
    return held;
  }

  /** The caller supplies the epoch of the triggering paint, gesture or decode. */
  encode(epoch: number, command: TabRecord): Uint8Array<ArrayBuffer> {
    const connectionWide = command.type === "credit" || command.type === "pong" || command.type === "disconnect";
    check(this.#phase !== "closed" && this.#sent < MAX_SEQUENCE && Number.isInteger(epoch) &&
      epoch >= 0 && epoch <= this.#epoch && (connectionWide || epoch === this.#epoch));
    const sequence = this.#sent + 1;
    let kind: number, size: number;
    let actionBytes: Uint8Array | undefined;
    let held = this.#held;
    switch (command.type) {
      case "credit":
        check(typeof command.bytes === "bigint" && command.bytes > this.#credited && command.bytes <= this.#displayBytes);
        kind = 0x101; size = 8; break;
      case "presented":
        check(this.#complete && command.frame === this.#painting);
        kind = 0x102; size = 4; break;
      case "resync":
        check(this.#width !== 0);
        kind = 0x103; size = 0; break;
      case "focusRequest":
        check(!this.#viewOnly && this.#control === "idle" && command.frame > 0 && command.frame === this.#presented);
        kind = 0x104; size = 4; break;
      case "release":
        check((this.#control === "active" || this.#control === "requested") && command.focus === this.#focus);
        kind = 0x105; size = 4; break;
      case "input":
        check(this.#control === "active" && command.focus === this.#focus &&
          command.frame > 0 && command.frame === this.#presented);
        held = this.#validateEvents(command.events);
        kind = 0x106; size = 9 + command.events.length * 6; break;
      case "pong":
        check(command.challenge === this.#pong + 1 && command.challenge <= this.#challenge);
        kind = 0x107; size = 4; break;
      case "disconnect":
        kind = 0x108; size = 0; break;
      case "action":
        check(this.#phase === "ready" && typeof command.action === "string" && command.action.length > 0);
        actionBytes = utf8Encode.encode(JSON.stringify({ action: command.action, params: command.params ?? {} }));
        check(actionBytes.byteLength > 0);
        kind = 0x109; size = actionBytes.byteLength; break;
      default: throw new WireError();
    }
    check(HEADER + size <= 4096);
    const bytes = new Uint8Array(HEADER + size);
    const data = new DataView(bytes.buffer);
    data.setUint16(0, kind);
    data.setUint32(2, epoch);
    data.setUint32(6, sequence);
    data.setUint16(10, size);
    switch (command.type) {
      case "credit":
        data.setBigUint64(12, command.bytes);
        this.#credited = command.bytes;
        break;
      case "presented":
        data.setUint32(12, command.frame);
        this.#presented = command.frame;
        this.#painting = 0;
        this.#complete = false;
        break;
      case "resync":
        this.#invalidate();
        break;
      case "focusRequest":
        data.setUint32(12, command.frame);
        this.#control = "requested";
        this.#focus = sequence;
        break;
      case "release":
        data.setUint32(12, command.focus);
        this.#held = 0n;
        this.#control = this.#control === "requested" ? "cancelling" : "releasing";
        break;
      case "input": {
        data.setUint32(12, command.focus);
        data.setUint32(16, command.frame);
        data.setUint8(20, command.events.length);
        let at = 21;
        for (const event of command.events) {
          if (event.type !== "key") {
            data.setUint16(at + 2, event.x);
            data.setUint16(at + 4, event.y);
          }
          switch (event.type) {
            case "move":
              data.setUint8(at, 1);
              break;
            case "button":
              data.setUint8(at, event.down ? 2 : 3);
              data.setUint8(at + 1, event.button);
              break;
            case "key":
              data.setUint8(at, event.down ? 4 : 5);
              data.setUint8(at + 1, usages.get(event.code)!);
              break;
            case "wheel":
              data.setUint8(at, 6 + wheels.indexOf(event.direction));
              data.setUint8(at + 1, event.steps);
              break;
          }
          at += 6;
        }
        this.#held = held;
        break;
      }
      case "pong":
        data.setUint32(12, command.challenge);
        this.#pong = command.challenge;
        break;
      case "disconnect":
        this.#invalidate();
        this.#phase = "closed";
        break;
      case "action":
        bytes.set(actionBytes!, 12);
    }
    this.#sent = sequence;
    return bytes;
  }
}
