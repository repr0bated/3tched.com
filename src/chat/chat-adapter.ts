import type { Spec } from "@json-render/core";
import type { PluginFeedStore } from "../grpc/plugin-feeds";
import type { ChatMode, NotebookDetail } from "./chat-mode";
import type { CatalogEntry } from "./ui-gallery";

export type ChatRole = "user" | "agent" | "system";

export interface ChatMessage {
  id: string;
  role: ChatRole;
  content: string;
}

export interface ModelOption {
  id: string;
  label: string;
  detail: string;
  /** Explicitly false for a model retained after provider removal. */
  available?: boolean;
  /** Authentication method expected (api_key, oauth2, none, etc.) */
  auth?: string;
  /** Service endpoint URL, when the provider is remote */
  endpoint?: string;
  /** SDK or package name that implements this provider */
  sdk?: string;
}

export interface ProviderOption {
  id: string;
  label: string;
  description?: string;
  badge?: string;
  models: ModelOption[];
  /** Authentication method expected (api_key, oauth2, none, etc.) */
  auth?: string;
  /** Service endpoint URL, when the provider is remote */
  endpoint?: string;
  /** SDK or package name that implements this provider */
  sdk?: string;
}

export interface RouteSelection {
  providerId: string;
  modelId: string;
}

export interface RenderOptions {
  /** Max milliseconds to wait for the committed turn. Transport timeout only; the turn outcome stays unknown on expiry. */
  maxTurnMs?: number;
}

export interface UiSurfacePurposes {
  purposes(): Promise<Record<string, string>>;
}

export interface ChatRequest {
  message: string;
  history: ChatMessage[];
  route: RouteSelection;
  mode?: ChatMode;
  /** Hyphenated UUID for this conversation. Later sends in the same conversation reuse it. */
  id?: string;
  /** Facts the NotebookLM prompt asks the chatbot to render. */
  notebook?: NotebookDetail | null;
  /** Promoted catalog compositions the normal modes compose from. */
  catalog?: CatalogEntry[];
  /** Per-render dataset and timeout options for interface generation. */
  renderOptions?: RenderOptions;
}

export interface ChatResponse {
  message: ChatMessage;
  /** False for a refusal or failed/uncertain turn; keep visible, exclude from model history. */
  historyEligible?: boolean;
  canvasSpec?: Spec;
  /** Separate catalog objects in source code-block order. */
  canvasSpecs?: Spec[];
  /** The canvas is a scratch catalog object for this chat, not a promoted entry. */
  scratch?: boolean;
  /** Component names defined in this reply. They are saved so the UI renderer can promote them. */
  registered?: string[];
}

/**
 * Everything backend-specific sits behind this boundary. A production adapter
 * can stream server events and return generated specs without changing the
 * catalog components or page spec.
 */
export interface ChatAdapter {
  /** Readonly current committed public SHM feeds on the same authenticated door. */
  readonly pluginFeeds?: PluginFeedStore;
  readonly kind: "local" | "remote";
  readonly providers: ProviderOption[];
  /** D-Bus-projected router selection mapped into the catalog, when unambiguous. */
  readonly committedRoute?: RouteSelection | null;
  /** Whether the committed route still matches a verified catalog binding. */
  readonly routeInitiallyApplied?: boolean;
  /** A failed initial route observation does not imply a selected replacement. */
  readonly initialRouteError?: string | null;
  /** Provider refresh warning accompanying the current stored choices. */
  readonly catalogError?: string | null;
  /** Show stored choices first; refresh once when the browser runtime mounts. */
  readonly catalogRefreshOnMount?: boolean;
  /** Refresh providers and read committed catalog choices; absent offline. */
  refreshProviders?(): Promise<ProviderOption[]>;
  /** Identity-scoped policy returned alongside the provider list. */
  readonly pickerModes?: { id: ChatMode; label: string }[];
  readonly canSelectModel?: boolean;
  readModeModel?(mode: ChatMode): Promise<RouteSelection | null>;
  modelsForProvider?(providerId: string): Promise<ModelOption[]>;
  /** Sealed UI surface purposes; absent means unknown: no takeover, everything else keeps working. */
  uiSurfaces?: UiSurfacePurposes;
  /** Generated application action; the door revalidates the target seal and grant. */
  invokeApplicationAction?(plugin: string, method: string, capability: string, args: Record<string, unknown>, schemaHash: string): Promise<unknown>;
  selectRoute(selection: RouteSelection): Promise<RouteSelection>;
  submit(request: ChatRequest): Promise<ChatResponse>;
}
