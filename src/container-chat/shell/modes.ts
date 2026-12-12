/** Chat modes the backend defines. */
export const ALL_MODES = ['personal', 'project', 'control_plane', 'accountability', 'notebook_lm', 'ui_render'] as const;
export type ChatMode = (typeof ALL_MODES)[number];

/** Modes the picker offers by container: a subsidiary administers itself and renders views; the
 * owner's container offers Personal, Accountability, Notebook, Render a view and Developer. */
export function modesFor(subsidiary: boolean): ChatMode[] {
  return subsidiary
    ? ['control_plane', 'ui_render']
    : ['personal', 'accountability', 'notebook_lm', 'ui_render', 'control_plane'];
}

/** The backend never offers Personal to a subsidiary and always offers it to every other session
 * (odbus-verified chat_mode_policy::admissible), so its absence marks a subsidiary container. */
export const isSubsidiary = (allowed: readonly string[]) => !allowed.includes('personal');

/** The backend's allowed modes that this container's picker offers, in the picker's order. */
export const offeredModes = (allowed: readonly string[], subsidiary: boolean): ChatMode[] =>
  modesFor(subsidiary).filter((mode) => allowed.includes(mode));

/** The owner's ZeroClaw agent that answers a mode (odbus-verified runtime_chat::chat_agent_alias):
 * Developer turns answer on the control-plane chatbot's agent. */
export function ownerAgent(mode: string): string {
  if (mode === 'control_plane') return 'control_plane';
  if (mode === 'accountability') return 'accountability';
  return 'dashboard';
}

const LABELS: Record<ChatMode, string> = {
  personal: 'Personal',
  project: 'Project',
  control_plane: 'Developer',
  accountability: 'Accountability',
  notebook_lm: 'Notebook',
  ui_render: 'Render a view'
};
/** control_plane in a subsidiary administers that container: Administrative. In the owner's
 * container it is Developer: commands go as control plane through the control-plane chatbot. */
export const modeLabel = (m: ChatMode, subsidiary = false) =>
  subsidiary && m === 'control_plane' ? 'Administrative' : LABELS[m];
