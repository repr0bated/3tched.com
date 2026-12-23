// The seals surface: agents' final reports and the tool calls under each, sealed on the
// Snowball ledger. The backend declares the surface in the sealed threetched schema and serves
// the entries through `snowball.list_seals`; this file only validates both shapes.
import { z } from 'zod';

const surfaces = z.object({ fields: z.object({ ui_surfaces: z.object({ default: z.array(z.object({
  path: z.string(), name: z.string(), schema: z.string(), purpose: z.string()
})) }) }) });

const purpose = z.strictObject({
  seals: z.literal(1),
  list: z.literal('snowball.list_seals'),
  entries: z.tuple([z.literal('report'), z.literal('tool_call')])
});

/** True when the pinned threetched blob declares exactly one valid seals surface. */
export function parseSealsSurface(value: unknown): boolean {
  const found = surfaces.safeParse(value).data?.fields.ui_surfaces.default.filter(s =>
    s.path === '/seals' && s.name === 'seals' && s.schema === 'snowball.seals');
  if (found?.length !== 1) return false;
  try {
    purpose.parse(JSON.parse(found[0].purpose));
    return true;
  } catch {
    return false;
  }
}

const report = z.object({
  kind: z.literal('report'),
  run_id: z.string(),
  agent: z.string(),
  task: z.string(),
  status: z.enum(['done', 'blocked', 'partial']),
  summary: z.string(),
  commits: z.array(z.string()).default([]),
  next: z.string().nullish()
});

const toolCall = z.object({
  kind: z.literal('tool_call'),
  run_id: z.string(),
  agent: z.string(),
  tool: z.string(),
  input: z.string(),
  outcome: z.string(),
  ok: z.boolean()
});

const signature = z.discriminatedUnion('status', [
  z.object({ status: z.literal('unsigned') }),
  z.object({ status: z.literal('verified'), perspective_pubkey: z.string() }),
  z.object({
    status: z.literal('control_plane'),
    perspective_pubkey: z.string(),
    on_behalf_of: z.string()
  }),
  z.object({ status: z.literal('invalid'), reason: z.string() })
]);

export type SealSignature = z.infer<typeof signature>;

// A comment is linked to a seal but is never part of the sealed record.
const comment = z.object({
  comment_id: z.string(),
  author: z.string(),
  created_at: z.string(),
  text: z.string(),
  authoritative: z.literal(false)
});

export type SealComment = z.infer<typeof comment>;

const entry = <T extends z.ZodTypeAny>(seal: T) => z.object({
  event_id: z.union([z.number(), z.string()]).transform(String),
  event_hash: z.string(),
  prev_hash: z.string(),
  timestamp: z.string(),
  actor_id: z.string(),
  operation_id: z.string(),
  signature,
  comments: z.array(comment).default([]),
  seal
});

const run = z.object({
  run_id: z.string(),
  report: entry(report).nullish(),
  tool_calls: z.array(entry(toolCall))
});

const output = z.object({ runs: z.array(run), has_more: z.boolean() });

export type SealedRun = z.infer<typeof run>;
export type SealsPage = z.infer<typeof output>;

/** The `snowball.comment_seal` result. */
export function parseSealComment(value: unknown): SealComment {
  const parsed = comment.safeParse(value);
  if (!parsed.success) throw new Error('The ledger returned a comment in an unexpected shape.');
  return parsed.data;
}

/** The `snowball.list_seals` result, or an error naming what was wrong with it. */
export function parseSeals(value: unknown): SealsPage {
  const parsed = output.safeParse(value);
  if (!parsed.success) throw new Error('The ledger returned seals in an unexpected shape.');
  return parsed.data;
}
