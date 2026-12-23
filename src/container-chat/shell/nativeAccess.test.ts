import { describe, expect, it } from 'vitest';
import { canDisable, disableChange, parseAccess } from './nativeAccess';

const id = '6f1c2c8e-6b1d-4c35-9a4e-0d6b6b2a9f10';

describe('native access', () => {
  it('reads only the closed states', () => {
    expect(parseAccess({ state: 'controllable', resources_revision: 4, installation_id: id }).state).toBe('controllable');
    expect(() => parseAccess({ state: 'on', resources_revision: 4, installation_id: id })).toThrow();
    expect(() => parseAccess({ state: 'off', resources_revision: -1, installation_id: null })).toThrow();
    expect(() => parseAccess({ state: 'off', resources_revision: 1, installation_id: 7 })).toThrow();
  });

  it('offers only a turn-off, and only while a connector could act', () => {
    const live = parseAccess({ state: 'inspection_only', resources_revision: 9, installation_id: id });
    expect(disableChange(live)).toEqual({ expected_revision: 9, change: { change: 'disable_connector', installation_id: id } });
    for (const state of ['off', 'revocation_pending'] as const) {
      expect(canDisable({ ...live, state })).toBe(false);
    }
    expect(disableChange({ ...live, installationId: null })).toBeNull();
  });
});
