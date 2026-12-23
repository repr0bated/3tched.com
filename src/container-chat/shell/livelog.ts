// The live log surface: every Snowball ledger entry, agents' handoffs as they work and host
// procfs readings. The backend declares the surface in the sealed threetched schema and streams
// it through `livelog.follow`; this file only validates both shapes. Everything but the procfs
// reading derives from the one ledger; the procfs reading is live only.
import { z } from 'zod';

const surfaces = z.object({ fields: z.object({ ui_surfaces: z.object({ default: z.array(z.object({
  path: z.string(), name: z.string(), schema: z.string(), purpose: z.string()
})) }) }) });

const purpose = z.strictObject({
  livelog: z.literal(1),
  follow: z.literal('livelog.follow'),
  tabs: z.tuple([z.literal('live'), z.literal('handoffs'), z.literal('ledger')])
});

/** True when the pinned threetched blob declares exactly one valid live log surface. */
export function parseLivelogSurface(value: unknown): boolean {
  const found = surfaces.safeParse(value).data?.fields.ui_surfaces.default.filter(s =>
    s.path === '/livelog' && s.name === 'livelog' && s.schema === 'livelog.live');
  if (found?.length !== 1) return false;
  try {
    purpose.parse(JSON.parse(found[0].purpose));
    return true;
  } catch {
    return false;
  }
}

const runStatus = z.enum(['working', 'blocked', 'waiting', 'done']);

const step = z.object({ state: z.enum(['done', 'working', 'todo']), text: z.string() });

const handoff = z.object({
  run_id: z.string(),
  agent: z.string(),
  task: z.string(),
  status: runStatus,
  line: z.string(),
  steps: z.array(step).default([]),
  blockers: z.string().nullish(),
  needs_owner: z.string().nullish(),
  next: z.string().nullish(),
  commits: z.array(z.string()).default([])
});

const entry = z.object({
  event_id: z.number().int().nonnegative(),
  event_hash: z.string(),
  timestamp: z.string(),
  actor_id: z.string(),
  session_id: z.string().nullish(),
  plugin_id: z.string(),
  method: z.string().nullish(),
  kind: z.string(),
  status: z.string().nullish(),
  operation_id: z.string().nullish()
});

const run = z.object({
  run_id: z.string(),
  actor_id: z.string(),
  event_id: z.number().int().nonnegative(),
  updated_at: z.string(),
  handoff,
  lines: z.array(z.object({
    event_id: z.number().int().nonnegative(),
    timestamp: z.string(),
    status: runStatus,
    line: z.string()
  }))
});

const process = z.object({ pid: z.number().int(), name: z.string(), memory_bytes: z.number(), status: z.string() });

const procfs = z.object({
  loadavg: z.object({ observed_at: z.string(), load1: z.number(), load5: z.number(), load15: z.number() }),
  memory: z.object({ observed_at: z.string(), total_kb: z.number(), available_kb: z.number(), used_kb: z.number() }),
  processes: z.object({ observed_at: z.string(), processes: z.array(process) })
});

const page = z.object({
  entries: z.array(entry),
  tip_event_id: z.number().int().nonnegative(),
  truncated: z.boolean(),
  handoffs: z.array(run).nullish(),
  procfs: procfs.nullish()
});

export type LedgerEntry = z.infer<typeof entry>;
export type HandoffRun = z.infer<typeof run>;
export type ProcfsReading = z.infer<typeof procfs>;
export type LivelogPage = z.infer<typeof page>;

export function parseLivelog(value: unknown): LivelogPage {
  return page.parse(value);
}
