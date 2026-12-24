import { describe, expect, it, vi } from 'vitest';
import { parseRoutingSurface, routingReader } from './routing';

const purpose = {
  routing: 1,
  decisions: 'routing_decision.list_decisions',
  tags: 'schema_tag_registry.list_tags',
  policies: 'schema_tag_registry.list_policies',
  entries: ['decision', 'tag', 'policy']
};
const surface = { path: '/routing', name: 'routing', schema: 'routing.panel', purpose: JSON.stringify(purpose) };
const sealed = (...surfaces: unknown[]) => ({ fields: { ui_surfaces: { default: surfaces } } });

describe('routing surface', () => {
  it('accepts exactly one surface with the sealed purpose', () => {
    expect(parseRoutingSurface(sealed(surface))).toBe(true);
    expect(parseRoutingSurface(sealed())).toBe(false);
    expect(parseRoutingSurface(sealed(surface, surface))).toBe(false);
    expect(parseRoutingSurface(sealed({ ...surface, schema: 'routing_decision' }))).toBe(false);
    expect(parseRoutingSurface(sealed({ ...surface, purpose: JSON.stringify({ ...purpose, layout: 'grid' }) }))).toBe(false);
  });

  it('pages through the sealed read methods and refuses an unexpected shape', async () => {
    const read = vi.fn()
      .mockResolvedValueOnce({ policies: [{
        policy_id: 'deny-flow', revision: 2, active: false, revocation_reason: 'superseded',
        rule: { kind: 'tag_constraint', tag_id: 7, disposition: 'local_only' }, canonical_mappings: []
      }], next_cursor: 'page-2' })
      .mockResolvedValueOnce({ policies: [], next_cursor: null })
      .mockResolvedValueOnce({ tags: 'none' });
    const reader = routingReader(read);
    const first = await reader.tagPolicies();
    expect(first.next).toBe('page-2');
    expect(first.items[0].revision).toBe('2');
    expect(await reader.tagPolicies(first.next)).toEqual({ items: [], next: undefined });
    await expect(reader.schemaTags()).rejects.toThrow('unexpected shape');
    expect(read.mock.calls.map(call => call.slice(0, 3))).toEqual([
      ['schema_tag_registry', 'list_policies', { limit: 100 }],
      ['schema_tag_registry', 'list_policies', { limit: 100, cursor: 'page-2' }],
      ['schema_tag_registry', 'list_tags', { limit: 100 }]
    ]);
  });
});
