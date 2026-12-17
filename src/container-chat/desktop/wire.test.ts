import { describe, expect, it } from "vitest";
import { DesktopWire, type InputEvent, WireError } from "./wire";

// Same independent bytes and order as op-grpc-bridge/src/desktop_wire.rs.
const ready = "00010000000000000001000102";
const begin = "00020000000100000002001000000001000000000001000101020001";
const tile = "00030000000100000003000c000000000001000101112233";
const credit = "0101000000010000000100080000000000000034";
const end = "00040000000100000004000400000001";
const cursor = "000500000001000000050010000000000000000000010001deadbeef";
const presented = "01020000000100000002000400000001";
const request = "01040000000100000003000400000001";
const focus = "0006000000010000000600050100000003";
const input = "01060000000100000004002d000000030000000106" +
  "010000000000020100000000030100000000" +
  "040400000000050400000000070200000000";
const release = "01050000000100000005000400000003";
const released = "0006000000010000000700050000000003";
const ping = "0007000000010000000800080000000100000000";
const pong = "01070000000100000006000400000001";
const resync = "010300000001000000070000";
const disconnect = "010800000001000000080000";

function bytes(hex: string) {
  return Uint8Array.from(hex.match(/../g) ?? [], (byte) => Number.parseInt(byte, 16));
}

const events: InputEvent[] = [
  { type: "move", x: 0, y: 0 },
  { type: "button", button: 1, down: true, x: 0, y: 0 },
  { type: "button", button: 1, down: false, x: 0, y: 0 },
  { type: "key", code: "KeyA", down: true },
  { type: "key", code: "KeyA", down: false },
  { type: "wheel", direction: "down", steps: 2, x: 0, y: 0 },
];

function receiving() {
  const w = new DesktopWire();
  expect(w.decode(bytes(ready))).toMatchObject({ type: "state", state: "ready", epoch: 0 });
  expect(w.decode(bytes(begin))).toMatchObject({ type: "begin", full: true, cursor: "separate", epoch: 1 });
  // Nonzero byte offset; the payload must remain a view into this message.
  const frame = bytes("00" + tile + "ff");
  const record = w.decode(frame.subarray(1, -1));
  if (record.type !== "tile") throw new Error("tile expected");
  expect(record.pixels).toEqual(bytes("112233"));
  expect(record.pixels.buffer).toBe(frame.buffer);
  return w;
}

function requested() {
  const w = receiving();
  expect(w.encode(1, { type: "credit", bytes: 52n })).toEqual(bytes(credit));
  expect(w.decode(bytes(end))).toMatchObject({ type: "end", frame: 1 });
  expect(w.decode(bytes(cursor))).toMatchObject({ type: "cursor", rgba: bytes("deadbeef") });
  expect(w.encode(1, { type: "presented", frame: 1 })).toEqual(bytes(presented));
  expect(w.encode(1, { type: "focusRequest", frame: 1 })).toEqual(bytes(request));
  return w;
}

function focused() {
  const w = requested();
  expect(w.decode(bytes(focus))).toMatchObject({ type: "focus", accepted: true, focus: 3 });
  return w;
}

describe("3tched.desktop.v1", () => {
  it("exchanges the guest's complete ordered conversation, then fences the connection", () => {
    const w = focused();
    expect(w.encode(1, { type: "input", focus: 3, frame: 1, events })).toEqual(bytes(input));
    expect(w.encode(1, { type: "release", focus: 3 })).toEqual(bytes(release));
    expect(w.decode(bytes(released))).toMatchObject({ type: "focus", accepted: false, focus: 3 });
    expect(w.decode(bytes(ping))).toMatchObject({ type: "ping", challenge: 1, acknowledged: 0 });
    expect(w.encode(1, { type: "pong", challenge: 1 })).toEqual(bytes(pong));
    expect(w.encode(1, { type: "resync" })).toEqual(bytes(resync));
    expect(w.encode(1, { type: "disconnect" })).toEqual(bytes(disconnect));
    expect(() => w.decode(bytes("00010000000100000009000103"))).toThrow(WireError);
  });

  it("does not consume sequence or authorize a partial, spliced or foreign record", () => {
    const w = new DesktopWire();
    const first = bytes(ready);
    for (let n = 0; n < first.length; n++) expect(() => w.decode(first.subarray(0, n))).toThrow(WireError);
    for (const malformed of [ready + ready, disconnect, begin, "ffff00000000000000010000",
      "00010000000000000000000102", "000100000000ffffffff000102", "000100000000000000010001ff"]) {
      expect(() => w.decode(bytes(malformed))).toThrow(WireError);
    }
    expect(() => w.decode(new Uint8Array(65537))).toThrow(WireError);
    expect(w.decode(first)).toMatchObject({ type: "state", state: "ready" });
    expect(() => w.decode(first)).toThrow(WireError);
  });

  it("rejects invalid geometry, base, mode, encoding and incomplete first image", () => {
    const w = new DesktopWire();
    w.decode(bytes(ready));
    for (const bad of ["0000000101020001", "0f0100010102001f", "0f000871010201fe",
      "0001000101030001", "0001000100020001", "0081000101020001"]) {
      expect(() => w.decode(bytes(begin.slice(0, -16) + bad))).toThrow(WireError);
    }
    w.decode(bytes(begin));
    for (const bad of ["00040000000100000003000400000001", tile.slice(0, -8) + "02112233",
      tile.slice(0, -8) + "03112233", tile.replace("000c0000", "000c0001")]) {
      expect(() => w.decode(bytes(bad))).toThrow(WireError);
    }
    expect(w.decode(bytes(tile))).toMatchObject({ type: "tile", encoding: "rgb24" });
    expect(() => w.encode(1, { type: "presented", frame: 1 })).toThrow(WireError);
    expect(() => w.encode(1, { type: "credit", bytes: 53n })).toThrow(WireError);
  });

  it("guards PNG dimensions before decode and waits for presentation before a delta", () => {
    const w = new DesktopWire();
    w.decode(bytes(ready));
    w.decode(bytes("00020000000100000002001000000001000000000008000801020001"));
    const png = "89504e470d0a1a0a0000000d49484452000000080000000808020000004b6d29dc" +
      "0000000c49444154789c6360181e000000c80001ad4076220000000049454e44ae426082";
    const message = bytes("00030000000100000003004e000000000008000802" + png);
    message[40] = 9;
    expect(() => w.decode(message)).toThrow(WireError);
    message[40] = 8;
    expect(w.decode(message)).toMatchObject({ type: "tile", encoding: "png", pixels: bytes(png) });
    w.decode(bytes(end));
    const delta = bytes("00020000000100000005001000000002000000010008000800020001");
    expect(() => w.decode(delta)).toThrow(WireError);
    expect(w.encode(1, { type: "presented", frame: 1 })).toEqual(bytes("01020000000100000001000400000001"));
    expect(w.decode(delta)).toMatchObject({ type: "begin", frame: 2, base: 1, full: false });
  });

  it("keeps connection progress ordered across fresh display epochs", () => {
    const w = new DesktopWire();
    w.decode(bytes(ready));
    w.decode(bytes("0007000000000000000200080000000100000000"));
    w.decode(bytes("00020000000100000003001000000001000000000001000101020001"));
    expect(() => w.encode(2, { type: "pong", challenge: 1 })).toThrow(WireError);
    expect(w.encode(0, { type: "pong", challenge: 1 })).toEqual(bytes("01070000000000000001000400000001"));
    expect(() => w.encode(0, { type: "pong", challenge: 1 })).toThrow(WireError);
    w.decode(bytes("00020000000200000004001000000001000000000001000101020001"));
    expect(() => w.encode(1, { type: "credit", bytes: 57n })).toThrow(WireError);
    expect(w.encode(1, { type: "credit", bytes: 28n })).toEqual(bytes("010100000001000000020008000000000000001c"));
    expect(() => w.encode(1, { type: "credit", bytes: 28n })).toThrow(WireError);
    expect(() => w.encode(3, { type: "disconnect" })).toThrow(WireError);
    expect(w.encode(1, { type: "disconnect" })).toEqual(bytes("010800000001000000030000"));
  });

  it("rejects old presentations even when the frame number is current again", () => {
    const w = receiving();
    w.decode(bytes(end));
    w.decode(bytes("00020000000200000005001000000001000000000001000101020001"));
    w.decode(bytes("00030000000200000006000c000000000001000101112233"));
    w.decode(bytes("00040000000200000007000400000001"));
    expect(() => w.encode(1, { type: "presented", frame: 1 })).toThrow(WireError);
    expect(w.encode(2, { type: "presented", frame: 1 })).toEqual(bytes("01020000000200000001000400000001"));
  });

  it("consumes approval crossing a cancelled gesture without granting input or ending viewing", () => {
    const w = requested();
    expect(w.encode(1, { type: "release", focus: 3 })).toEqual(bytes("01050000000100000004000400000003"));
    expect(w.decode(bytes(focus))).toMatchObject({ type: "focus", accepted: false, cancelled: true, focus: 3 });
    expect(() => w.encode(1, { type: "input", focus: 3, frame: 1, events })).toThrow(WireError);
    expect(() => w.encode(1, { type: "focusRequest", frame: 1 })).toThrow(WireError);
    expect(w.decode(bytes(released))).toMatchObject({ type: "focus", accepted: false, cancelled: false, focus: 3 });
    expect(w.encode(1, { type: "focusRequest", frame: 1 })).toEqual(bytes("01040000000100000005000400000001"));
  });

  it("fences an old gesture after a downgrade and accepts no pixels after a refusal", () => {
    const w = focused();
    expect(w.decode(bytes("00010000000100000007000103"))).toMatchObject({ type: "state", state: "viewOnly" });
    expect(() => w.encode(1, { type: "input", focus: 3, frame: 1, events })).toThrow(WireError);
    expect(() => w.encode(1, { type: "focusRequest", frame: 1 })).toThrow(WireError);
    const refused = new DesktopWire();
    expect(refused.decode(bytes("00010000000000000001000108"))).toMatchObject({ type: "state", state: "inUse" });
    expect(() => refused.decode(bytes(begin))).toThrow(WireError);
  });

  it("rejects stale focus, non-physical keys, unbalanced presses and bad final coordinates atomically", () => {
    const w = focused();
    const key = { type: "key", code: "ShiftLeft", down: true } as const;
    for (const bad of [[], Array(33).fill(key), [key, key], [{ ...key, down: false }],
      [{ ...key, code: "Escape" }], [{ ...key, code: "constructor" }],
      [key, { type: "move", x: 1, y: 0 }], [key, { type: "move", x: -0.5, y: 0 }],
      [{ type: "wheel", x: 0, y: 0, steps: 17, direction: "down" }]] satisfies InputEvent[][]) {
      expect(() => w.encode(1, { type: "input", focus: 3, frame: 1, events: bad })).toThrow(WireError);
    }
    expect(() => w.encode(1, { type: "input", focus: 2, frame: 1, events })).toThrow(WireError);
    expect(w.encode(1, { type: "input", focus: 3, frame: 1, events: [key] })[22]).toBe(0xe1);
    w.decode(bytes("00020000000200000007001000000001000000000001000101010001"));
    expect(() => w.encode(1, { type: "release", focus: 3 })).toThrow(WireError);
    expect(() => w.encode(2, { type: "input", focus: 3, frame: 1, events })).toThrow(WireError);
    expect(() => w.decode(bytes("00030000000100000008000c000000000001000101112233"))).toThrow(WireError);
  });
});
