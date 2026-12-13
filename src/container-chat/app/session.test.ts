import { get } from 'svelte/store';
import { expect, it, vi } from 'vitest';
import type { PickerOptions } from '../../chat/native-routing';
import { ReceiptError, type Door, type Receipt } from '../door/types';
import { Session } from './session';

const personal = { mode: 'personal', allowed_modes: ['personal', 'project'] };
const project = { ...personal, mode: 'project', project_id: 'p1' };
const offered: PickerOptions = {
  modes: [{ id: 'project', label: 'Project' }],
  providers: [{ ref: 'family.profile', label: 'Profile', models: ['configured'] }]
};
const binding = { mode: 'project', provider: 'family.profile', model: 'configured' } as const;
const completed = (result: unknown): Receipt => ({ outcome: 'completed', result });

function setup() {
  const callMethod = vi.fn<Door['callMethod']>();
  const session = new Session({ callMethod }, () => { throw new Error('Unexpected subscription.'); });
  return { session, callMethod };
}

it('coalesces reseals behind one catalog read without starving chat or publishing stale components', async () => {
  const first = Promise.withResolvers<Receipt>();
  const latest = Promise.withResolvers<Receipt>();
  const last = Promise.withResolvers<Receipt>();
  const reads = [first, latest, last];
  const settled = Promise.withResolvers<void>();
  const reseal = Promise.withResolvers<void>();
  const end = Promise.withResolvers<void>();
  const abort = new AbortController();
  const frame = (catalog_hash: string) => ({
    kind: 'heartbeat' as const, catalog_hash, plugin_id: '', object_path: '', state_generation: 1n,
  });
  let generation = 0;
  const session = new Session({
    async callMethod(_plugin, method) {
      if (method === 'get_context') return completed(personal);
      if (method === 'list_components') return reads.shift()!.promise;
      throw new Error(`Unexpected call: ${method}`);
    }
  }, async function* () {
    yield frame(String(++generation));
    if (generation < 4) yield frame(String(generation + 1));
    else if (generation === 4) {
      settled.resolve();
      await reseal.promise;
      yield frame('5');
    } else await end.promise;
  });
  const published: string[] = [];
  const unsubscribe = session.catalog.subscribe(({ components }) => {
    if (components) published.push(components[0].name);
  });
  const listed = (name: string) => completed({ components: [{ name, props_schema: { type: 'object' } }] });
  const feed = session.run(abort.signal);
  try {
    await settled.promise;
    expect(reads).toHaveLength(2);
    await expect(session.turnMode()).resolves.toBe('personal');
    first.resolve(listed('Obsolete'));
    latest.resolve(listed('Current'));
    await vi.waitFor(() => expect(published).toEqual(['Current']));

    reseal.resolve();
    await vi.waitFor(() => expect(reads).toHaveLength(0));
    expect(get(session.catalog).components).toBeUndefined();
    abort.abort();
    last.resolve(listed('After unmount'));
    end.resolve();
    await feed;
    expect(published).toEqual(['Current']);
  } finally {
    abort.abort();
    reseal.resolve();
    end.resolve();
    unsubscribe();
  }
});

it('keeps the previous project available for chat after a refused switch', async () => {
  const { session, callMethod } = setup();
  callMethod.mockResolvedValueOnce(completed(project))
    .mockRejectedValueOnce(new ReceiptError({ outcome: 'refused' }, 'Denied'));
  await session.readContext();
  await expect(session.selectContext('project', 'p2')).rejects.toThrow('Denied');
  expect(get(session.context)).toMatchObject({ mode: 'project', project: 'p1' });
  await expect(session.turnMode()).resolves.toBe('project');
  expect(callMethod).toHaveBeenCalledTimes(2);
});

it.each([
  new ReceiptError({ outcome: 'outcome_unknown' }, 'Unreadable'),
  new Error('Disconnected'),
  completed({ mode: 'project', project_id: 'another-project' }),
])('reconciles an uncertain switch with a read, not another write: %s', async failure => {
  const { session, callMethod } = setup();
  callMethod.mockResolvedValueOnce(completed(personal));
  if (failure instanceof Error) callMethod.mockRejectedValueOnce(failure);
  else callMethod.mockResolvedValueOnce(failure);
  callMethod.mockResolvedValueOnce(completed(project));
  await session.readContext();
  await expect(session.selectContext('project', 'p1')).rejects.toThrow();
  expect(get(session.context)).toMatchObject({ mode: 'project', project: 'p1' });
  await expect(session.turnMode()).resolves.toBe('project');
  expect(callMethod.mock.calls.map(([, method]) => method)).toEqual(['get_context', 'select_context', 'get_context']);
});

it('blocks turns when reconciliation fails and an earlier read arrives late', async () => {
  const { session, callMethod } = setup();
  const earlierRead = Promise.withResolvers<Receipt>();
  callMethod.mockResolvedValueOnce(completed(personal))
    .mockReturnValueOnce(earlierRead.promise)
    .mockRejectedValueOnce(new Error('Disconnected'))
    .mockRejectedValueOnce(new Error('Unavailable'));
  await session.readContext();
  const earlier = session.readContext();
  await expect(session.selectContext('project', 'p1')).rejects.toThrow();
  earlierRead.resolve(completed(personal));
  await expect(earlier).rejects.toThrow();
  await expect(session.turnMode()).rejects.toThrow(/confirm/i);
});

it('ignores a late binding for the previous project and keeps an explicitly unbound agent selectable', async () => {
  const { session, callMethod } = setup();
  const previous = Promise.withResolvers<Receipt>();
  const unbound = { mode: 'project', provider: '', model: '' };
  callMethod.mockResolvedValueOnce(completed(project))
    .mockReturnValueOnce(previous.promise)
    .mockResolvedValueOnce(completed({ mode: 'project', project_id: 'p2' }))
    .mockResolvedValueOnce(completed(unbound))
    .mockResolvedValueOnce(completed(binding));
  await session.readContext();
  const stale = session.readSelection('project', offered);
  await session.selectContext('project', 'p2');
  await expect(session.readSelection('project', offered)).resolves.toEqual(unbound);
  previous.resolve(completed(binding));
  await expect(stale).rejects.toThrow();
  await expect(session.selectModel(binding, offered)).resolves.toEqual(binding);
});

it('does not interpret a refused binding read as permission to set a model', async () => {
  const { session, callMethod } = setup();
  callMethod.mockResolvedValueOnce(completed(project))
    .mockRejectedValueOnce(new ReceiptError({ outcome: 'refused' }, 'Not owned'));
  await session.readContext();
  await expect(session.readSelection('project', offered)).rejects.toThrow('Not owned');
  await expect(session.selectModel(binding, offered)).rejects.toThrow();
  expect(callMethod).toHaveBeenCalledTimes(2);
  await expect(session.turnMode()).resolves.toBe('project');
});

it('does not switch contexts during a turn or accept a mode outside admission', async () => {
  const { session, callMethod } = setup();
  callMethod.mockResolvedValueOnce(completed(personal));
  await session.sendTurn(async mode => {
    expect(mode).toBe('personal');
    await expect(session.selectContext('project', 'p1')).rejects.toThrow();
  });
  await expect(session.selectContext('ui_render')).rejects.toThrow();
  expect(callMethod).toHaveBeenCalledTimes(1);
});
