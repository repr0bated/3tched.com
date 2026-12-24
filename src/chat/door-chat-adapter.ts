import { readUiAuthoringGuide, SelectionGuide } from "./plugin-guide";
import { readMountedCatalog } from "./mounted-catalog";
import { readCanvasResponse, validateCanvasSpec } from "../json-render/references/canvas-contract";
/**
 * ChatAdapter backed by the container door.
 *
 * The provider menu and ordinary selection use the sealed threetched picker.
 * Chat turns are one POST /api/chat UI message stream. This adapter does not
 * call chat_router or chat_response.
 */
import { startKnowledgeFeed, type KnowledgeFeed, type KnowledgePush } from "./knowledge-feed";
import { doorbellPassword, type DoorbellStatus } from "./doorbell";
import {
  getChatContext,
  getNotebook,
  listNotebooks,
  listProjects,
  selectChatMode,
  selectNotebook,
  type NotebookDetail,
  type NotebookSummary,
  type ProjectSummary,
  type ResolvedChatContext,
  type SelectModeRequest,
} from "./chat-mode";
import type { DoorIdentity } from "../grpc/door";
import type {
  ChatAdapter,
  ChatRequest,
  ChatResponse,
  ProviderOption,
  RouteSelection,
  UiSurfacePurposes,
} from "./chat-adapter";
import { DoorClient, DoorError, type DoorConfig } from "../grpc/door";
import { PluginFeedStore } from "../grpc/plugin-feeds";
import type { UIMessage } from "ai";
import { listCatalog, listProviderModels, refreshCatalog, type CatalogModel, type CatalogProvider, type RefreshedCatalog } from "./model-catalog";
import { uiGallery, type UiGallery } from "./ui-gallery";
import {
  authorizeTask,
  currentControlPlaneModel,
  setControlPlaneModel,
  type ControlPlaneModelAccess,
} from "./control-plane-model";
import { commitPickerSelection, loadPickerOptions, loadPickerSelection } from "./native-routing";
import { loadCommittedCatalogRoute } from "./router-committed-route";
import type { CommittedCatalogRoute } from "./router-committed-route";
import { collectDoorChatReply, doorChatApi, doorChatTransport } from "./door-chat-http";
import type { AuthorizeTask, Elevate } from "./elevation";
import { binaryMethods, type BinaryMethod } from "./threetchedfs-surface";
import { routingReader, type RoutingReader } from "../container-chat/shell/routing";

const ROUTING_READS: Record<string, string> = {
  routing_decision: "cap.governance.routing-decision.read@v1",
  schema_tag_registry: "cap.governance.schema-tag-registry.read@v1",
};

function catalogOptions(providers: CatalogProvider[], models: CatalogModel[]): ProviderOption[] {
  return providers.map((provider) => {
    const own = models.filter((model) => model.provider_id === provider.provider_id && model.model_id);
    const available = own.filter((model) => model.available);
    const ordered = available.length > 0 ? [...available, ...own.filter((model) => !model.available)] : own;
    return {
      id: provider.provider_id,
      label: provider.name?.trim() || provider.provider_id,
      description: provider.description,
      badge: provider.badge,
      auth: provider.auth ?? undefined,
      endpoint: provider.endpoint ?? undefined,
      sdk: provider.sdk ?? undefined,
      models: ordered.map((model) => ({
        id: model.model_id,
        ...(!model.available ? { available: false } : {}),
        label: model.name?.trim() || model.model_id,
        detail: [
          model.context_length ? `${model.context_length} ctx` : "",
          model.available ? "" : "unavailable",
        ].filter(Boolean).join(" · "),
        auth: model.auth ?? undefined,
        endpoint: model.endpoint ?? undefined,
        sdk: model.sdk ?? undefined,
      })),
    };
  });
}

let responseSequence = 0;

export interface DoorChatAdapter extends ChatAdapter {
  readonly kind: "remote";
  readonly door: string;
  readonly committedRoute: RouteSelection | null;
  readonly routeInitiallyApplied: boolean;
  /** The verified caller's mounted threetched filesystem. */
  readonly binarySurface: {
    describe(): Promise<BinaryMethod[]>;
    invoke(method: BinaryMethod, args: Record<string, unknown>, confirmSideEffects: boolean): Promise<unknown>;
  };
  /** Recorded routing decisions, schema tags and tag policies within the caller's scope. */
  readonly routing: RoutingReader;
  /** Swap the carried credential (OIA1 renewal) without reconnecting. */
  setIdentity(identity: DoorIdentity): void;
  /** Identity headers for POST /api/chat. */
  chatAuthHeaders(): Promise<Record<string, string>>;
  /**
   * Follow this session's knowledge pushes: an initial read through the
   * door, then a re-read on every doorbell wake. Returns a stop function.
   */
  followKnowledge(
    onKnowledge: (pushes: KnowledgePush[], revision: number) => void,
    onStatus?: (status: DoorbellStatus) => void,
  ): () => void;
  /** The session's selected chat mode, as the door resolves it. */
  getChatContext(): Promise<ResolvedChatContext>;
  /** Select a mode for this session; the door validates and persists it. */
  selectChatMode(request: SelectModeRequest): Promise<ResolvedChatContext>;
  /** Projects this principal may select. */
  listProjects(): Promise<ProjectSummary[]>;
  /** Notebooks this principal may bind to NotebookLM mode. */
  listNotebooks(): Promise<NotebookSummary[]>;
  /** Persist the notebook, then the caller selects notebook_lm mode. */
  selectNotebook(notebookId: string): Promise<void>;
  /** Sources and title for the notebook shown under the chat. */
  getNotebook(notebookId: string): Promise<NotebookDetail>;
  /** Saved canvas candidates and the promoted catalog (json_render). */
  readonly gallery: UiGallery;
  /** Sealed UI surfaces and their purposes. Absent or failing means unknown: no takeover, everything else keeps working. */
  readonly uiSurfaces: UiSurfacePurposes;
  /** Exact Control Plane selection from the same shared model catalog. */
  readonly controlPlane: {
    access(): Promise<ControlPlaneModelAccess>;
    current(): Promise<RouteSelection>;
    set(selection: RouteSelection, elevate: Elevate): Promise<void>;
  };
  /** One-time sudo ticket for an exact protected call. */
  readonly authorizeTask: AuthorizeTask;
}

/**
 * Read admitted catalog choices. Browser connections may defer the provider
 * refresh until their runtime mounts, so stored choices can render first.
 */
/** A fenced spec stays a spec. Plain text still mounts, as one text element. */
export function replyPresentation(content: string) {
  const rendered = readCanvasResponse(content ?? "");
  if (rendered.canvasSpec) return rendered;
  const text = (rendered.content || content || "").trim().slice(0, 4000) || "The chatbot returned an empty reply.";
  try {
    const canvasSpec = validateCanvasSpec({
      root: "reply",
      elements: { reply: { type: "text", props: { text, className: null } } },
    });
    return { ...rendered, content: rendered.content || text, canvasSpec };
  } catch {
    return rendered;
  }
}

export async function connectDoorChatAdapter(
  config: DoorConfig,
  options: { refreshOnLoad?: boolean | "background" } = {},
): Promise<DoorChatAdapter> {
  const client = new DoorClient(config);
  const uiAuthoringGuide = new SelectionGuide(() => readUiAuthoringGuide(client));
  const pluginFeeds = new PluginFeedStore(client);
  let identity: DoorIdentity = config.identity;
  // CLI discovery opts out; the browser refreshes through its reactive runtime.
  let refreshOnMount = options.refreshOnLoad === "background";
  let catalog: RefreshedCatalog = options.refreshOnLoad === false || refreshOnMount
    ? { ...await listCatalog(client), refreshError: null }
    : await refreshCatalog(client);
  const activeChatWaits = new Set<AbortController>();
  const knowledgeStops = new Set<() => void>();
  const cancelChatWaits = () => {
    for (const controller of activeChatWaits) controller.abort();
  };
  const doorbellCredential = async () => {
    if (config.boundOracle) {
      const fresh = await config.boundOracle.nextIdentity();
      if (fresh.kind !== "oia1") throw new DoorError("UNAUTHENTICATED", "Bound identity requires a fresh Oracle assertion.");
      return doorbellPassword(fresh);
    }
    return doorbellPassword(identity);
  };
  const cancelSession = () => {
    cancelChatWaits();
    for (const stop of knowledgeStops) stop();
  };
  config.signal?.addEventListener("abort", cancelSession, { once: true });
  let providers = catalogOptions(catalog.providers, catalog.models);
  // Without stored providers there is no menu to show. Make the same single
  // startup attempt as before, and do not repeat it when the runtime mounts.
  if (refreshOnMount && providers.length === 0) {
    refreshOnMount = false;
    catalog = await refreshCatalog(client);
    providers = catalogOptions(catalog.providers, catalog.models);
  }
  let refreshing: Promise<ProviderOption[]> | undefined;
  let selectionGeneration = 0;
  let contextGeneration = 0;
  let identityGeneration = 0;
  const invalidateAppliedRoute = () => ++selectionGeneration;
  const invalidateConversation = () => {
    cancelChatWaits();
    contextGeneration += 1;
  };

  if (providers.length === 0) {
    throw new DoorError("NOT_FOUND", "No provider is configured.");
  }

  let committed: CommittedCatalogRoute | null = null;
  let initialRouteError: string | null = null;
  try {
    committed = await loadCommittedCatalogRoute(client, catalog.providers);
  } catch (error) {
    // A failed picker read must not hide options already returned. Keep the
    // route unconfirmed and do not replay the failed operation.
    const detail = error instanceof DoorError ? error.statusDetail ?? error.message : "";
    if (!(error instanceof DoorError) ||
        ["UNAUTHENTICATED", "UNAVAILABLE", "CANCELLED"].includes(error.code) ||
        !/^method_outcome_unknown; operation_id=[0-9a-f-]+(?:;|$)/i.test(detail)) throw error;
    initialRouteError = `The current model could not be confirmed. Choose and apply a model. ${detail}`;
  }

  const binaryPins = new WeakMap<BinaryMethod, string>();
  return {
    kind: "remote",
    door: client.url,
    pluginFeeds,
    committedRoute: committed?.selection ?? null,
    routeInitiallyApplied: Boolean(committed?.bindingConfirmed),
    chatAuthHeaders: () => client.authHeaders(),
    initialRouteError,
    get catalogError() { return catalog.refreshError; },
    get catalogRefreshOnMount() { return refreshOnMount; },
    binarySurface: {
      async describe() {
        const catalog = await readMountedCatalog(client, "threetched");
        const plugin = catalog.views.flatMap(view => view.plugins).find(entry => entry.plugin_id === "threetched");
        if (!plugin || !plugin.schema.methods || typeof plugin.schema.methods !== "object" || Array.isArray(plugin.schema.methods))
          throw new Error("The caller's mounted threetched schema is unavailable.");
        const methods = binaryMethods({ methods: plugin.operations.map(operation => ({
          plugin_id: plugin.plugin_id, method: operation.method, path: operation.call_path,
          declaration: (plugin.schema.methods as Record<string, unknown>)[operation.method],
        })) });
        for (const method of methods) binaryPins.set(method, plugin.schema_hash);
        return methods;
      },
      async invoke(method, args, confirmSideEffects) {
        const schemaHash = binaryPins.get(method);
        if (!schemaHash) throw new Error("Discover the current mounted method before invoking it.");
        if (method.declaration.side_effect !== "read" && !confirmSideEffects)
          throw new Error("Confirm this binary command before calling it.");
        return (await client.call("threetched", method.method, args, method.declaration.required_capability,
          { expectedSchemaHash: schemaHash })).result;
      },
    },
    routing: routingReader(async (plugin, method, args) =>
      (await client.call(plugin, method, args, ROUTING_READS[plugin])).result),
    get providers() { return providers; },
    get pickerModes() { return catalog.modes; },
    get canSelectModel() { return catalog.canSelect; },
    async readModeModel(mode) {
      const generation = identityGeneration;
      const context = contextGeneration;
      const choice = await loadPickerSelection(client, mode);
      if (generation !== identityGeneration || context !== contextGeneration) {
        throw new DoorError("CANCELLED", "Model selection context changed during readback.");
      }
      return choice.provider ? { providerId: choice.provider, modelId: choice.model } : null;
    },
    async modelsForProvider(id) {
      const provider = catalog.providers.find(entry => entry.provider_id === id);
      if (!provider) throw new Error("Provider is not in the ZeroClaw catalog.");
      const generation = identityGeneration;
      const context = contextGeneration;
      const models = await listProviderModels(client, id);
      if (generation !== identityGeneration || context !== contextGeneration) {
        throw new DoorError("CANCELLED", "Model selection context changed during discovery.");
      }
      return catalogOptions([provider], models)[0].models;
    },
    refreshProviders: () => {
      // Consume the startup request even on failure/unknown outcome. A remount
      // must not replay a refresh; explicit refreshes still share one promise.
      refreshOnMount = false;
      uiAuthoringGuide.reset();
      if (!refreshing) {
        const generation = identityGeneration;
        const assertCurrent = () => {
          if (generation !== identityGeneration) {
            throw new DoorError("CANCELLED", "Identity changed during model refresh. Refresh models again.");
          }
        };
        refreshing = refreshCatalog(client, assertCurrent).then((next) => {
          assertCurrent();
          uiAuthoringGuide.reset();
          catalog = next;
          providers = catalogOptions(next.providers, next.models);
          return providers;
        }).finally(() => { refreshing = undefined; });
      }
      return refreshing;
    },
    setIdentity: (next: DoorIdentity) => {
      if (client.isBoundOracle) throw new DoorError("UNAUTHENTICATED", "Reconnect to change a bound identity.");
      identityGeneration += 1;
      uiAuthoringGuide.reset();
      client.setIdentity(next);
      invalidateAppliedRoute();
      invalidateConversation();
      for (const stop of knowledgeStops) stop();
      knowledgeStops.clear();
      identity = next;
      pluginFeeds.restart();
    },

    async invokeApplicationAction(plugin, method, capability, args, schemaHash) {
      return (await client.call(plugin, method, args, capability, { expectedSchemaHash: schemaHash })).result;
    },
    getChatContext: () => getChatContext(client),
    selectChatMode: (request) => {
      invalidateConversation();
      return selectChatMode(client, request);
    },
    listProjects: () => listProjects(client),
    listNotebooks: () => listNotebooks(client),
    selectNotebook: (notebookId) => selectNotebook(client, notebookId),
    getNotebook: (notebookId) => getNotebook(client, notebookId),
    gallery: uiGallery(client),
    uiSurfaces: {
      async purposes() {
        return {};
      },
    },
    controlPlane: {
      access: async () => "admin",
      current: () => currentControlPlaneModel(client, catalog.models),
      set: (selection, elevate) => setControlPlaneModel(client, selection, catalog.models, elevate),
    },
    authorizeTask: (plugin, method, args, password) => authorizeTask(client, plugin, method, args, password),
    followKnowledge(onKnowledge, onStatus) {
      if (config.signal?.aborted) {
        onStatus?.({ state: "closed", reason: "Connection cancelled", retryInMs: null });
        return () => {};
      }
      let feed: KnowledgeFeed | null = null;
      let stopped = false;
      const feedController = new AbortController();
      const stop = () => {
        if (stopped) return;
        stopped = true;
        feedController.abort();
        feed?.stop();
        knowledgeStops.delete(stop);
      };
      knowledgeStops.add(stop);
      void startKnowledgeFeed({
        client,
        signal: feedController.signal,
        credential: doorbellCredential,
        onKnowledge,
        onStatus,
        ...(!config.boundOracle ? { identity: () => identity } : {}),
      })
        .then((started) => {
          if (stopped) started.stop();
          else feed = started;
        })
        .catch((error) => {
          if (stopped) return;
          console.warn("[knowledge] feed unavailable", error);
          stop();
        });
      return stop;
    },

    async selectRoute(selection: RouteSelection): Promise<RouteSelection> {
      const generation = invalidateAppliedRoute();
      const contextAtStart = contextGeneration;
      const chatContext = await getChatContext(client);
      if (generation !== selectionGeneration || contextAtStart !== contextGeneration) {
        throw new Error("Model selection context changed before Apply.");
      }
      if (chatContext.mode !== "personal") {
        throw new Error("Model changes are limited to Personal.");
      }
      const options = await loadPickerOptions(client);
      if (generation !== selectionGeneration || contextAtStart !== contextGeneration) {
        throw new Error("Model selection context changed before Apply.");
      }
      const choice = { mode: chatContext.mode, provider: selection.providerId, model: selection.modelId };
      const committed = await commitPickerSelection(client, choice, options);
      if (generation !== selectionGeneration || contextAtStart !== contextGeneration) {
        throw new Error("Model selection context changed before confirmation.");
      }
      return { providerId: committed.provider, modelId: committed.model };
    },

    async submit(request: ChatRequest): Promise<ChatResponse> {
      const generation = selectionGeneration;
      const context = contextGeneration;
      const waitController = new AbortController();
      activeChatWaits.add(waitController);
      if (config.signal?.aborted) waitController.abort();

      try {
        if (!request.mode) throw new Error("Choose a chat mode before sending.");
        const mode = request.mode;
        if (!request.id) throw new Error("Chat id must be a hyphenated UUID.");
        const messages: UIMessage[] = [{
          id: crypto.randomUUID(),
          role: "user",
          parts: [{ type: "text", text: request.message }],
        }];
        const transport = doorChatTransport(() => ({
          api: doorChatApi(client.url),
          mode,
          headers: () => client.authHeaders(),
        }));
        const stream = await transport.sendMessages({
          trigger: "submit-message",
          chatId: request.id,
          messages,
          abortSignal: waitController.signal,
        });
        const collected = await collectDoorChatReply(stream);
        if (generation !== selectionGeneration || context !== contextGeneration) {
          throw new Error("Chat context changed while the reply was generated; outcome may have completed. Do not retry automatically.");
        }
        responseSequence += 1;
        const text = collected.text.trim();
        let canvasSpec;
        if (collected.spec) {
          try { canvasSpec = validateCanvasSpec(collected.spec); } catch { canvasSpec = undefined; }
        }
        if (canvasSpec) {
          return {
            message: { id: `door-${responseSequence}`, role: "agent", content: text || "Rendered interface." },
            canvasSpec,
            historyEligible: true,
          };
        }
        const presented = replyPresentation(text);
        return {
          message: { id: `door-${responseSequence}`, role: "agent", content: presented.content || text || "The chatbot returned an empty reply." },
          historyEligible: true,
          ...(presented.canvasSpec ? { canvasSpec: presented.canvasSpec } : {}),
          ...(presented.canvasSpecs ? { canvasSpecs: presented.canvasSpecs } : {}),
        };
      } catch (error) {
        responseSequence += 1;
        const errorMsg = error instanceof Error ? error.message : "Chat service unavailable";
        const outcomeUnknown = errorMsg.startsWith("method_outcome_unknown;") ||
          /outcome (?:is unknown|may have completed)/i.test(errorMsg);
        const content = `⚠️ Chat ${outcomeUnknown ? "outcome unknown" : "unavailable"}: ${errorMsg}`;
        return {
          message: { id: `door-error-${responseSequence}`, role: "agent", content },
          historyEligible: false,
        };
      } finally {
        activeChatWaits.delete(waitController);
      }
    },
  };
}
