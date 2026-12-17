import { expect, it, onTestFinished, vi } from 'vitest';
import { act, cleanup, fireEvent, screen, render } from '../../test/native';
import { Session } from '../app/session';
import type { Door, Receipt } from '../door/types';
import ChatCanvas from './ChatCanvas.svelte';

const digest = 'bc'.repeat(32);
const wireguard_pubkey = `${'A'.repeat(42)}E=`;
const session_id = 'f51f49a2-63e2-44af-9b8c-82f6cfc15d20';
const native_uuid = 'f51f49a2-63e2-44af-9b8c-82f6cfc15d21';
const name = 'Workspace';
const completed = (result: unknown): Receipt => ({ outcome: 'completed', result });

function fixture(desktop_mode: 'off' | 'on_demand' = 'off') {
  const instance = { name, config: { 'volatile.uuid': native_uuid } };
  const identity = { session_id, wireguard_pubkey, principal_kind: 'human' };
  const args = {
    wireguard_pubkey: { type: 'string' },
    creation_mode: { $ref: '#/$defs/CreationMode' },
    desktop_mode: { type: 'string', enum: ['off', 'on_demand'], default: 'off' }
  };
  function declaration(method: string, properties: Record<string, unknown>) {
    return {
      required_capability: `cap.fixture.${method}@v1`,
      args: {
        type: 'object', additionalProperties: false, properties,
        required: Object.keys(properties).filter(key => key !== 'desktop_mode'),
        $defs: { CreationMode: { type: 'string', enum: ['attach_existing_human', 'replace_chatbot'] } }
      }
    };
  }
  const methods = {
    get_own_identity: declaration('get_own_identity', {}),
    inspect_provision_preflight: declaration('inspect_provision_preflight', args),
    prepare_container: declaration('prepare_container', { ...args, operation_id: { type: 'string', format: 'uuid' } }),
    provision_container: declaration('provision_container', { ...args, plan_sha256: { type: 'string', pattern: '^[a-f0-9]{64}$' } })
  };
  const own = {
    identity, principal_id: 'operator', held_capabilities: Object.values(methods).map(method => method.required_capability)
  };
  const plugin = {
    plugin_id: 'identity_sled', schema_hash: 'schema', object_hash: 'object', state: 'not_requested',
    schema: { methods }, operations: Object.keys(methods).map(method => ({
      method, currently_granted: true, call_path: `plugins/identity_sled/operations/${method}/call`,
      metadata_path: `plugins/identity_sled/operations/${method}/metadata.json`
    }))
  };
  const view = { view_id: '3tchedFS', source_catalog_hash: 'catalog', source_catalog_generation: 1, plugins: [plugin] };
  const catalog = { views: [view, { ...view, view_id: 'threetchedFS', plugins: [] }] };
  const preflight = {
    session_id, wireguard_pubkey, desktop_mode, expected_revision: 7, expected_revision_operation_id: 'prior',
    previous_instance: null, previous_instance_etag: 'etag', previous_native_instance: instance
  };
  const preparation = { session_id, desktop_mode, name, native_uuid, phase: 'existing-native', replayed: true };
  const provision = {
    identity: { ...identity, instance }, desktop_mode, plan_sha256: digest, operation_id: `native-attachment-${digest}`,
    committed_revision: 8, replayed: false
  };
  const callMethod = vi.fn<Door['callMethod']>(async (pluginId, method, input) => {
    if (pluginId === 'json_render' && method === 'list_components') {
      return completed({ components: [{ name: 'Text', props_schema: { type: 'object' } }] });
    }
    if (pluginId === 'json_render' && method === 'list_candidates') return completed({ candidates: [], total: 0 });
    if (pluginId === 'fuse' && method === 'get_catalog') return completed(catalog);
    if (pluginId === 'identity_sled') {
      if (method === 'get_own_identity') return completed(own);
      if (method === 'inspect_provision_preflight') return completed(preflight);
      if (method === 'prepare_container' && input && typeof input === 'object' && 'operation_id' in input) {
        return completed({ ...preparation, operation_id: input.operation_id });
      }
      if (method === 'provision_container') return completed(provision);
    }
    throw new Error('Unexpected door call');
  });
  const requests = (method: string) => callMethod.mock.calls.filter(call => call[1] === method).map(call => call[2]);
  const end = Promise.withResolvers<void>();
  const session = new Session({ callMethod }, async function* () {
    yield {
      kind: 'initial', plugin_id: 'identity_sled', object_path: '/', state_generation: 1n,
      schema: true, schema_hash: 'schema', catalog_hash: 'catalog', value: plugin.schema
    };
    await end.promise;
  });
  function mount() {
    render(ChatCanvas, { session, openChat: true });
    const feed = session.run();
    onTestFinished(async () => {
      cleanup();
      end.resolve();
      await feed;
    });
  }
  return { mount, end, session, callMethod, requests, own, plugin, view, preflight, preparation, provision };
}

const button = (name: string) => screen.getByRole('button', { name });
async function review() {
  const hash = await screen.findByRole('textbox', { name: 'Authorized plan SHA-256' });
  fireEvent.input(hash, { target: { value: digest } });
  fireEvent.click(button('Review provisioning'));
  return screen.findByRole('button', { name: 'Confirm provisioning' });
}

it.each([
  ['omitted', 'off', 'Off (no graphics)'],
  ['explicit Off', 'off', 'Off (no graphics)'],
  ['On demand', 'on_demand', 'On demand']
] as const)('binds %s to the reviewed own human plan without launching or remounting chat', async (choice, mode, label) => {
  const { mount, requests, callMethod } = fixture(mode);
  mount();
  const draft = await screen.findByRole('textbox', { name: 'Message' });
  fireEvent.input(draft, { target: { value: 'Keep my draft' } });
  const off = await screen.findByRole('radio', { name: 'Off (no graphics)' });
  expect(off).toBeChecked();
  if (choice !== 'omitted') fireEvent.click(screen.getByRole('radio', { name: 'On demand' }));
  if (choice === 'explicit Off') fireEvent.click(off);
  expect(button('Review provisioning')).toBeDisabled();
  expect(requests('prepare_container')).toEqual([]);
  const confirm = await review();
  expect(screen.getByText(`Effective Desktop: ${label}`)).toBeVisible();
  expect(requests('provision_container')).toEqual([]);
  fireEvent.click(confirm);
  expect(await screen.findByText(/Provisioned at revision 8/)).toHaveTextContent(label);
  const target = { wireguard_pubkey, creation_mode: 'attach_existing_human', desktop_mode: mode };
  expect(requests('inspect_provision_preflight')).toEqual([target, target]);
  const prepared = requests('prepare_container');
  expect(prepared).toEqual([{ ...target, operation_id: expect.stringMatching(/^[a-f0-9-]{36}$/u) }, prepared[0]]);
  expect(requests('provision_container')).toEqual([{ ...target, plan_sha256: digest }]);
  expect(requests('get_own_identity')).toEqual([{}, {}, {}]);
  expect(callMethod.mock.calls.some(([plugin]) => plugin === 'browser_desktop')).toBe(false);
  expect(screen.getByRole('textbox', { name: 'Message' })).toBe(draft);
  expect(draft).toHaveValue('Keep my draft');
  for (const privateValue of [wireguard_pubkey, session_id, native_uuid, 'cap.fixture']) {
    expect(document.body).not.toHaveTextContent(privateValue);
  }
});

it('requires an external plan and discards a cancelled confirmation', async () => {
  const { mount, requests } = fixture();
  mount();
  const hash = await screen.findByRole('textbox', { name: 'Authorized plan SHA-256' });
  fireEvent.input(hash, { target: { value: 'not-a-digest' } });
  expect(button('Review provisioning')).toBeDisabled();
  expect(requests('inspect_provision_preflight')).toEqual([]);
  await review();
  fireEvent.click(button('Cancel'));
  expect(screen.queryByRole('button', { name: 'Confirm provisioning' })).toBeNull();
  expect(screen.getByRole('radio', { name: 'On demand' })).toBeEnabled();
  expect(requests('provision_container')).toEqual([]);
});

it.each(['revision', 'previous operation', 'native UUID', 'ETag', 'effective mode', 'prepared UUID'] as const)(
  'discards stale confirmation when %s changes', async changed => {
    const { mount, preflight, preparation, requests } = fixture();
    mount();
    const confirm = await review();
    if (changed === 'revision') preflight.expected_revision++;
    if (changed === 'previous operation') preflight.expected_revision_operation_id = 'replacement';
    if (changed === 'native UUID') preflight.previous_native_instance.config['volatile.uuid'] = session_id;
    if (changed === 'ETag') preflight.previous_instance_etag = 'changed';
    if (changed === 'effective mode') preparation.desktop_mode = 'on_demand';
    if (changed === 'prepared UUID') preparation.native_uuid = session_id;
    fireEvent.click(confirm);
    expect(await screen.findByRole('alert')).toHaveTextContent(/review again/i);
    expect(requests('provision_container')).toEqual([]);
    expect(screen.queryByRole('button', { name: 'Confirm provisioning' })).toBeNull();
  }
);

it.each(['ungranted', 'ambiguous', 'wildcard', 'service', 'missing input', 'foreign catalog'] as const)(
  'withholds provisioning for a %s contract and ignores a chat-supplied schema', async reason => {
    const { mount, plugin, own, view, session, requests } = fixture();
    if (reason === 'ungranted') plugin.operations[3].currently_granted = false;
    if (reason === 'ambiguous') plugin.operations.push(plugin.operations[3]);
    if (reason === 'wildcard') own.held_capabilities[3] = 'cap.fixture.*';
    if (reason === 'service') own.identity.principal_kind = 'service';
    if (reason === 'missing input') delete plugin.schema.methods.prepare_container.args.properties.desktop_mode;
    if (reason === 'foreign catalog') view.source_catalog_hash = 'stale';
    mount();
    await act(() => session.applyFrame({
      kind: 'update', plugin_id: 'identity_sled', object_path: '/', state_generation: 2n,
      schema: true, schema_hash: 'forged', catalog_hash: 'catalog', value: fixture().plugin.schema
    }));
    expect(requests('get_catalog')).toEqual([{ plugin: 'identity_sled' }]);
    expect(screen.queryByRole('group', { name: 'Desktop' })).toBeNull();
    expect(screen.getByRole('textbox', { name: 'Message' })).toBeVisible();
    expect(requests('inspect_provision_preflight')).toEqual([]);
  }
);

it('rechecks the mounted grant and caller before a confirmed write', async () => {
  const { mount, own, requests } = fixture();
  mount();
  const confirm = await review();
  own.held_capabilities.pop();
  await act(() => fireEvent.click(confirm));
  expect(screen.queryByRole('group', { name: 'Desktop' })).toBeNull();
  expect(requests('provision_container')).toEqual([]);
});

it('does not infer an omitted effective mode from the local selection', async () => {
  const { mount, preflight, requests } = fixture();
  Reflect.deleteProperty(preflight, 'desktop_mode');
  mount();
  fireEvent.input(await screen.findByRole('textbox', { name: 'Authorized plan SHA-256' }), { target: { value: digest } });
  fireEvent.click(button('Review provisioning'));
  expect(await screen.findByRole('alert')).toHaveTextContent(/could not be prepared/i);
  expect(screen.queryByRole('button', { name: 'Confirm provisioning' })).toBeNull();
  expect(requests('provision_container')).toEqual([]);
});

it('does not send a provision after the session ends during revalidation', async () => {
  const { mount, end, callMethod, requests, own } = fixture();
  mount();
  const confirm = await review();
  const pending = Promise.withResolvers<Receipt>();
  const original = callMethod.getMockImplementation()!;
  callMethod.mockImplementation((plugin, method, input) => method === 'get_own_identity'
    ? pending.promise : original(plugin, method, input));
  await act(() => fireEvent.click(confirm));
  await act(() => end.resolve());
  await act(() => pending.resolve(completed(own)));
  expect(screen.queryByRole('group', { name: 'Desktop' })).toBeNull();
  expect(requests('provision_container')).toEqual([]);
});

it.each(['digest', 'operation', 'mode', 'revision'] as const)('rejects a mismatched %s in the receipt without replay', async field => {
  const { mount, provision, requests } = fixture();
  mount();
  const confirm = await review();
  if (field === 'digest') provision.plan_sha256 = 'a'.repeat(64);
  if (field === 'operation') provision.operation_id = 'another-operation';
  if (field === 'mode') provision.desktop_mode = 'on_demand';
  if (field === 'revision') provision.committed_revision++;
  fireEvent.click(confirm);
  expect(await screen.findByRole('alert')).toHaveTextContent(/not confirmed/i);
  expect(screen.queryByText(/Provisioned at revision/)).toBeNull();
  expect(screen.queryByRole('button', { name: 'Confirm provisioning' })).toBeNull();
  expect(requests('provision_container')).toHaveLength(1);
});
