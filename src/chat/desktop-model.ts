/**
 * The desktop's model pair, used whenever the picker has no committed value.
 *
 * Deliberate, for two reasons:
 * - Gnoppix ships its free open-weight base models with their evaluation offer,
 *   so the partner's own bundle default is the right default for this product.
 *   When the membership key arrives the model becomes selectable, but the
 *   default stays a Gnoppix open-weight base rather than drifting to whatever
 *   the picker last listed.
 * - The picker has been the load-path slow-downer and the demo is on the 1st, so
 *   chat must answer without it. `opencode`/`deepseek-v4.1-flash` is the pair
 *   proven live here (2026-12-24, turn completed, status=complete).
 *
 * The picker's own code stays; the settings-page split is a later pass. Mode is
 * separate and always rides the turn from the chat side.
 */
export const DESKTOP_PROVIDER = 'opencode';
export const DESKTOP_MODEL = 'deepseek-v4.1-flash';
