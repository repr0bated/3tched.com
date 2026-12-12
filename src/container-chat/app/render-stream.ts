// The chat turn arrives as one ordered UI render stream from this container's door
// (odbus-verified container_ui_door.rs `render_turn`): prose as text parts, canvas patches as
// data-spec parts, and committed SHM plugin state as transient data-state frames. The turn's
// end is the AI SDK finish chunk. Its messageMetadata carries the model and the receipt status
// (`complete`, `refused`, `aborted`, `error`). JEV runs before the gateway, so there is no
// judging phase after text starts.
import { ChangeType } from '../../grpc/gen/operation';
import type { Frame } from '../state/reducer';

export type TurnStatus = 'starting' | 'generating' | 'done' | 'rejected' | 'failed';

export type TurnMeta = {
  model?: string;
  provider?: string;
  status?: string;
};

function text(value: unknown): string | undefined {
  return typeof value === 'string' && value.length > 0 ? value : undefined;
}

/** Finish metadata from the door: model, provider, and receipt status. */
export function turnMeta(value: unknown): TurnMeta | null {
  if (!value || typeof value !== 'object') return null;
  const record = value as Record<string, unknown>;
  const meta: TurnMeta = {
    model: text(record.model),
    provider: text(record.provider),
    status: text(record.status)
  };
  if (!meta.model && !meta.provider && !meta.status) return null;
  return meta;
}

/** Badge state from the AI SDK chat status plus the last answer's finish metadata. */
export function turnStatus(phase: string, meta?: TurnMeta | null, error?: unknown): TurnStatus | null {
  if (phase === 'submitted') return 'starting';
  if (phase === 'streaming') return 'generating';
  if (phase === 'error' || error) return 'failed';
  if (meta?.status === 'refused') return 'rejected';
  if (meta?.status === 'error' || meta?.status === 'aborted') return 'failed';
  if (meta) return 'done';
  return null;
}

/** The one line under the thread. A finished turn names the model the gateway used. */
export function statusLabel(phase: TurnStatus, model?: string): string {
  if (phase === 'starting') return 'Starting…';
  if (phase === 'generating') return 'On it!';
  if (phase === 'rejected') return 'Rejected';
  if (phase === 'failed') return 'Failed';
  return model || 'Done';
}

/** A door data-state chunk as the feed reducer's frame. */
export function stateFrame(data: unknown): Frame | null {
  const d = (data ?? {}) as Record<string, unknown>;
  if (typeof d.plugin_id !== 'string' || typeof d.object_path !== 'string') return null;
  const changeType = typeof d.change_type === 'number' ? d.change_type : 0;
  const schema = changeType === ChangeType.SCHEMA_MIGRATION;
  const value = d.value === null ? undefined : d.value;
  return {
    plugin_id: d.plugin_id,
    object_path: d.object_path,
    kind: 'update',
    schema,
    tombstone: !schema && (changeType === ChangeType.OBJECT_REMOVED || changeType === ChangeType.PROPERTY_DELETE || value === undefined),
    value,
    schema_hash: typeof d.schema_hash === 'string' ? d.schema_hash : '',
    catalog_hash: typeof d.catalog_hash === 'string' ? d.catalog_hash : '',
    state_generation: BigInt(typeof d.state_generation === 'string' && /^\d+$/.test(d.state_generation) ? d.state_generation : '0')
  };
}
