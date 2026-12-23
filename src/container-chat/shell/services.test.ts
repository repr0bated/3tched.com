import { describe, expect, it } from 'vitest';
import { describeReceipt, isStale, matchServices, observation, permittedServices, SCOPE_LABELS } from './services';

const operation = (method: string, currently_granted: boolean) =>
  ({ method, call_path: `/call/${method}`, metadata_path: `/meta/${method}`, currently_granted });
const catalog = (operations: ReturnType<typeof operation>[]) => ({
  views: [
    { view_id: 'a', source_catalog_hash: 'h', source_catalog_generation: 1, plugins: [{
      plugin_id: 'service', object_hash: 'o', schema_hash: 's', schema: {}, operations, state: 'not_requested'
    }] },
    { view_id: 'b', source_catalog_hash: 'h', source_catalog_generation: 1, plugins: [] }
  ]
});
const resources = (...entries: [string, 'enabled' | 'revoked'][]) => ({
  resources: { host_services: entries.map(([service, state], index) => ({
    resource_id: `r${index}`, host_id: 'h', service, binding_revision: index, state
  })) }
});

describe('backend service administration', () => {
  it('lists only enabled bindings with granted actions, using the verbatim labels', () => {
    const listed = permittedServices(
      catalog([operation('inspect', true), operation('run', false), operation('shutdown', true)]),
      resources(['op-desktop-pilot', 'enabled'], ['hidden', 'revoked'])
    );
    expect(listed).toEqual([{ name: 'op-desktop-pilot', scope: 'Backend host', actions: ['inspect', 'shutdown'] }]);
    expect(SCOPE_LABELS).toHaveLength(5);
  });

  it('offers nothing when no action is granted and never matches hidden services', () => {
    expect(permittedServices(catalog([operation('run', false)]), resources(['a', 'enabled']))).toEqual([]);
    const listed = permittedServices(catalog([operation('run', true)]),
      resources(['pilot-a', 'enabled'], ['pilot-b', 'enabled'], ['pilot-c', 'revoked']));
    expect(matchServices(listed, 'pilot').map(s => s.name)).toEqual(['pilot-a', 'pilot-b']);
    expect(matchServices(listed, 'pilot-c')).toEqual([]);
  });

  it('keeps receipts and observations apart for every outcome', () => {
    const refused = (message: string, stage?: string) =>
      ({ outcome: 'refused', success: false, error: { message }, result: stage ? { stage } : {} });
    expect(describeReceipt({ outcome: 'completed', success: true, operation_id: 'op1' }))
      .toMatchObject({ kind: 'accepted', operation_id: 'op1' });
    expect(describeReceipt(refused('confirmation_pending: proposal p')).kind).toBe('awaiting_confirmation');
    expect(describeReceipt(refused('service x is not present on this host')).kind).toBe('unknown_service');
    expect(describeReceipt(refused('bad', 'validate')).kind).toBe('invalid');
    expect(describeReceipt(refused('host service is not available to this caller')).kind).toBe('denied');
    expect(describeReceipt(refused('runit Start rejected')).kind).toBe('failed');
    expect(describeReceipt({ outcome: 'outcome_unknown', success: false }).kind).toBe('uncertain');
    expect(describeReceipt({}).kind).toBe('uncertain');
  });

  it('accepts only an inspection of the asked service and marks older reads stale', () => {
    const ok = { outcome: 'completed', success: true,
      result: { name: 'pilot', active_state: 'active', sub_state: 'running', main_pid: 7, up_time: '3s' } };
    expect(observation('pilot', ok, 1)).toMatchObject({ kind: 'observed', main_pid: 7 });
    expect(observation('other', ok, 1).kind).toBe('unavailable');
    expect(observation('pilot', { ...ok, result: { ...ok.result, ready: true } }, 1).kind).toBe('unavailable');
    expect(observation('pilot', { outcome: 'refused', success: false,
      error: { message: 'service pilot is not present on this host' } }, 1).kind).toBe('absent');
    expect(isStale(observation('pilot', ok, 1), 2)).toBe(true);
    expect(isStale(observation('pilot', ok, 3), 2)).toBe(false);
  });
});
