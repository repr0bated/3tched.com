<script lang="ts">
  import { CHAT_MODES, type ChatMode } from '../../chat/chat-mode';
  import { parsePickerOptions, type PickerOptions } from '../../chat/native-routing';
  import type { Session } from '../app/session';

  // The chat mode is the chatbot's own control and lives with the chat.
  // Provider/model stay in Settings. Mode labels prefer the identity's
  // admitted labels (only it knows whether control_plane is Developer,
  // Admin, or Control plane); the local label is the fallback.
  let { session }: { session: Session } = $props();
  const context = $derived(session.context);
  const picker = $derived(session.picker);
  const active = $derived(session.active);
  let options = $state.raw<PickerOptions>();
  let note = $state('');
  let contextError = $state('');
  let disposed = false;
  $effect(() => () => { disposed = true; });

  $effect(() => {
    const surface = $picker;
    contextError = '';
    if (typeof surface === 'string') return;
    let current = true;
    void session.readContext().catch((error: unknown) => {
      if (current) contextError = error instanceof Error ? error.message : 'Chat context unavailable.';
    });
    return () => { current = false; };
  });

  // Only the identity's own label can name control_plane; fetch options
  // solely when that mode is admitted. Other modes use local labels and
  // never trigger a picker read from the chat surface.
  let labelled = false;
  $effect(() => {
    if (labelled || !$context?.allowed.includes('control_plane')) return;
    labelled = true;
    void session.pickerCall('threetched', 'PickerOptions').then(parsePickerOptions).then(
      result => { if (!disposed) options = result; },
      () => { /* control_plane stays hidden without its admitted label */ }
    );
  });

  const modes = $derived(CHAT_MODES
    .filter(entry => $context?.allowed.includes(entry.id))
    .map(entry => options?.modes.find(native => native.id === entry.id && native.label.trim())
      ?? (entry.id === 'control_plane' ? undefined : entry))
    .filter(entry => entry !== undefined));

  async function pickMode(mode: ChatMode) {
    const here = $context;
    if ($active || !here?.allowed.includes(mode)) return;
    note = 'Selecting chat mode…';
    try {
      await session.selectContext(mode, mode === 'project' ? here.project : undefined);
      note = '';
    } catch (error) {
      note = `Mode selection not confirmed: ${(error as Error).message}`;
    }
  }
</script>

<fieldset class="mode" aria-label="Chat mode">
  <legend>Mode</legend>
  {#each modes as entry (entry.id)}
    <label><input type="radio" name="chat-mode" checked={$context?.mode === entry.id}
      disabled={!!$active || (entry.id === 'project' && !$context?.project)}
      onchange={() => void pickMode(entry.id)} />{entry.label}</label>
  {/each}
  <span role="status">{$context ? note : contextError || (typeof $picker === 'string' ? $picker : 'Reading current chat mode…')}</span>
</fieldset>

<style>
  .mode { border: var(--outline); background: var(--paper); font-weight: 700; }
  .mode label { display: inline-flex; gap: 0.3rem; align-items: center; margin-right: 0.8rem; cursor: pointer; }
</style>
