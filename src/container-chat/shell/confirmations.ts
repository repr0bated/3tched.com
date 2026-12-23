import { z } from 'zod';

/**
 * The bridge-supplied confirmations view: only the caller's own open proposals,
 * delivered on its private, mounted `ui.confirmations` subscription. Nothing a
 * generated spec, a chat turn or a tool result renders can supply this data.
 */
export const CONFIRMATIONS_PLUGIN = 'gemma_brain';
export const CONFIRMATIONS_TAG = 'ui.confirmations';
export const DECIDE_METHOD = 'decide_ui_proposal';

const uuid = z.string().regex(/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/);

const action = z.strictObject({
  plugin: z.string().min(1),
  method: z.string().min(1),
  arguments: z.unknown(),
  arguments_digest: z.string(),
  schema_hash: z.string(),
  scope: z.enum(['host', 'guest', 'owner']),
  target: z.string().nullable(),
  resource: z.unknown().nullable(),
  binding_revision: z.number().int().nonnegative().nullable(),
  resources_revision: z.number().int().nonnegative().nullable()
});

const proposal = z.strictObject({
  proposal_id: uuid,
  revision: z.number().int().positive(),
  effect_operation_id: uuid,
  request_operation_id: z.string(),
  origin: z.union([
    z.strictObject({ kind: z.literal('chat'), turn_operation_id: z.string() }),
    z.strictObject({ kind: z.literal('direct') })
  ]),
  action,
  impact: z.string().min(1),
  created_at: z.number().int(),
  expires_at: z.number().int(),
  status: z.literal('pending')
});

export type Proposal = z.infer<typeof proposal>;
export type Decision = 'accept' | 'decline';

const view = z.strictObject({ ui_proposals: z.record(z.string(), proposal) });

/** Open proposals in expiry order, or null when the frame is not a confirmations view. */
export function parseConfirmations(value: unknown, nowSeconds: number): Proposal[] | null {
  const parsed = view.safeParse(value);
  if (!parsed.success) return null;
  const open = Object.entries(parsed.data.ui_proposals)
    .filter(([key, p]) => key === p.proposal_id && p.expires_at > nowSeconds)
    .map(([, p]) => p);
  return open.sort((a, b) => a.expires_at - b.expires_at || a.proposal_id.localeCompare(b.proposal_id));
}

/** The only arguments a decision ever sends: the reference and the choice. */
export function decisionArguments(p: Proposal, decision: Decision) {
  return { proposal_id: p.proposal_id, revision: p.revision, decision };
}

/** The resource as a human reads it; unknown shapes are shown as JSON. */
export function describeResource(resource: unknown): string {
  if (resource === null || resource === undefined) return 'none';
  const service = z.strictObject({ kind: z.literal('host_service'), host_id: z.string(), service: z.string() })
    .safeParse(resource);
  if (service.success) return `service ${service.data.service} on host ${service.data.host_id}`;
  return JSON.stringify(resource);
}
