/** Native app access as the bridge reports it: the desktop owner's live local
 * consent intersected with current grants. It is read here and never enabled
 * here; only the owner, at the desktop, turns it on. */
export type NativeAccessState = 'off' | 'revocation_pending' | 'unavailable' | 'inspection_only' | 'controllable';

export interface NativeAccess {
  state: NativeAccessState;
  revision: number;
  installationId: string | null;
}

export const ACCESS_LABELS: Record<NativeAccessState, string> = {
  off: 'Off',
  revocation_pending: 'Revocation pending',
  unavailable: 'Unavailable',
  inspection_only: 'Inspection only',
  controllable: 'Controllable'
};

const STATES = new Set<string>(Object.keys(ACCESS_LABELS));

/** Strict: anything unexpected is refused rather than shown as some state. */
export function parseAccess(value: Record<string, unknown>): NativeAccess {
  const { state, resources_revision: revision, installation_id: installationId } = value;
  if (typeof state !== 'string' || !STATES.has(state)) throw new Error('Unknown native access state.');
  if (typeof revision !== 'number' || !Number.isSafeInteger(revision) || revision < 0) throw new Error('Invalid desktop resource revision.');
  if (installationId !== null && typeof installationId !== 'string') throw new Error('Invalid installation.');
  return { state: state as NativeAccessState, revision, installationId };
}

/** Turning off is offered only while a bound connector could still act. */
export function canDisable(access: NativeAccess): boolean {
  return access.installationId !== null
    && (access.state === 'unavailable' || access.state === 'inspection_only' || access.state === 'controllable');
}

/** The one owner change this surface sends, compare-and-swapped on the read revision. */
export function disableChange(access: NativeAccess) {
  if (!canDisable(access) || access.installationId === null) return null;
  return {
    expected_revision: access.revision,
    change: { change: 'disable_connector' as const, installation_id: access.installationId }
  };
}
