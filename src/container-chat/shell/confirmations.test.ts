import { describe, expect, it } from 'vitest';
import { decisionArguments, describeResource, parseConfirmations } from './confirmations';
import { chatCatalog } from '../../json-render/catalog/chat-catalog';
import { comicComponents } from '../canvas/registry';

const id = '11111111-2222-4333-8444-555555555555';
const effect = '66666666-7777-4888-9999-aaaaaaaaaaaa';

function proposal(overrides: Record<string, unknown> = {}) {
  return {
    proposal_id: id, revision: 2, effect_operation_id: effect, request_operation_id: 'r',
    origin: { kind: 'direct' },
    action: {
      plugin: 'service', method: 'shutdown', arguments: { name: 'op-desktop-pilot' },
      arguments_digest: 'd', schema_hash: 'h', scope: 'host', target: 'host-a',
      resource: { kind: 'host_service', host_id: 'host-a', service: 'op-desktop-pilot' },
      binding_revision: 3, resources_revision: 5
    },
    impact: 'Stops op-desktop-pilot on this host.', created_at: 0, expires_at: 100, status: 'pending',
    ...overrides
  };
}

describe('confirmations view', () => {
  it('shows only open proposals the bridge delivered under their own key', () => {
    const open = parseConfirmations({ ui_proposals: { [id]: proposal() } }, 50);
    expect(open?.map(p => p.proposal_id)).toEqual([id]);
    expect(parseConfirmations({ ui_proposals: { [id]: proposal() } }, 100)).toEqual([]);
    expect(parseConfirmations({ ui_proposals: { other: proposal() } }, 50)).toEqual([]);
  });

  it('rejects generated, forged or accepted shapes rather than rendering them', () => {
    expect(parseConfirmations({ specs: {}, ui_proposals: {} }, 0)).toBeNull();
    expect(parseConfirmations({ ui_proposals: { [id]: { ...proposal(), extra: true } } }, 0)).toBeNull();
    expect(parseConfirmations({ ui_proposals: { [id]: proposal({ status: 'accepted' }) } }, 0)).toBeNull();
    expect(parseConfirmations({ ui_proposals: { [id]: proposal({ proposal_id: 'not-a-uuid' }) } }, 0)).toBeNull();
    expect(parseConfirmations('accept', 0)).toBeNull();
  });

  it('sends only the reference and the decision', () => {
    const [p] = parseConfirmations({ ui_proposals: { [id]: proposal() } }, 0)!;
    expect(decisionArguments(p, 'accept')).toEqual({ proposal_id: id, revision: 2, decision: 'accept' });
    expect(Object.keys(decisionArguments(p, 'decline')).sort()).toEqual(['decision', 'proposal_id', 'revision']);
  });

  it('names the host service resource plainly', () => {
    expect(describeResource(proposal().action.resource)).toBe('service op-desktop-pilot on host host-a');
    expect(describeResource(null)).toBe('none');
  });

  it('is never a component a generated spec or chat canvas can name', () => {
    expect(chatCatalog.data.components).not.toHaveProperty('ConfirmationShell');
    expect(Object.hasOwn(comicComponents, 'ConfirmationShell')).toBe(false);
  });
});
