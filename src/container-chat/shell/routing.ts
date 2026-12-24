// The routing surface: recorded routing decisions with the schema tags and policies behind them.
// The backend declares the surface in the sealed threetched schema under its own schema name and
// serves the data through the read methods of `routing_decision` and `schema_tag_registry`. This
// file only validates those shapes; RoutingPanel.svelte carries markup and class hooks, no design.
import { createContext } from 'svelte';
import { z } from 'zod';

const surfaces = z.object({ fields: z.object({ ui_surfaces: z.object({ default: z.array(z.object({
  path: z.string(), name: z.string(), schema: z.string(), purpose: z.string()
})) }) }) });

const purpose = z.strictObject({
  routing: z.literal(1),
  decisions: z.literal('routing_decision.list_decisions'),
  tags: z.literal('schema_tag_registry.list_tags'),
  policies: z.literal('schema_tag_registry.list_policies'),
  entries: z.tuple([z.literal('decision'), z.literal('tag'), z.literal('policy')])
});

/** True when the pinned threetched blob declares exactly one valid routing surface. */
export function parseRoutingSurface(value: unknown): boolean {
  const found = surfaces.safeParse(value).data?.fields.ui_surfaces.default.filter(s =>
    s.path === '/routing' && s.name === 'routing' && s.schema === 'routing.panel');
  if (found?.length !== 1) return false;
  try {
    purpose.parse(JSON.parse(found[0].purpose));
    return true;
  } catch {
    return false;
  }
}

// Revisions are u64 on the backend, so the door may carry them as text.
const count = z.union([z.number().int().nonnegative(), z.string().regex(/^\d+$/)]).transform(String);

const mapping = z.object({
  mapping_id: z.string(),
  source: z.string(),
  direction: z.string(),
  resolved: z.boolean()
});

const binding = z.object({ binding_id: z.string(), revision: count, method_key: z.string() });

const decision = z.object({
  decision_id: z.string(),
  verified_identity: z.object({ principal_id: z.string(), project_scope: z.string().nullish() }),
  operation_ref: z.object({
    plugin_id: z.string(),
    method_key: z.string(),
    schema_version: z.string(),
    schema_hash: z.string(),
    subid: z.string(),
    required_capability: z.string().nullish(),
    schema_field_tags: z.array(z.string()).default([])
  }),
  classification_proposal: z.object({
    tag: z.string().nullish(),
    asserted_origin: z.enum(['declaration', 'user_selection', 'keyword_match', 'model_proposal'])
  }).nullish(),
  classification_origin_verified: z.boolean(),
  resolved_tag: z.object({ tag_id: z.number().int(), revision: count, name: z.string() }).nullish(),
  policy_revision: count.nullish(),
  canonical_mappings: z.array(mapping),
  gate_result: z.object({
    outcome: z.enum(['authorized_local', 'authorized_egress', 'denied', 'unresolved', 'hold']),
    diagnostic: z.object({ code: z.string(), detail: z.string() }).nullish()
  }),
  openflow_binding: binding.nullish(),
  execution_ref: z.object({ operation_id: z.string(), event_id: z.string(), outcome: z.string().nullish() }).nullish(),
  shadow_mode: z.boolean()
});

const disposition = z.enum(['local_only', 'requires_residual_validation']);

const tag = z.object({
  tag_id: z.number().int(),
  name: z.string(),
  description: z.string(),
  default_disposition: disposition.nullish(),
  revision: count,
  associations: z.array(z.object({ plugin_id: z.string(), method_key: z.string(), schema_hash: z.string() })),
  openflow_binding: binding.nullish()
});

const selector = z.discriminatedUnion('kind', [
  z.object({ kind: z.literal('exact_field'), plugin_id: z.string(), field_path: z.string() }),
  z.object({ kind: z.literal('classification'), classification: z.string() })
]);

const rule = z.discriminatedUnion('kind', [
  z.object({ kind: z.literal('field_tag_constraint'), selector, disposition }),
  z.object({ kind: z.literal('deny_method'), plugin_id: z.string(), method_key: z.string(), reason: z.string() }),
  z.object({ kind: z.literal('tag_constraint'), tag_id: z.number().int(), disposition }),
  z.object({
    kind: z.literal('egress_rule'),
    destination_class: z.string(),
    allowed_provider_routes: z.array(z.string()),
    required_policy_revision: count
  })
]);

const policy = z.object({
  policy_id: z.string(),
  revision: count,
  active: z.boolean(),
  revocation_reason: z.string().nullish(),
  rule,
  canonical_mappings: z.array(mapping)
});

export type RoutingDecision = z.infer<typeof decision>;
export type SchemaTag = z.infer<typeof tag>;
export type TagPolicy = z.infer<typeof policy>;

/** One page of a routing read. `next` is the cursor of the following page, when there is one. */
export interface RoutingPage<T> {
  items: T[];
  next?: string;
}

const decisions = z.object({ decisions: z.array(decision), next_cursor: z.string().nullish() });
const tags = z.object({ tags: z.array(tag), next_cursor: z.string().nullish() });
const policies = z.object({ policies: z.array(policy), next_cursor: z.string().nullish() });

function parsed<T extends z.ZodType>(shape: T, value: unknown, what: string): z.infer<T> {
  const result = shape.safeParse(value);
  if (!result.success) throw new Error(`The backend returned ${what} in an unexpected shape.`);
  return result.data;
}

/** The surface's three reads, each a sealed read method admitted for the caller. */
export interface RoutingReader {
  routingDecisions(cursor?: string, signal?: AbortSignal): Promise<RoutingPage<RoutingDecision>>;
  schemaTags(cursor?: string, signal?: AbortSignal): Promise<RoutingPage<SchemaTag>>;
  tagPolicies(cursor?: string, signal?: AbortSignal): Promise<RoutingPage<TagPolicy>>;
}

type Read = (plugin: string, method: string, args: Record<string, unknown>, signal?: AbortSignal) => Promise<unknown>;

/** Build the reads over whichever door the page uses. `read` returns the method's typed result. */
export function routingReader(read: Read): RoutingReader {
  const page = (cursor?: string) => (cursor ? { limit: 100, cursor } : { limit: 100 });
  return {
    async routingDecisions(cursor, signal) {
      const value = parsed(decisions,
        await read('routing_decision', 'list_decisions', page(cursor), signal), 'routing decisions');
      return { items: value.decisions, next: value.next_cursor ?? undefined };
    },
    async schemaTags(cursor, signal) {
      const value = parsed(tags,
        await read('schema_tag_registry', 'list_tags', page(cursor), signal), 'schema tags');
      return { items: value.tags, next: value.next_cursor ?? undefined };
    },
    async tagPolicies(cursor, signal) {
      const value = parsed(policies,
        await read('schema_tag_registry', 'list_policies', page(cursor), signal), 'tag policies');
      return { items: value.policies, next: value.next_cursor ?? undefined };
    }
  };
}

export const [getRoutingReader, setRoutingReader] = createContext<() => RoutingReader | null>();
