import { z } from 'zod';
import { parseMountedCatalog } from '../../chat/mounted-catalog-contract';
import { isRunnable } from '../catalog/runnable';
import type { Receipt } from '../door/types';

/** The sealed media_player operations a person can press (the list is how they are offered). */
export type PlayerAction = 'status' | 'pause' | 'play' | 'raise' | 'launch';
const ACTIONS: readonly PlayerAction[] = ['status', 'pause', 'play', 'raise', 'launch'];
export const PLAYER_ACTION_LABELS: Record<PlayerAction, string> = {
  status: 'Check', pause: 'Pause', play: 'Play', raise: 'Show window', launch: 'Open'
};

export const PLAYER_CODES = [
  'invalid_input', 'denied', 'desktop_unavailable', 'busy', 'unsupported', 'no_active_instance',
  'ambiguous_target', 'stale_target', 'too_many_choices', 'provider_rejected', 'outcome_unknown'
] as const;
export type PlayerCode = (typeof PLAYER_CODES)[number];

/** One distinct message per closed code. None claims success. */
export const CODE_TEXT: Record<PlayerCode, string> = {
  invalid_input: 'That request was not valid, so nothing was sent.',
  denied: 'You are not permitted to do this.',
  desktop_unavailable: 'The desktop is not reachable right now. Nothing was sent.',
  busy: 'Another player action is still running. Nothing was sent.',
  unsupported: 'No supported player is installed here, or this player cannot do that.',
  no_active_instance: 'No player is running.',
  ambiguous_target: 'More than one player matches. Pick one.',
  stale_target: 'That player changed. The list has been refreshed; pick again.',
  too_many_choices: 'Too many players to list safely.',
  provider_rejected: 'The player refused. Nothing was changed.',
  outcome_unknown: 'The outcome is unknown. Check the player before trying again.'
};

const uuid = z.string().regex(/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/u);
const target = z.discriminatedUnion('kind', [
  z.strictObject({ kind: z.literal('launch'), id: uuid }),
  z.strictObject({ kind: z.literal('instance'), id: uuid })
]);
const choice = z.strictObject({
  label: z.string().min(1).max(128),
  target,
  actions: z.array(z.enum(['launch', 'status', 'pause', 'play', 'raise'])).min(1).max(4)
});
const listed = z.strictObject({ choices: z.array(choice).max(64) });
const playback = z.enum(['playing', 'paused', 'stopped', 'unknown']);
const state = z.strictObject({
  instance: target, playback, can_control: z.boolean(), can_play: z.boolean(), can_pause: z.boolean(), can_raise: z.boolean()
});

export type PlayerTarget = z.infer<typeof target>;
export interface PlayerChoice {
  label: string;
  target: PlayerTarget;
  actions: PlayerAction[];
}

/** The media_player methods the mounted catalog marks runnable for this caller, `list` included. */
export function permittedPlayerMethods(catalog: unknown): Set<string> {
  const { views } = parseMountedCatalog(catalog, 'media_player');
  const plugin = views.flatMap(view => view.plugins).find(entry => entry.plugin_id === 'media_player');
  return new Set(['list', ...ACTIONS].filter(method =>
    plugin?.operations.some(operation => operation.method === method && isRunnable(operation))));
}

/** The choices exactly as listed, each limited to what the catalog permits. A malformed list is refused whole. */
export function parseChoices(result: unknown, permitted: Set<string>): PlayerChoice[] {
  const { choices } = listed.parse(result);
  return choices.map(entry => {
    if (new Set(entry.actions).size !== entry.actions.length) throw new Error('A player choice repeats an action.');
    const fits = entry.target.kind === 'launch'
      ? entry.actions.every(action => action === 'launch')
      : entry.actions.every(action => action !== 'launch');
    if (!fits) throw new Error('A player choice offers an action its target cannot take.');
    return { label: entry.label, target: entry.target, actions: entry.actions.filter(action => permitted.has(action)) };
  });
}

/** Players that share a label are told apart, never merged. */
export function distinctLabels(choices: PlayerChoice[]): string[] {
  const counts = new Map<string, number>();
  for (const { label } of choices) counts.set(label, (counts.get(label) ?? 0) + 1);
  const seen = new Map<string, number>();
  return choices.map(({ label }) => {
    if ((counts.get(label) ?? 0) < 2) return label;
    const index = (seen.get(label) ?? 0) + 1;
    seen.set(label, index);
    return `${label} (${index})`;
  });
}

/** The closed code a refused or uncertain receipt carries. Anything unrecognised is a refusal, never success. */
export function playerCode(receipt: Receipt): PlayerCode | undefined {
  if (receipt.outcome === 'completed' && receipt.success !== false && !receipt.error) return undefined;
  if (receipt.outcome === 'outcome_unknown') return 'outcome_unknown';
  const message = (receipt.error as { message?: unknown } | undefined)?.message;
  const text = typeof message === 'string' ? message : '';
  return PLAYER_CODES.find(code => new RegExp(`(^|[^a-z_])${code}($|[^a-z_])`, 'u').test(text)) ?? 'provider_rejected';
}

const WORDS: Record<z.infer<typeof playback>, string> = {
  playing: 'playing', paused: 'paused', stopped: 'stopped', unknown: 'in an unknown state'
};

/** What the player was observed to do, in words. Only evidence is reported. */
export function describePlayerResult(action: PlayerAction, result: unknown): string {
  switch (action) {
    case 'status':
      return `It is ${WORDS[state.parse(result).playback]}.`;
    case 'pause':
    case 'play': {
      const played = z.strictObject({ disposition: z.enum(['already_requested_state', 'accepted']), observed: state }).parse(result);
      const now = WORDS[played.observed.playback];
      return played.disposition === 'already_requested_state' ? `It was already ${now}, so nothing was sent.` : `Sent. It is now ${now}.`;
    }
    case 'raise': {
      const raised = z.strictObject({ instance: target, disposition: z.literal('accepted'), activation: z.enum(['observed', 'unconfirmed']) }).parse(result);
      return raised.activation === 'observed' ? 'Its window was shown.' : 'Asked it to show its window. That it has focus is not confirmed.';
    }
    case 'launch':
      z.strictObject({ instance: target, disposition: z.literal('launched') }).parse(result);
      return 'Opened, and seen running.';
  }
}
