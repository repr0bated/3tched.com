import { GrpcWebFetchTransport } from '@protobuf-ts/grpcweb-transport';
import { RpcError } from '@protobuf-ts/runtime-rpc';
import type { JsonValue } from '@protobuf-ts/runtime';
import { Value } from '../../grpc/gen/google/protobuf/struct';
import { ChangeType, StateFrameKind, type StateChange } from '../../grpc/gen/operation';
import { PluginServiceClient, StateSyncClient } from '../../grpc/gen/operation.client';
import type { Frame } from '../state/reducer';
import { ReceiptError, type Door, type Receipt } from './types';

/**
 * The browser's only path to the backend: the door's gRPC-Web services (design §2).
 * Every action is one PluginService.CallMethod as the container identity; state comes from StateSync.Subscribe.
 * The UI carries no identity and names no capability: the door admits each call against the
 * method's sealed `required_capability` itself.
 */

export const PLUGIN_OBJECT_ROOT = '/org/opdbus/v1/plugins';
export const PLUGIN_INTERFACE = 'org.opdbus.v1.PluginV1';

/** D-Bus object path for a sealed plugin id (op_plugins::canonical::plugin_path). */
export function pluginObjectPath(pluginId: string): string {
  if (!/^[A-Za-z0-9_.-]+$/.test(pluginId)) throw new Error('invalid plugin id');
  let seg = pluginId.toLowerCase().replace(/-/g, '_');
  if (/^[0-9]/.test(seg)) seg = `plugin_${seg}`;
  return `${PLUGIN_OBJECT_ROOT}/${seg}`;
}

export interface DoorOptions {
  baseUrl: string;
  timeoutMs?: number;
}

// protobuf-ts otherwise folds both fetch failures and malformed protocol data
// into INTERNAL. Classify only network failures, before the decoder sees them.
const subscriptionFetch: typeof fetch = async (input, init) => {
  const interrupted = (error: unknown): never => {
    if (!init?.signal?.aborted && (error instanceof TypeError ||
        (error instanceof DOMException && error.name === 'NetworkError'))) {
      throw new RpcError('Subscription connection interrupted', 'UNAVAILABLE');
    }
    throw error;
  };
  const response = await globalThis.fetch(input, init).catch(interrupted);
  if (!response.ok || !response.body) return response;
  const reader = response.body.getReader();
  return new Response(new ReadableStream<Uint8Array>({
    async pull(controller) {
      const chunk = await reader.read().catch(interrupted);
      if (chunk.done) controller.close();
      else controller.enqueue(chunk.value);
    },
    cancel: reason => reader.cancel(reason)
  }), response);
};

export function createDoor(opts: DoorOptions) {
  const transport = new GrpcWebFetchTransport({ baseUrl: opts.baseUrl, format: 'binary', fetchInit: { credentials: 'omit' } });
  const plugins = new PluginServiceClient(transport);
  const state = new StateSyncClient(transport);

  const door: Door = {
    async callMethod(plugin, method, args) {
      const { response, headers, trailers } = await plugins.callMethod(
        {
          pluginId: plugin,
          objectPath: pluginObjectPath(plugin),
          interfaceName: PLUGIN_INTERFACE,
          methodName: method,
          arguments: [Value.fromJson((args ?? {}) as JsonValue)],
          actorId: '',
          capabilityId: ''
        },
        { timeout: opts.timeoutMs ?? 60_000 }
      );
      const key = 'x-opdbus-operation-id';
      const id = headers[key] ?? trailers[key];
      if (id !== undefined && (typeof id !== 'string' || !id.trim() ||
          (trailers[key] !== undefined && trailers[key] !== id))) {
        throw new Error('Ambiguous operation receipt metadata. Do not retry automatically.');
      }
      const receipt: Receipt = {
        ...(id === undefined ? {} : { operation_id: id }),
        success: response.success && !response.error,
        event_id: response.eventId,
        event_hash: response.eventHash,
        outcome: response.error ? 'refused' : response.success ? 'completed' : 'outcome_unknown',
        result: response.result ? Value.toJson(response.result) : undefined,
        ...(response.error ? { error: response.error } : {})
      };
      if (!receipt.success) {
        const detail = receipt.result;
        throw new ReceiptError(receipt, response.error?.message ||
          (detail && typeof detail === 'object' && 'error' in detail && typeof detail.error === 'string'
            ? detail.error : 'Check the receipt before acting again.'));
      }
      return receipt;
    }
  };

  /** Subscribe first, then hydration and live frames, mapped for the reducer. Never polls. */
  async function* subscribe(pluginIds: string[] = [], signal?: AbortSignal, tags: string[] = []): AsyncGenerator<Frame> {
    const controller = new AbortController();
    const options = {
      abort: signal ? AbortSignal.any([signal, controller.signal]) : controller.signal,
      fetch: subscriptionFetch
    };
    try {
      const call = state.subscribe(
        { pluginIds, pathPatterns: [], tags, includeInitialState: true, includeSchema: true },
        options
      );
      for await (const c of call.responses) yield toFrame(c);
    } finally {
      // Also release the old mounted cursor when the catalog changes mid-feed.
      controller.abort();
    }
  }

  return { door, subscribe };
}

/** Map one StateChange into the reducer's frame. */
export function toFrame(c: StateChange): Frame {
  const kind = c.frameKind === StateFrameKind.HEARTBEAT ? 'heartbeat' : c.frameKind === StateFrameKind.INITIAL_STATE ? 'initial' : 'update';
  const schema = c.changeType === ChangeType.SCHEMA_MIGRATION;
  const value = c.newValue ? Value.toJson(c.newValue) : undefined;
  const tombstone = !schema && (c.changeType === ChangeType.OBJECT_REMOVED || c.changeType === ChangeType.PROPERTY_DELETE || value === undefined);
  return {
    plugin_id: c.pluginId,
    object_path: c.objectPath,
    kind,
    schema,
    tombstone: kind === 'heartbeat' ? false : tombstone,
    value,
    schema_hash: c.schemaHash,
    catalog_hash: c.catalogHash,
    state_generation: BigInt(c.stateGeneration || '0')
  };
}
