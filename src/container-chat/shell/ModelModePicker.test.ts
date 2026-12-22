import { expect, it, vi } from 'vitest';
import { act, cleanup, fireEvent, render, screen, waitFor } from '../../test/native';
import ContainerChat from '../ContainerChat.svelte';
import { Session } from '../app/session';
import * as client from '../door/client';
import { ReceiptError, type Receipt } from '../door/types';
import ChatCanvas from './ChatCanvas.svelte';
import ModelModePicker from './ModelModePicker.svelte';
import type { PickerSurface } from './picker';

const surface: PickerSurface = {
  picker: 4,
  actions: {
    context: 'project.get_context', mode: 'project.select_context',
    options: 'threetched.PickerOptions', models: 'threetched.PickerModels',
    selection: 'threetched.PickerSelection', select: 'threetched.PickerSelect'
  },
  controls: [
    { field: 'mode', source: 'modes', label: 'Mode' },
    { field: 'provider', source: 'providers', label: 'Provider', binding: 'agents.<alias>.model_provider', description: 'Select provider' },
    { field: 'model', source: 'models', label: 'Model', binding: 'providers.models.<type>.<alias>.model', description: 'Select model' }
  ]
};

const pickerFrame = {
  plugin_id: 'threetched', kind: 'initial', object_path: '/', state_generation: 1n,
  schema: true, schema_hash: 'schema', catalog_hash: 'catalog',
  value: { fields: { ui_surfaces: { default: [{
    path: '/chat', name: 'chat.picker', schema: 'threetched.chat.picker', purpose: JSON.stringify(surface)
  }] } } }
} as const;

it('keeps chat and the pinned picker mounted through a slow, refused catalog and a feed refresh', async () => {
  const listed = Promise.withResolvers<Receipt>();
  const reconnect = Promise.withResolvers<void>();
  const end = Promise.withResolvers<void>();
  let subscriptions = 0;
  let catalogs = 0;
  const door = vi.spyOn(client, 'createDoor').mockReturnValue({
    door: {
      async callMethod(_plugin, method) {
        switch (method) {
          case 'list_components':
            if (++catalogs === 1) return listed.promise;
            return { outcome: 'completed', result: { components: [{ name: 'Text', props_schema: { type: 'object' } }] } };
          case 'get_context': return { outcome: 'completed', result: { mode: 'personal', allowed_modes: ['personal'] } };
          case 'PickerOptions': return { outcome: 'completed', result: { modes: [{ id: 'personal', label: 'Personal' }], providers: [], help: '', can_select: false } };
          case 'list_candidates': return { outcome: 'completed', result: { candidates: [], total: 0 } };
          default: throw new Error(`Unexpected call: ${method}`);
        }
      }
    },
    async *subscribe() {
      const first = ++subscriptions === 1;
      yield pickerFrame;
      if (first) {
        await reconnect.promise;
        throw Object.assign(new Error('Lost cursor'), { code: 'DATA_LOSS' });
      }
      await end.promise;
    }
  });
  try {
    render(ContainerChat, { openChat: true });
    const input = await screen.findByRole('textbox', { name: 'Message' });
    fireEvent.input(input, { target: { value: 'Keep this draft' } });
    fireEvent.click(screen.getByRole('button', { name: 'Settings' }));
    expect(await screen.findByRole('radio', { name: 'Personal' })).toBeChecked();
    expect(screen.queryByRole('region', { name: 'Candidate gallery' })).toBeNull();

    await act(() => listed.reject(new ReceiptError({ outcome: 'refused' }, 'Catalog denied')));
    expect(screen.getByRole('alert')).toHaveTextContent('Catalog denied');
    expect(screen.getByRole('radio', { name: 'Personal' })).toBeEnabled();
    expect(input).toHaveValue('Keep this draft');
    expect(catalogs).toBe(1);
    expect(subscriptions).toBe(1);

    reconnect.resolve();
    expect(await screen.findByRole('link', { name: 'Compliance' })).toBeVisible();
    expect(screen.getByRole('region', { name: 'Candidate gallery' })).toBeVisible();
    expect(screen.queryByText(/Catalog denied/)).toBeNull();
    expect(screen.getByRole('textbox', { name: 'Message' })).toHaveValue('Keep this draft');
    expect(subscriptions).toBe(2);
    expect(catalogs).toBe(2);
  } finally {
    cleanup();
    reconnect.resolve();
    end.resolve();
    door.mockRestore();
  }
});

it('refreshes failed discovery on drawer reopen and reconciles a single model write without restarting chat', async () => {
  const end = Promise.withResolvers<void>();
  const write = Promise.withResolvers<Receipt>();
  const chosen = { mode: 'personal', provider: 'family', model: 'configured' };
  const slow = Promise.withResolvers<Receipt>();
  const lookups: unknown[] = [];
  const writes: unknown[] = [];
  let discovery = 0;
  let selections = 0;
  const session = new Session({
    async callMethod(_plugin, method, args) {
      switch (method) {
        case 'list_components': throw new ReceiptError({ outcome: 'refused' }, 'Catalog denied');
        case 'get_context': return { outcome: 'completed', result: { mode: 'personal', allowed_modes: ['personal'] } };
        case 'PickerOptions':
          if (++discovery === 1) throw new Error('Providers offline');
          return { outcome: 'completed', result: {
            modes: [{ id: 'personal', label: 'Personal' }],
            can_select: true, help: '',
            providers: [
              { key: chosen.provider, label: 'Family' },
              { key: 'custom', label: 'Custom (OpenAI-compatible)' }
            ]
          } };
        case 'PickerModels':
          lookups.push(args);
          if ((args as { provider: string }).provider === 'custom') return slow.promise;
          return { outcome: 'completed', result: {
            provider: 'family', live: true, models: ['other-model', chosen.model]
          } };
        case 'PickerSelection': return { outcome: 'completed', result: ++selections === 1
          ? { mode: 'personal', provider: '', model: '' } : chosen };
        case 'PickerSelect':
          writes.push(args);
          return write.promise;
        default: throw new Error(`Unexpected call: ${method}`);
      }
    }
  }, async function* () {
    yield pickerFrame;
    await end.promise;
  });
  const feed = session.run();
  try {
    render(ChatCanvas, { session, openChat: true });
    const input = await screen.findByRole('textbox', { name: 'Message' });
    fireEvent.input(input, { target: { value: 'Unsent draft' } });
    const toggle = screen.getByRole('button', { name: 'Settings' });
    expect(discovery).toBe(0);
    fireEvent.click(toggle);
    expect(await screen.findByText(/Providers offline/)).toHaveTextContent(/reopen/i);
    expect(screen.getByRole('radio', { name: 'Personal' })).toBeEnabled();

    fireEvent.click(toggle);
    fireEvent.click(toggle);
    const provider = await screen.findByRole('combobox', { name: 'Provider' });
    await waitFor(() => expect(provider).toBeEnabled());
    expect(lookups).toEqual([]);
    fireEvent.click(provider);
    fireEvent.click(screen.getByRole('option', { name: 'Custom (OpenAI-compatible)' }));
    const custom = { provider: 'custom' };
    expect(lookups).toEqual([custom]);
    const manual = screen.getByRole('combobox', { name: 'Model' });
    fireEvent.input(manual, { target: { value: 'typed-before-discovery' } });
    expect(manual).toHaveValue('typed-before-discovery');
    expect(writes).toEqual([]);
    fireEvent.click(provider);
    fireEvent.click(screen.getByRole('option', { name: 'Family' }));
    const models = screen.getByRole('combobox', { name: 'Model' });
    await waitFor(() => expect(models).toBeEnabled());
    await act(() => slow.resolve({ outcome: 'completed', result: { ...custom, live: true, models: ['qwen'] } }));
    expect(lookups).toEqual([custom, { provider: 'family' }]);
    expect(models).toHaveValue('');
    fireEvent.click(models);
    expect(screen.queryByRole('option', { name: 'qwen' })).toBeNull();
    expect(screen.getByRole('option', { name: 'other-model' })).toBeVisible();
    expect(screen.getByRole('button', { name: 'Set model' })).toBeDisabled();
    expect(writes).toEqual([]);
    fireEvent.click(screen.getByRole('option', { name: chosen.model }));
    expect(models).toHaveValue(chosen.model);
    fireEvent.click(screen.getByRole('button', { name: 'Set model' }));
    await waitFor(() => expect(writes).toEqual([chosen]));

    fireEvent.click(toggle);
    await act(() => fireEvent.click(toggle));
    expect(discovery).toBe(2);
    expect(selections).toBe(1);
    write.reject(new ReceiptError({ outcome: 'outcome_unknown' }, 'Receipt lost'));
    await waitFor(() => expect(screen.getByRole('combobox', { name: 'Model' })).toHaveValue(chosen.model));
    expect(selections).toBe(2);
    expect(writes).toEqual([chosen]);
    await expect(session.turnMode()).resolves.toBe('personal');
    expect(screen.getByRole('textbox', { name: 'Message' })).toHaveValue('Unsent draft');
  } finally {
    cleanup();
    end.resolve();
    await feed;
  }
});

it('keeps the active project context while options load and only presents the granted Developer label', async () => {
  const options = Promise.withResolvers<Receipt>();
  const end = Promise.withResolvers<void>();
  const session = new Session({
    async callMethod(_plugin, method) {
      switch (method) {
        case 'list_components': throw new ReceiptError({ outcome: 'refused' }, 'Catalog denied');
        case 'get_context': return { outcome: 'completed', result: { mode: 'project', project_id: 'p1', allowed_modes: ['project', 'personal', 'control_plane'] } };
        case 'PickerOptions': return options.promise;
        case 'select_context': throw new ReceiptError({ outcome: 'refused' }, 'Denied');
        default: throw new Error(`Unexpected call: ${method}`);
      }
    }
  }, async function* () {
    yield pickerFrame;
    await end.promise;
  });
  const feed = session.run();
  try {
    render(ChatCanvas, { session, openChat: true });
    // Mode lives with the chat; Settings holds provider/model only.
    const project = await screen.findByRole('radio', { name: 'Project' });
    const personal = screen.getByRole('radio', { name: 'Personal' });
    expect(screen.queryByRole('radio', { name: 'Control plane' })).toBeNull();
    expect(screen.queryByRole('combobox', { name: 'Workspace' })).toBeNull();
    fireEvent.click(personal);
    await screen.findByText(/Denied/);
    expect(project).toBeChecked();
    expect(personal).not.toBeChecked();
    await expect(session.turnMode()).resolves.toBe('project');

    options.resolve({ outcome: 'completed', result: { modes: [
      { id: 'project', label: 'Project work' }, { id: 'control_plane', label: 'Developer' },
      { id: 'ui_render', label: 'Not admitted' }
    ], providers: [], help: '', can_select: false } });
    expect(await screen.findByRole('radio', { name: 'Project work' })).toBeChecked();
    expect(personal).toBeEnabled();
    expect(screen.getByRole('radio', { name: 'Developer' })).toBeEnabled();
    expect(screen.queryByRole('radio', { name: 'Control plane' })).toBeNull();
    expect(screen.queryByRole('radio', { name: 'Not admitted' })).toBeNull();

    fireEvent.click(screen.getByRole('button', { name: 'Settings' }));
    expect(screen.queryByRole('button', { name: 'Set model' })).toBeNull();
    expect(screen.queryByRole('combobox', { name: 'Provider' })).toBeNull();
    expect(screen.getAllByRole('radio')).toHaveLength(3);
  } finally {
    cleanup();
    end.resolve();
    await feed;
  }
});

it('keeps settings a collapsed dropdown that floats over the page, and mode picks in the chat leave it alone', async () => {
  const end = Promise.withResolvers<void>();
  const selected: unknown[] = [];
  const session = new Session({
    async callMethod(_plugin, method, args) {
      switch (method) {
        case 'list_components': throw new ReceiptError({ outcome: 'refused' }, 'Catalog denied');
        case 'get_context': return { outcome: 'completed', result: { mode: 'personal', allowed_modes: ['personal', 'accountability'] } };
        case 'PickerOptions': return { outcome: 'completed', result: { modes: [], providers: [], help: '', can_select: false } };
        case 'select_context':
          selected.push(args);
          return { outcome: 'completed', result: { mode: 'accountability' } };
        default: throw new Error(`Unexpected call: ${method}`);
      }
    }
  }, async function* () {
    yield pickerFrame;
    await end.promise;
  });
  const feed = session.run();
  const outside = document.createElement('button');
  document.body.append(outside);
  try {
    render(ChatCanvas, { session, openChat: true });
    const toggle = await screen.findByRole('button', { name: 'Settings' });
    const drawer = document.getElementById(toggle.getAttribute('aria-controls')!)!;
    // Collapsed by default: only the toggle shows, and the dropdown is out of the page flow.
    expect(toggle).toHaveAttribute('aria-expanded', 'false');
    expect(drawer).not.toBeVisible();
    expect(getComputedStyle(drawer).position).toBe('absolute');

    fireEvent.click(toggle);
    expect(toggle).toHaveAttribute('aria-expanded', 'true');
    await act(() => fireEvent.keyDown(toggle, { key: 'Escape' }));
    expect(toggle).toHaveAttribute('aria-expanded', 'false');
    expect(toggle).toHaveFocus();

    fireEvent.click(toggle);
    expect(toggle).toHaveAttribute('aria-expanded', 'true');
    await act(() => fireEvent.pointerDown(outside));
    expect(toggle).toHaveAttribute('aria-expanded', 'false');

    fireEvent.click(toggle);
    expect(toggle).toHaveAttribute('aria-expanded', 'true');
    await act(() => fireEvent.focusOut(toggle, { relatedTarget: outside }));
    expect(toggle).toHaveAttribute('aria-expanded', 'false');

    // Mode is picked in the chat, not in Settings: switching it applies the
    // context and does not collapse the settings dropdown.
    fireEvent.click(toggle);
    const ledger = await screen.findByRole('radio', { name: 'Accountability' });
    await waitFor(() => expect(ledger).toBeEnabled());
    fireEvent.click(ledger);
    await waitFor(() => expect(selected).toEqual([{ mode: 'accountability' }]));
    expect(toggle).toHaveAttribute('aria-expanded', 'true');
    await expect(session.turnMode()).resolves.toBe('accountability');
  } finally {
    cleanup();
    outside.remove();
    end.resolve();
    await feed;
  }
});
