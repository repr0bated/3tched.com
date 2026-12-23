import { z } from 'zod';
import { parseMountedCatalog } from '../../chat/mounted-catalog-contract';
import { isRunnable } from '../catalog/runnable';
import type { Receipt } from '../door/types';

/** The five scope labels, verbatim (requirements 2.3a). */
export const SCOPE_LABELS = [
  'Local Linux desktop', 'Local Linux system', 'Streamed guest desktop', 'Guest service', 'Backend host'
] as const;
export type ScopeLabel = (typeof SCOPE_LABELS)[number];

export type ServiceAction = 'inspect' | 'run' | 'shutdown';
const ACTIONS: readonly ServiceAction[] = ['inspect', 'run', 'shutdown'];
export const ACTION_LABELS: Record<ServiceAction, string> = { inspect: 'Check status', run: 'Start', shutdown: 'Stop' };

export interface AdminService {
  name: string;
  scope: ScopeLabel;
  actions: ServiceAction[];
}

const binding = z.object({
  resource_id: z.string().min(1), host_id: z.string().min(1), service: z.string().min(1),
  binding_revision: z.number().int().nonnegative(), state: z.enum(['enabled', 'revoked'])
});
const ownResources = z.object({ resources: z.object({ host_services: z.array(binding) }) });

/**
 * Authority first: only the service operations the mounted catalog marks currently granted, and
 * only the caller's own enabled host bindings. Nothing hidden is ever listed or matched.
 */
export function permittedServices(catalog: unknown, resources: unknown): AdminService[] {
  const { views } = parseMountedCatalog(catalog, 'service');
  const plugin = views.flatMap(view => view.plugins).find(entry => entry.plugin_id === 'service');
  if (!plugin) return [];
  const actions = ACTIONS.filter(method =>
    plugin.operations.some(operation => operation.method === method && isRunnable(operation)));
  if (!actions.length) return [];
  const { resources: { host_services } } = ownResources.parse(resources);
  const names = [...new Set(host_services.filter(entry => entry.state === 'enabled').map(entry => entry.service))];
  return names.sort().map(name => ({ name, scope: 'Backend host', actions: [...actions] }));
}

/** Exactly the matching permitted services; more than one means the caller must choose. */
export function matchServices(services: AdminService[], text: string): AdminService[] {
  const wanted = text.trim().toLowerCase();
  if (!wanted) return [];
  return services.filter(service => service.name.toLowerCase().includes(wanted));
}

export type ReceiptKind =
  | 'accepted' | 'awaiting_confirmation' | 'denied' | 'invalid' | 'unknown_service' | 'failed' | 'uncertain';

export interface ReceiptView {
  kind: ReceiptKind;
  /** Operation reference only; never a credential or a private payload. */
  operation_id?: string;
  detail: string;
}

const DETAIL: Record<ReceiptKind, string> = {
  accepted: 'Accepted by the supervisor. This is not a health or readiness check.',
  awaiting_confirmation: 'Waiting for your confirmation before anything happens.',
  denied: 'You are not permitted to do this.',
  invalid: 'The request was not valid, so nothing was sent.',
  unknown_service: 'This service is not present on the backend host.',
  failed: 'The request was refused. Nothing was changed.',
  uncertain: 'The outcome is unknown. Check the status before trying again.'
};

function message(receipt: Receipt): string {
  const error = receipt.error as { message?: unknown } | undefined;
  const result = receipt.result as { error?: unknown } | undefined;
  return [error?.message, result?.error].filter(part => typeof part === 'string').join(' ');
}

function stage(receipt: Receipt): string | undefined {
  const result = receipt.result as { stage?: unknown } | undefined;
  return typeof result?.stage === 'string' ? result.stage : undefined;
}

/** Map one door receipt to what the human sees. Unrecognised refusals are failures, never success. */
export function describeReceipt(receipt: Receipt): ReceiptView {
  const operation_id = typeof receipt.operation_id === 'string' ? receipt.operation_id : undefined;
  const text = message(receipt);
  let kind: ReceiptKind;
  if (receipt.outcome === 'completed' && receipt.success !== false) kind = 'accepted';
  else if (receipt.outcome === 'outcome_unknown' || receipt.outcome !== 'refused') kind = 'uncertain';
  else if (/confirmation[ _]pending/iu.test(text)) kind = 'awaiting_confirmation';
  else if (/is not present on this host/iu.test(text)) kind = 'unknown_service';
  else if (stage(receipt) === 'parse' || stage(receipt) === 'validate') kind = 'invalid';
  else if (stage(receipt) === 'call' || /denied|not permitted|not available to this caller/iu.test(text)) kind = 'denied';
  else kind = 'failed';
  return { kind, ...(operation_id ? { operation_id } : {}), detail: DETAIL[kind] };
}

const observed = z.strictObject({
  name: z.string().min(1), active_state: z.string().min(1), sub_state: z.string().min(1),
  main_pid: z.number().int().positive().nullable().optional(), up_time: z.string().nullable().optional()
});

export type Observation =
  | { kind: 'observed'; active_state: string; sub_state: string; main_pid?: number | null; up_time?: string | null; at: number }
  | { kind: 'absent'; at: number }
  | { kind: 'unavailable'; at: number };

/** A fresh inspection result, checked against the service it was asked about. */
export function observation(name: string, receipt: Receipt, at = Date.now()): Observation {
  const view = describeReceipt(receipt);
  if (view.kind === 'unknown_service') return { kind: 'absent', at };
  if (view.kind !== 'accepted') return { kind: 'unavailable', at };
  const parsed = observed.safeParse(innerResult(receipt));
  if (!parsed.success || parsed.data.name !== name) return { kind: 'unavailable', at };
  const { active_state, sub_state, main_pid, up_time } = parsed.data;
  return { kind: 'observed', active_state, sub_state, main_pid, up_time, at };
}

function innerResult(receipt: Receipt): unknown {
  const outer = (receipt.result ?? {}) as Record<string, unknown>;
  return outer.result ?? outer;
}

/** An observation taken before the latest action no longer describes the service. */
export function isStale(seen: Observation | undefined, actedAt: number | undefined): boolean {
  return !!seen && actedAt !== undefined && seen.at < actedAt;
}
