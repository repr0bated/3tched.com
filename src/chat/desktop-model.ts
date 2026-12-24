/**
 * The desktop's model pair. Temporary until Gnoppix ships: until then any
 * working model is fine and nothing spends time on selection UIs.
 *
 * Deliberate, for two reasons:
 * `opencode`/`deepseek-v4.1-flash` is the pair proven live here (2026-12-24,
 * turn completed, status=complete). The picker has been the load-path
 * slow-downer, so chat answers without it; when Gnoppix ships, the model
 * becomes selectable and the default settles on a Gnoppix open-weight base.
 *
 * Mode is separate and always rides the turn: this shape defaults to render, so
 * a desktop turn needs no mode decision. The picker's code stays.
 */
export const DESKTOP_PROVIDER = 'opencode';
export const DESKTOP_MODEL = 'deepseek-v4.1-flash';
