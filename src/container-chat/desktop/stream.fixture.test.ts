import { readFileSync } from 'node:fs';
import type { Spec } from '@json-render/core';
import { describe, expect, it } from 'vitest';
import { DesktopWire } from './wire';
import { applyDesktopPatches } from './xfce-catalog';

// Captured tab stream (state, state, patches), base64, one record per line.
const lines = readFileSync('docs/recovered-desktop-stream/stream-tabs.b64', 'utf8')
  .trim().split('\n');

function bytes(line: string): Uint8Array {
  return Uint8Array.from(atob(line), (character) => character.charCodeAt(0));
}

describe('captured desktop tab stream', () => {
  it('decodes and paints the same spec the agent sent', () => {
    const wire = new DesktopWire();
    let spec: Spec | null = null;
    const states: string[] = [];
    for (const line of lines) {
      const record = wire.decode(bytes(line));
      if (record.type === 'state') states.push(record.state);
      if (record.type === 'patch') spec = applyDesktopPatches(spec, record.patches);
    }
    expect(states).toEqual(['starting', 'ready']);
    expect(spec).not.toBeNull();
    expect(spec?.root).toBe('workspace');
    expect(Object.keys(spec?.elements ?? {})).toEqual(['workspace', 'panel', 'win']);
    expect(spec?.elements.win?.props.title).toBe('notes.txt - Mousepad');
  });

  it('rejects a corrupted record instead of painting a partial frame', () => {
    const wire = new DesktopWire();
    wire.decode(bytes(lines[0]));
    const patch = bytes(lines[2]);
    patch[20] ^= 0xff;
    expect(() => wire.decode(patch)).toThrow();
  });
});
