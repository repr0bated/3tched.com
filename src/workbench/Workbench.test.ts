import Harness from "../test/fixtures/Harness.svelte";
import { act, cleanup, fireEvent, render, screen, waitFor, within } from "../test/native";
import { afterEach, describe, expect, it, vi } from "vitest";
import { createLocalChatAdapter } from "../chat/local-chat-adapter";
import type { ChatAdapter } from "../chat/chat-adapter";
import type { DoorChatAdapter } from "../chat/door-chat-adapter";
import type { BinaryMethod } from "../chat/threetchedfs-surface";
import type { ResolvedChatContext } from "../chat/chat-mode";
import EventEvidenceCitation from "../svelte/EventEvidenceCitation.svelte";
import CompliancePanel from "../svelte/CompliancePanel.svelte";

function mount(adapter: ChatAdapter = createLocalChatAdapter()) {
  return render(Harness, { adapter: adapter, view: "spec" });
}
function navigate(label: string) {
  fireEvent.click(within(screen.getByRole("navigation", { name: "Identity workspace" })).getByRole("button", { name: label }));
}
// Identity fields from the mounted native metadata.json declarations, 2026-10-22.
const listModels: BinaryMethod = {
  plugin_id: "threetched", method: "models.list",
  path: "plugins/threetched/operations/models.list/call",
  declaration: { name: "models.list", args: { type: "object" }, returns: { type: "object" },
    side_effect: "mutation", idempotent: false,
    required_capability: "cap.software.threetched.call.ccc2ba7f9b4187900c4a578019288c511d8f031d3409f666757655be1ee3631b4@v1",
    subid: "mut.software.threetched.call.ccc2ba7f9b4187900c4a578019288c511d8f031d3409f666757655be1ee3631b4@v1" },
};
const addSkill: BinaryMethod = {
  plugin_id: "threetched", method: "skills.add",
  path: "plugins/threetched/operations/skills.add/call",
  declaration: { name: "skills.add", args: { type: "object" }, returns: { type: "object" },
    side_effect: "mutation", idempotent: false,
    required_capability: "cap.software.threetched.call.cd8639904c40b1b5bef1a1b12b7e881bce89342d394af5f6be5852d2385349c3b@v1",
    subid: "mut.software.threetched.call.cd8639904c40b1b5bef1a1b12b7e881bce89342d394af5f6be5852d2385349c3b@v1" },
};

afterEach(cleanup);

describe("identity workbench", () => {
  it("lists native methods, calls models.list with no legacy subcommand, and shows denials without retrying", async () => {
    const invoke = vi.fn(async (method: BinaryMethod) => {
      if (method.method === "models.list") return { stdout: "native-model", stderr: "", exit: 0 };
      throw new Error("Skill grant required");
    });
    const adapter = { ...createLocalChatAdapter(), kind: "remote", binarySurface: {
      describe: vi.fn().mockResolvedValue([listModels, addSkill]), invoke,
    } } as unknown as DoorChatAdapter;
    mount(adapter);
    navigate("threetched");
    const panel = screen.getByRole("region", { name: "threetched binary surface" });
    await within(panel).findByRole("button", { name: "Call models.list" });
    expect(invoke).not.toHaveBeenCalled();
    fireEvent.click(within(panel).getByRole("checkbox", { name: /Confirm mutation for models.list/ }));
    fireEvent.click(within(panel).getByRole("button", { name: "Call models.list" }));
    await waitFor(() => expect(invoke).toHaveBeenCalledTimes(1));
    expect(invoke).toHaveBeenNthCalledWith(1, listModels, {}, true);
    expect(within(panel).getByText("native-model")).toBeVisible();
    fireEvent.click(within(panel).getByRole("button", { name: "skills.add", exact: true }));
    const args = { arguments: ["sample-skill"], "--no-scaffold": true };
    fireEvent.change(within(panel).getByLabelText("Arguments as JSON"), { target: { value: JSON.stringify(args) } });
    fireEvent.click(within(panel).getByRole("checkbox", { name: /Confirm mutation for skills.add/ }));
    fireEvent.click(within(panel).getByRole("button", { name: "Call skills.add" }));
    await waitFor(() => expect(within(panel).getByRole("alert")).toHaveTextContent("Skill grant required"));
    expect(invoke).toHaveBeenNthCalledWith(2, addSkill, args, true);
    expect(invoke).toHaveBeenCalledTimes(2);
  });

  it("requires an explicit confirmation for a binary mutation", async () => {
    const invoke = vi.fn().mockResolvedValue({});
    const adapter = { ...createLocalChatAdapter(), kind: "remote", binarySurface: {
      describe: vi.fn().mockResolvedValue([addSkill]), invoke,
    } } as unknown as DoorChatAdapter;
    mount(adapter);
    navigate("threetched");
    const panel = screen.getByRole("region", { name: "threetched binary surface" });
    await within(panel).findByRole("button", { name: "Call skills.add" });
    fireEvent.change(within(panel).getByLabelText("Arguments as JSON"), { target: { value: '{"arguments":["sample-skill"]}' } });
    fireEvent.click(within(panel).getByRole("button", { name: "Call skills.add" }));
    expect(within(panel).getByRole("alert")).toHaveTextContent("Confirm this binary command");
    expect(invoke).not.toHaveBeenCalled();
    fireEvent.click(within(panel).getByRole("checkbox", { name: /Confirm mutation for skills.add/ }));
    fireEvent.click(within(panel).getByRole("button", { name: "Call skills.add" }));
    await waitFor(() => expect(invoke).toHaveBeenCalledTimes(1));
  });

  it("provides horizontal destinations and keeps chat draft and selected model while switching views", async () => {
    mount();
    const nav = screen.getByRole("navigation", { name: "Identity workspace" });
    expect(within(nav).getAllByRole("button").map(button => button.textContent)).toEqual(["Canvas", "Accountability", "Compliance", "Schema routing", "threetched"]);
    const message = await screen.findByLabelText("Message");
    fireEvent.input(message, { target: { value: "Keep my conversation" } });
    // The React chat boundary flushes asynchronously; wait until it reflects the draft.
    await waitFor(() => expect(message).toHaveValue("Keep my conversation"));
    const model = screen.getByRole("combobox", { name: "Model" });
    const selected = (model as HTMLSelectElement).value;
    navigate("Compliance");
    expect(screen.getByText("Live lookup not connected")).toBeVisible();
    expect(screen.queryByRole("heading", { name: "Interface canvas" })).not.toBeInTheDocument();
    navigate("Schema routing");
    expect(screen.getByRole("region", { name: "Schema routing" })).toHaveTextContent("Not connected yet.");
    navigate("threetched");
    expect(screen.getByRole("region", { name: "threetched binary surface" })).toHaveTextContent("Connect to the door to call threetched methods.");
    navigate("Canvas");
    expect(screen.getByRole("heading", { name: "Interface canvas" })).toBeVisible();
    await waitFor(() => expect(screen.getByLabelText("Message")).toHaveValue("Keep my conversation"));
    expect(model).toHaveValue(selected);
  });

  it("places active local controls between the conversation and canvas", async () => {
    const { container } = mount();
    const controls = screen.getByRole("complementary", { name: "Chat and rendering controls" });
    expect(controls).toBeVisible();
    fireEvent.change(screen.getByRole("combobox", { name: "Layout" }), { target: { value: "canvas" } });
    expect(screen.getByRole("combobox", { name: "Layout" })).toHaveValue("canvas");
    fireEvent.click(screen.getByRole("button", { name: "Inspect spec" }));
    expect(container.querySelector(".workbench-spec-inspector")).toBeVisible();
    fireEvent.click(screen.getByRole("button", { name: "Render again" }));
    expect(screen.getByText("Current spec rendered again.")).toBeInTheDocument();
    await screen.findByLabelText("Message");
    fireEvent.click(screen.getByRole("button", { name: "Back to chat" }));
    await waitFor(() => expect(screen.getByLabelText("Message")).toHaveFocus());
  });

  it("keeps evidence drafts in an independent context below the control-plane chatbot", async () => {
    const context: ResolvedChatContext = {
      mode: "control_plane", session_id: "trial-session", project_id: null,
      memory_namespace: "session/trial-session/control_plane", read_only: false,
      effective_capabilities: [], allowed_agents: [], selected_agent: null,
    };
    const submit = vi.fn().mockResolvedValue({ message: { id: "reply", role: "agent", content: "Control-plane reply" } });
    const selectChatMode = vi.fn(async ({ mode }: { mode: ResolvedChatContext["mode"] }) => ({ ...context, mode }));
    const adapter = {
      ...createLocalChatAdapter(), kind: "remote", submit,
      pickerModes: [{ id: "control_plane", label: "Developer" }],
      getChatContext: vi.fn().mockResolvedValue(context), selectChatMode,
      listProjects: vi.fn().mockResolvedValue([]),
    } as unknown as DoorChatAdapter;
    mount(adapter);
    await screen.findByRole("combobox", { name: "Mode" });
    expect(screen.getByRole("combobox", { name: "Mode" })).toHaveValue("control_plane");
    navigate("Accountability");
    const evidence = screen.getByRole("region", { name: "Recent-event evidence search" });
    expect(screen.getByRole("region", { name: "Conversation" })).not.toContainElement(evidence);
    fireEvent.change(screen.getByLabelText("Ask about recent events"), { target: { value: "Which tool changed this policy?" } });
    fireEvent.click(screen.getByRole("button", { name: "Prepare query" }));
    expect(within(evidence).getByText("Query draft")).toBeVisible();
    expect(submit).not.toHaveBeenCalled();
    expect(selectChatMode).not.toHaveBeenCalled();
    fireEvent.change(screen.getByLabelText("Message"), { target: { value: "Explain your decision" } });
    await act(async () => { fireEvent.click(screen.getByRole("button", { name: "Send" })); });
    expect(submit.mock.calls[0][0].history.map((message: { content: string }) => message.content)).toEqual(["Explain your decision"]);
    expect(within(evidence).queryByText("Control-plane reply")).not.toBeInTheDocument();
    navigate("Canvas");
    navigate("Accountability");
    expect(within(evidence).getByText("Which tool changed this policy?")).toBeVisible();
  });

  it("shows recorded routing decisions, tags and policies, and keeps a refused read to its own list", async () => {
    const routing = {
      routingDecisions: vi.fn().mockResolvedValue({ items: [{
        decision_id: "decision-1", verified_identity: { principal_id: "principal-a" },
        operation_ref: { plugin_id: "openflow", method_key: "add_flow", schema_version: "2.0.0", schema_hash: "schema-abc",
          subid: "mut.network.openflow.flow.add@v2", schema_field_tags: [] },
        classification_origin_verified: false, canonical_mappings: [],
        gate_result: { outcome: "hold", diagnostic: { code: "marker", detail: "Policy marker could not be read" } },
        shadow_mode: true,
      }] }),
      schemaTags: vi.fn().mockResolvedValue({ items: [] }),
      tagPolicies: vi.fn().mockRejectedValue(new Error("Policy grant required")),
    };
    mount({ ...createLocalChatAdapter(), kind: "remote", routing } as unknown as DoorChatAdapter);
    navigate("Schema routing");
    const panel = screen.getByRole("region", { name: "Schema routing" });
    expect(await within(panel).findByRole("heading", { name: "openflow.add_flow" })).toBeVisible();
    expect(panel).toHaveTextContent("Policy marker could not be read");
    expect(panel).toHaveTextContent("Shadow");
    expect(within(panel).getByText("No schema tags registered yet.")).toBeVisible();
    expect(within(panel).getByRole("alert")).toHaveTextContent("Policy grant required");
    expect(routing.routingDecisions).toHaveBeenCalledTimes(1);
  });

  it("shows no graph assertions or semantic evidence by default", () => {
    mount();
    navigate("Compliance");
    const policy = screen.getByRole("region", { name: "Compliance mappings and evidence" });
    expect(within(policy).getByText("No graph response loaded")).toBeVisible();
    expect(within(policy).getByText("No source evidence loaded")).toBeVisible();
    expect(within(policy).getByText("Unverified · live adapter unavailable")).toBeVisible();
  });

  it("discards pending evidence text and draft history when the verified session changes", () => {
    render(Harness, { adapter: createLocalChatAdapter(), view: "spec" });
    navigate("Accountability");
    const query = screen.getByLabelText("Ask about recent events");
    fireEvent.change(query, { target: { value: "Old session history" } });
    fireEvent.click(screen.getByRole("button", { name: "Prepare query" }));
    fireEvent.change(query, { target: { value: "Old pending query" } });
    fireEvent.click(screen.getByRole("button", { name: "Switch verified session" }));
    expect(screen.getByLabelText("Ask about recent events")).toHaveValue("");
    expect(screen.queryByText("Old session history")).not.toBeInTheDocument();
    expect(screen.queryByText("Old pending query")).not.toBeInTheDocument();
  });

  it("renders event, time and tool-call citations only when evidence is supplied", () => {
    render(EventEvidenceCitation, { evidence: { eventId: "event-test-7", occurredAt: "2026-09-30T12:00:00Z", toolCall: "plugin.method", excerpt: "Supplied test evidence" } });
    expect(screen.getByText("event-test-7")).toBeVisible();
    expect(screen.getByText("2026-09-30T12:00:00Z")).toBeVisible();
    expect(screen.getByText("plugin.method")).toBeVisible();
  });

  it("rejects invalid supplied compliance bundles rather than showing assertions", () => {
    render(CompliancePanel, { evidence: { registry: { generation: "invalid" } } });
    expect(screen.getByRole("alert")).toHaveTextContent("Evidence bundle rejected");
    expect(screen.getByText("No graph response loaded")).toBeVisible();
  });
});
