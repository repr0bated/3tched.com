import { expect, it, onTestFinished, vi } from 'vitest';
import { act, cleanup, fireEvent, screen, render } from '../../test/native';
import { Session, type DesktopView } from '../app/session';
import type { Door, Receipt } from '../door/types';
import ChatCanvas from './ChatCanvas.svelte';

const completed = (result: unknown): Receipt => ({ outcome: 'completed', result });
const state = (view: DesktopView) => ({
  kind: 'initial' as const, plugin_id: 'browser_desktop', object_path: '/', state_generation: 1n, value: view
});

function catalog(configure: boolean, open: boolean) {
  const operation = (method: string, granted: boolean) => ({
    method, currently_granted: granted,
    call_path: `plugins/browser_desktop/operations/${method}/call`,
    metadata_path: `plugins/browser_desktop/operations/${method}/metadata.json`
  });
  const plugin = {
    plugin_id: 'browser_desktop', object_hash: 'object', schema_hash: 'schema', schema: {},
    state: 'not_requested', operations: [operation('set_mode', configure), operation('open', open)]
  };
  return { views: [
    { view_id: '3tchedFS', source_catalog_hash: 'catalog', source_catalog_generation: 1, plugins: [plugin] },
    { view_id: 'threetchedFS', source_catalog_hash: 'catalog', source_catalog_generation: 1, plugins: [] }
  ] };
}

function fixture(initial: DesktopView, options?: { configure?: boolean; open?: boolean; reply?: (input: unknown) => unknown }) {
  const configure = options?.configure ?? true;
  const open = options?.open ?? true;
  let pending = Promise.withResolvers<DesktopView | undefined>();
  const end = Promise.withResolvers<void>();
  const callMethod = vi.fn<Door['callMethod']>(async (plugin, method, input) => {
    if (plugin === 'json_render' && method === 'list_components') return completed({ components: [] });
    if (plugin === 'fuse' && method === 'get_catalog') return completed(catalog(configure, open));
    if (plugin === 'browser_desktop' && method === 'set_mode') return completed(options?.reply?.(input) ?? { state: initial });
    if (plugin === 'browser_desktop' && method === 'open') return completed({});
    throw new Error(`Unexpected door call ${plugin}.${method}`);
  });
  const requests = (method: string) => callMethod.mock.calls.filter(call => call[1] === method).map(call => call[2]);
  const session = new Session({ callMethod }, async function* (pluginIds) {
    if (pluginIds[0] === 'browser_desktop') {
      yield state(initial);
      for (;;) {
        const next = await pending.promise;
        pending = Promise.withResolvers();
        if (!next) break;
        yield state(next);
      }
    } else await end.promise;
  });
  function mount() {
    render(ChatCanvas, { session, openChat: true });
    const feed = session.run();
    onTestFinished(async () => {
      cleanup();
      pending.resolve(undefined);
      end.resolve();
      await feed;
    });
  }
  return { mount, callMethod, requests, publish: (view: DesktopView) => pending.resolve(view) };
}

const button = (name: string) => screen.getByRole('button', { name });

it('shows the committed phase and does not open when desktop is enabled', async () => {
  const { mount, requests } = fixture({ mode: 'off', phase: 'inactive', revision: 4 });
  mount();
  expect(await screen.findByText('Actual phase: Inactive')).toBeVisible();
  expect(button('Open desktop')).toBeDisabled();
  fireEvent.click(screen.getByRole('radio', { name: 'On demand' }));
  fireEvent.click(button('Allow desktop on demand'));
  await vi.waitFor(() => expect(requests('set_mode')).toEqual([{ mode: 'on_demand', expected_revision: 4 }]));
  expect(requests('open')).toEqual([]);
  expect(screen.getByRole('status')).toHaveTextContent('Waiting for the committed desktop state');
  expect(screen.queryByText('Committed desktop is On demand')).toBeNull();
});

it('warns before turn-off, discards a cancelled confirmation, and waits for the committed stop', async () => {
  const { mount, requests, publish } = fixture({ mode: 'on_demand', phase: 'running', revision: 3 }, {
    reply: (input) => {
      const request = input as { confirmation?: string };
      return request.confirmation
        ? { state: { mode: 'off', phase: 'stop_pending', revision: 4 } }
        : { state: { mode: 'on_demand', phase: 'running', revision: 3 }, confirmation: 'single-use' };
    }
  });
  mount();
  expect(await screen.findByText('Actual phase: Running')).toBeVisible();
  fireEvent.click(button('Turn off Desktop'));
  expect(await screen.findByRole('button', { name: 'Confirm turn off' })).toBeVisible();
  expect(document.body).not.toHaveTextContent('single-use');
  fireEvent.click(button('Cancel'));
  expect(requests('set_mode')).toEqual([{ mode: 'off', expected_revision: 3 }]);
  fireEvent.click(button('Turn off Desktop'));
  fireEvent.click(await screen.findByRole('button', { name: 'Confirm turn off' }));
  await vi.waitFor(() => expect(requests('set_mode')[1]).toMatchObject({ mode: 'off', expected_revision: 3, confirmation: 'single-use' }));
  expect(screen.queryByText('Stop pending. The desktop is not off yet.')).toBeNull();
  await act(() => publish({ mode: 'off', phase: 'stop_pending', revision: 4 }));
  expect(await screen.findByText('Stop pending. The desktop is not off yet.')).toBeVisible();
});

it('keeps settings read only and disables open while a stop is pending', async () => {
  const { mount, requests } = fixture({ mode: 'off', phase: 'stop_pending', revision: 5 }, { configure: false });
  mount();
  expect(await screen.findByText('Desktop settings are read only.')).toBeVisible();
  expect(button('Turn off Desktop')).toBeDisabled();
  expect(button('Open desktop')).toBeDisabled();
  expect(button('Retry stop')).toBeDisabled();
  fireEvent.click(button('Disconnect'));
  expect(requests('set_mode')).toEqual([]);
  expect(requests('open')).toEqual([]);
});

it('does not treat disconnect as turn-off', async () => {
  const { mount, requests } = fixture({ mode: 'on_demand', phase: 'attached', revision: 8 }, {
    reply: () => ({ state: { mode: 'off', phase: 'stop_pending', revision: 8 } })
  });
  mount();
  expect(await screen.findByText('Actual phase: Viewing')).toBeVisible();
  expect(button('Open desktop')).toBeDisabled();
  fireEvent.click(button('Open desktop'));
  expect(requests('open')).toEqual([]);
  fireEvent.click(button('Disconnect'));
  expect(screen.getByRole('status')).toHaveTextContent('Disconnect ends only the view');
  expect(requests('set_mode')).toEqual([]);
});
