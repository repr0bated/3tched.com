import { expect, it } from 'vitest';
import { act, cleanup, fireEvent, render, screen } from '../../test/native';
import { Session } from '../app/session';
import { ReceiptError, type Receipt } from '../door/types';
import ModelModePicker from './ModelModePicker.svelte';
import type { PickerSurface } from './picker';

const surface: PickerSurface = {
  picker: 3,
  actions: {
    context: 'project.get_context', projects: 'project.list', mode: 'project.select_context',
    options: 'threetched.PickerOptions', selection: 'threetched.PickerSelection', select: 'threetched.PickerSelect'
  },
  controls: [
    { field: 'mode', source: 'modes', label: 'Mode' },
    { field: 'project', source: 'projects', label: 'Workspace' },
    { field: 'provider', source: 'providers', label: 'Profile', binding: 'agents.<alias>.model_provider', description: 'Select profile' },
    { field: 'model', source: 'providers[].models', label: 'Model', binding: 'providers.models.<type>.<alias>.model', description: 'Select model' }
  ]
};

it('keeps admitted modes and projects interactive while providers load and restores the native controls on refusal', async () => {
  const options = Promise.withResolvers<Receipt>();
  const end = Promise.withResolvers<void>();
  const session = new Session({
    async callMethod(_plugin, method) {
      switch (method) {
        case 'get_context': return { outcome: 'completed', result: { mode: 'project', project_id: 'p1', allowed_modes: ['project', 'personal'] } };
        case 'list': return { outcome: 'completed', result: { projects: [
          { project_id: 'p1', title: 'First', status: 'ready' }, { project_id: 'p2', title: 'Second', status: 'ready' },
          { project_id: 'p3', title: 'Pending', status: 'starting' }
        ] } };
        case 'PickerOptions': return options.promise;
        case 'select_context': throw new ReceiptError({ outcome: 'refused' }, 'Denied');
        default: throw new Error(`Unexpected call: ${method}`);
      }
    }
  }, async function* () {
    yield {
      plugin_id: 'threetched', kind: 'initial', object_path: '/', state_generation: 1n,
      schema: true, schema_hash: 'schema', catalog_hash: 'catalog',
      value: { fields: { ui_surfaces: { default: [{
        path: '/chat', name: 'chat.picker', schema: 'threetched.chat.picker', purpose: JSON.stringify(surface)
      }] } } }
    };
    await end.promise;
  });
  const feed = session.run();
  try {
    render(ModelModePicker, { session });
    await screen.findByRole('option', { name: 'Second' });
    expect(screen.queryByRole('option', { name: 'Pending' })).toBeNull();
    const project = screen.getByRole('radio', { name: 'Project' });
    const personal = screen.getByRole('radio', { name: 'Personal' });
    const projects = screen.getByRole('combobox', { name: 'Workspace' });
    expect(projects).toBeEnabled();
    fireEvent.click(personal);
    await screen.findByText(/Denied/);
    expect(project).toBeChecked();
    expect(personal).not.toBeChecked();
    await act(() => fireEvent.change(projects, { target: { value: 'p2' } }));
    expect(projects).toHaveValue('p1');
    await expect(session.turnMode()).resolves.toBe('project');

    options.resolve({ outcome: 'completed', result: { modes: [
      { id: 'project', label: 'Project work' }, { id: 'control_plane', label: 'Admin' }
    ], providers: [] } });
    expect(await screen.findByRole('radio', { name: 'Project work' })).toBeChecked();
    expect(personal).toBeEnabled();
    expect(screen.queryByRole('radio', { name: 'Admin' })).toBeNull();
  } finally {
    cleanup();
    end.resolve();
    await feed;
  }
});
