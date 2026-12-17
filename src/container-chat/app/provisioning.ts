import { createContext } from 'svelte';
import { derived, type Readable } from 'svelte/store';
import { z } from 'zod';
import { parseMountedCatalog } from '../../chat/mounted-catalog-contract';
import { isRunnable } from '../catalog/runnable';
import { ReceiptError } from '../door/types';

const mode = z.enum(['off', 'on_demand']);
export type DesktopMode = z.infer<typeof mode>;
const choice = z.object({
  type: z.literal('string'), default: z.literal('off'),
  enum: z.array(mode).length(2).refine(values => values[0] !== values[1])
});
export const provisioningProps = z.strictObject({ desktop_mode: choice });
export type ProvisioningProps = z.infer<typeof provisioningProps>;
export const planDigest = z.string().regex(/^[0-9a-f]{64}$/u);

const creation_mode = 'attach_existing_human';
type Selection = { wireguard_pubkey: string; creation_mode: typeof creation_mode; desktop_mode: DesktopMode };
type Request =
  | ['fuse', 'get_catalog', { plugin: 'identity_sled' }]
  | ['identity_sled', 'get_own_identity', Record<string, never>]
  | ['identity_sled', 'inspect_provision_preflight', Selection]
  | ['identity_sled', 'prepare_container', Selection & { operation_id: string }]
  | ['identity_sled', 'provision_container', Selection & { plan_sha256: string }];
type Call = (...request: Request) => Promise<unknown>;

type ProvisionResult = { revision: number; replayed: boolean } | 'unconfirmed' | 'refused';
export interface ProvisionReview {
  mode: DesktopMode;
  revision: number;
  confirm(): Promise<ProvisionResult>;
}
interface ProvisioningSurface {
  props: ProvisioningProps;
  review(digest: string, requested?: DesktopMode): Promise<ProvisionReview>;
}
export const [getProvisioning, setProvisioning] = createContext<() => ProvisioningSurface>();

const text = z.string().min(1);
const revision = z.number().int().nonnegative();
const declaration = z.object({ required_capability: text, args: z.record(z.string(), z.unknown()) });
const methods = z.object({
  get_own_identity: declaration, inspect_provision_preflight: declaration,
  prepare_container: declaration, provision_container: declaration
});
const human = z.object({ principal_kind: z.literal('human'), session_id: text, wireguard_pubkey: text });
const self = z.object({ identity: human, principal_id: text, held_capabilities: z.array(text) });
const instance = z.object({ name: text, config: z.object({ 'volatile.uuid': z.guid() }) });
const preflight = z.object({
  session_id: text, wireguard_pubkey: text, desktop_mode: mode,
  expected_revision: revision, expected_revision_operation_id: z.string(), previous_instance_etag: z.string(),
  previous_instance: instance.nullable(), previous_native_instance: instance
});
const prepared = z.object({
  session_id: text, name: text, native_uuid: z.guid(), operation_id: z.uuid(), desktop_mode: mode,
  phase: z.literal('existing-native'), replayed: z.literal(true)
});
const adoption = z.object({
  identity: human.extend({ instance }), plan_sha256: planDigest, operation_id: text,
  committed_revision: revision.positive(), replayed: z.boolean(), desktop_mode: mode
});

/** Only the mounted declaration supplies the input validators, capabilities and choices. */
async function readAccess(call: Call, catalogHash: string) {
  const { views } = parseMountedCatalog(await call('fuse', 'get_catalog', { plugin: 'identity_sled' }), 'identity_sled');
  const view = views.find(entry => entry.plugins.length);
  if (!view || view.source_catalog_hash !== catalogHash) throw new Error('Unpinned provisioning catalog.');
  const [plugin] = view.plugins;
  const sealed = methods.parse(plugin.schema.methods);
  for (const method of Object.keys(sealed)) {
    const matching = plugin.operations.filter(entry => entry.method === method);
    if (matching.length !== 1 || !isRunnable(matching[0])) throw new Error('Provisioning not granted.');
  }
  function input(method: Exclude<keyof typeof sealed, 'get_own_identity'>, extra?: 'operation_id' | 'plan_sha256') {
    const { args } = sealed[method];
    const fields = z.record(z.string(), z.unknown()).parse(args.properties);
    if (!Object.hasOwn(fields, 'wireguard_pubkey') || (extra && !Object.hasOwn(fields, extra))) {
      throw new Error('Incomplete provisioning contract.');
    }
    const creation = z.record(z.string(), z.unknown()).parse(fields.creation_mode);
    const creationSchema: Record<string, unknown> = {
      ...creation, $schema: args.$schema, $defs: args.$defs, definitions: args.definitions
    };
    z.fromJSONSchema(creationSchema).parse(creation_mode);
    return { desktop_mode: choice.parse(fields.desktop_mode), validate: z.fromJSONSchema(args) };
  }
  const inspect = input('inspect_provision_preflight');
  const prepare = input('prepare_container', 'operation_id');
  const provision = input('provision_container', 'plan_sha256');
  z.fromJSONSchema(sealed.get_own_identity.args).parse({});
  const { identity, principal_id, held_capabilities } = self.parse(await call('identity_sled', 'get_own_identity', {}));
  if (!Object.values(sealed).every(method => held_capabilities.includes(method.required_capability))) {
    throw new Error('Missing provisioning authority.');
  }
  return {
    principal_id, session_id: identity.session_id, wireguard_pubkey: identity.wireguard_pubkey,
    view: view.view_id, generation: view.source_catalog_generation, schema: plugin.schema_hash, object: plugin.object_hash,
    props: { desktop_mode: provision.desktop_mode },
    inspect: inspect.validate, prepare: prepare.validate, provision: provision.validate
  };
}

async function discover(call: Call, catalogHash: string, revoke: () => void): Promise<ProvisioningSurface> {
  const initial = await readAccess(call, catalogHash);
  async function checkAccess() {
    try {
      const current = await readAccess(call, catalogHash);
      if (current.principal_id !== initial.principal_id || current.session_id !== initial.session_id ||
          current.wireguard_pubkey !== initial.wireguard_pubkey || current.view !== initial.view ||
          current.generation !== initial.generation || current.schema !== initial.schema || current.object !== initial.object) {
        throw new Error('Provisioning context changed.');
      }
      return current;
    } catch (error) {
      revoke();
      throw error;
    }
  }

  return {
    props: initial.props,
    async review(digest, requested) {
      const desktop_mode = mode.parse(requested ?? initial.props.desktop_mode.default);
      const selection: Selection = { wireguard_pubkey: initial.wireguard_pubkey, creation_mode, desktop_mode };
      const request = { ...selection, plan_sha256: planDigest.parse(digest) };
      // This is the preparation request id, not a credential or the door's operation id.
      const prepare = { ...selection, operation_id: crypto.randomUUID() };
      async function inspect() {
        const access = await checkAccess();
        access.inspect.parse(selection);
        access.prepare.parse(prepare);
        access.provision.parse(request);
        const check = preflight.parse(await call('identity_sled', 'inspect_provision_preflight', selection));
        const native = check.previous_native_instance;
        const previous = check.previous_instance;
        const uuid = native.config['volatile.uuid'];
        if (check.session_id !== access.session_id || check.wireguard_pubkey !== access.wireguard_pubkey ||
            check.desktop_mode !== desktop_mode || (previous &&
            (previous.name !== native.name || previous.config['volatile.uuid'] !== uuid))) {
          throw new Error('Preflight did not match this workspace.');
        }
        const result = prepared.parse(await call('identity_sled', 'prepare_container', prepare));
        if (result.session_id !== access.session_id || result.name !== native.name || result.native_uuid !== uuid ||
            result.operation_id !== prepare.operation_id || result.desktop_mode !== check.desktop_mode) {
          throw new Error('Prepared workspace changed.');
        }
        return {
          name: native.name, uuid, mode: result.desktop_mode, previouslyBound: previous !== null,
          revision: check.expected_revision, operation: check.expected_revision_operation_id, etag: check.previous_instance_etag
        };
      }
      const reviewed = await inspect();
      let consumed = false;
      return {
        mode: reviewed.mode, revision: reviewed.revision,
        async confirm() {
          if (consumed) throw new Error('Review already consumed.');
          consumed = true;
          const fresh = await inspect();
          if (fresh.revision !== reviewed.revision || fresh.operation !== reviewed.operation || fresh.etag !== reviewed.etag ||
              fresh.previouslyBound !== reviewed.previouslyBound || fresh.name !== reviewed.name || fresh.uuid !== reviewed.uuid) {
            throw new Error('Workspace changed after review.');
          }
          // Only a terminal refusal proves no write. Never replay a missing or inconsistent receipt.
          try {
            const result = adoption.parse(await call('identity_sled', 'provision_container', request));
            const { identity } = result;
            if (identity.session_id !== initial.session_id || identity.wireguard_pubkey !== initial.wireguard_pubkey ||
                identity.instance.name !== fresh.name || identity.instance.config['volatile.uuid'] !== fresh.uuid ||
                result.plan_sha256 !== request.plan_sha256 || result.operation_id !== `native-attachment-${request.plan_sha256}` ||
                result.desktop_mode !== fresh.mode ||
                (!result.replayed && result.committed_revision !== fresh.revision + 1)) return 'unconfirmed';
            return { revision: result.committed_revision, replayed: result.replayed };
          } catch (error) {
            return error instanceof ReceiptError && error.receipt.outcome === 'refused' ? 'refused' : 'unconfirmed';
          }
        }
      };
    }
  };
}

/** A reseal, disconnect or shell teardown also fences requests queued in Session.call. */
export function provisioningFor(mount: Readable<string | undefined>, dispatch: (signal: AbortSignal, ...args: Request) => Promise<unknown>) {
  return derived<typeof mount, ProvisioningSurface | undefined>(mount, (hash, set) => {
    set(undefined);
    if (!hash) return;
    const controller = new AbortController();
    const revoke = () => {
      if (controller.signal.aborted) return;
      controller.abort();
      set(undefined);
    };
    void discover((...args) => dispatch(controller.signal, ...args), hash, revoke).then(surface => {
      if (!controller.signal.aborted) set(surface);
    }, revoke);
    return () => controller.abort();
  });
}
