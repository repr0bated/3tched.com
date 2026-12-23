import { describe, expect, it } from 'vitest';
import { DesktopWire } from './wire';
import { applyDesktopPatches, xfceCatalog } from './xfce-catalog';

const hex = (s: string) => Uint8Array.from(s.match(/../g)!.map((b) => parseInt(b, 16)));
const READY = '00010000000000000001000102';

describe('xfce SpecStream wire & catalog', () => {
  it('decodes Display::Patch (0x0008), applies RFC 6902 patches, and encodes Tab::Action (0x0109)', () => {
    const wire = new DesktopWire();
    expect(wire.decode(hex(READY))).toMatchObject({ type: 'state', state: 'ready' });

    const patches = [
      { op: 'add', path: '/root', value: 'workspace' },
      {
        op: 'add',
        path: '/elements/workspace',
        value: {
          type: 'DesktopWorkspace',
          props: { display: ':0', width: 1920, height: 1080, activeWorkspace: 0, workspaces: [{ id: 0, name: 'Workspace 1', active: true }], windowCount: 0 },
          children: []
        }
      }
    ];
    const payload = new TextEncoder().encode(JSON.stringify(patches));
    const frame = new Uint8Array(12 + payload.byteLength);
    const view = new DataView(frame.buffer);
    view.setUint16(0, 8);
    view.setUint32(2, 0);
    view.setUint32(6, 2);
    view.setUint16(10, payload.byteLength);
    frame.set(payload, 12);

    const decoded = wire.decode(frame);
    expect(decoded.type).toBe('patch');
    if (decoded.type !== 'patch') throw new Error('expected patch');

    const spec = applyDesktopPatches(null, decoded.patches);
    expect(spec.root).toBe('workspace');
    expect(spec.elements.workspace.type).toBe('DesktopWorkspace');
    expect(Object.keys(xfceCatalog.data.components)).toContain('PixelViewport');

    const actionFrame = wire.encode(0, { type: 'action', action: 'runCommand', params: { cmd: 'uname -a', cwd: null } });
    const actionView = new DataView(actionFrame.buffer);
    expect(actionView.getUint16(0)).toBe(0x0109);
    const actionJson = JSON.parse(new TextDecoder().decode(actionFrame.subarray(12)));
    expect(actionJson).toEqual({ action: 'runCommand', params: { cmd: 'uname -a', cwd: null } });
  });
});
