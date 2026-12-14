import Harness from "../test/fixtures/Harness.svelte";
import { act, cleanup, fireEvent, render, screen, within } from "../test/native";
import { afterEach, describe, expect, it, vi } from "vitest";
import type { ChatAdapter, RouteSelection } from "./chat-adapter";
import type { DoorChatAdapter } from "./door-chat-adapter";
import { createLocalChatAdapter } from "./local-chat-adapter";

const providers = [
  { id: "one", label: "One", models: [{ id: "old", label: "Old", detail: "" }] },
  { id: "two", label: "Two", models: [{ id: "first", label: "First", detail: "" }, { id: "wanted", label: "Wanted", detail: "" }] },
];
function mount(adapter: ChatAdapter, control = false) {
  const result = render(Harness, { adapter, view: "picker" });
  fireEvent.click(screen.getByText(control ? "Control context" : "Personal context"));
  return result;
}
function remote(overrides: Partial<DoorChatAdapter> = {}) {
  return { ...createLocalChatAdapter(), kind: "remote", providers, canSelectModel: true, selectRoute: vi.fn(async selection => selection), ...overrides } as DoorChatAdapter;
}
function pickTwo() {
  fireEvent.change(screen.getByRole("combobox", { name: "Provider" }), { target: { value: "two" } });
  fireEvent.change(screen.getByRole("combobox", { name: "Model" }), { target: { value: "wanted" } });
}
function expectNoApplyButtons() {
  expect(screen.queryByRole("button", { name: "Apply model" })).not.toBeInTheDocument();
  expect(screen.queryByRole("button", { name: "Elevate and apply model" })).not.toBeInTheDocument();
  expect(screen.queryByRole("button", { name: "Apply own model" })).not.toBeInTheDocument();
}
function protectedAdapter(overrides: Partial<DoorChatAdapter> = {}) {
  const adapter = remote({
    authorizeTask: vi.fn(),
    controlPlane: { access: vi.fn(), current: vi.fn(), set: vi.fn() },
    ...overrides,
  });
  return { adapter };
}
afterEach(cleanup);

describe("the scaffold's catalog model picker", () => {
  it("keeps an unconfirmed initial route visible and applies on selection", async () => {
    const adapter = remote({
      initialRouteError: "Current model unconfirmed; operation_id=fixture-operation",
      routeInitiallyApplied: false,
      committedRoute: null,
    });
    mount(adapter);
    expect(screen.getByRole("alert")).toHaveTextContent("operation_id=fixture-operation");
    expect(screen.getByText("Not applied")).toBeInTheDocument();
    expect(adapter.selectRoute).not.toHaveBeenCalled();
    expectNoApplyButtons();
    await act(async () => { pickTwo(); });
    expect(adapter.selectRoute).toHaveBeenCalledExactlyOnceWith({ providerId: "two", modelId: "wanted" });
    expect(screen.getByTestId("route")).toHaveTextContent("two/wanted");
    expect(screen.getByText("Current model").parentElement).toHaveTextContent("Two / Wanted");
  });
  it.each([false, true])("shows removed models as unavailable without refreshing on focus (control=%s)", async control => {
    const refreshProviders = vi.fn().mockResolvedValue(providers);
    const { adapter } = protectedAdapter({
      refreshProviders,
      providers: [{ ...providers[0], models: [{ ...providers[0].models[0], available: false }] }, providers[1]],
    });
    mount(adapter, control);
    if (control) expect(screen.getByRole("status")).toHaveTextContent("Read-only");
    expect(screen.getByRole("option", { name: "Old (unavailable)" })).toBeDisabled();
    expectNoApplyButtons();
    await act(async () => fireEvent.focus(screen.getByRole("combobox", { name: "Provider" })));
    await act(async () => fireEvent.focus(screen.getByRole("combobox", { name: "Model" })));
    expect(refreshProviders).not.toHaveBeenCalled();
    expect(adapter.selectRoute).not.toHaveBeenCalled();
    expect(adapter.controlPlane.set).not.toHaveBeenCalled();
  });
  it("selects each choice immediately, ending on the final model", async () => {
    const adapter = remote(); mount(adapter);
    await act(async () => { pickTwo(); });
    expect(adapter.selectRoute).toHaveBeenCalledExactlyOnceWith({ providerId: "two", modelId: "wanted" });
    expect(screen.getByTestId("route")).toHaveTextContent("two/wanted");
    expect(screen.getByText("Current model").parentElement).toHaveTextContent("Two / Wanted");
    expectNoApplyButtons();
  });
  it("commits only the model pick across separate gestures, never the provider switch", async () => {
    const adapter = remote(); mount(adapter);
    fireEvent.change(screen.getByRole("combobox", { name: "Provider" }), { target: { value: "two" } });
    await act(async () => {});
    expect(adapter.selectRoute).not.toHaveBeenCalled();
    expect(screen.getByRole("combobox", { name: "Model" })).toHaveValue("");
    fireEvent.change(screen.getByRole("combobox", { name: "Model" }), { target: { value: "wanted" } });
    await act(async () => {});
    expect(adapter.selectRoute).toHaveBeenCalledExactlyOnceWith({ providerId: "two", modelId: "wanted" });
    expect(screen.getByTestId("route")).toHaveTextContent("two/wanted");
  });
  it("keeps the failed attempt visible and preserves the previously confirmed route", async () => {
    const adapter = remote({ selectRoute: vi.fn().mockRejectedValue(new Error("selection denied")) });
    mount(adapter);
    await act(async () => { pickTwo(); });
    expect(adapter.selectRoute).toHaveBeenCalledExactlyOnceWith({ providerId: "two", modelId: "wanted" });
    expect(screen.getByRole("alert")).toHaveTextContent("Could not set Two / Wanted: selection denied");
    expect(screen.getByRole("combobox", { name: "Provider" })).toHaveValue("two");
    expect(screen.getByRole("combobox", { name: "Model" })).toHaveValue("wanted");
    expect(screen.getByTestId("route")).toHaveTextContent("one/old");
    expect(screen.getByText("Not applied")).toBeInTheDocument();
  });
  it("ignores late route failures after mode changes", async () => {
    let reject!: (cause: Error) => void;
    const adapter = remote({ selectRoute: vi.fn(() => new Promise<RouteSelection>((_resolve, fail) => { reject = fail; })) });
    mount(adapter);
    await act(async () => { pickTwo(); });
    fireEvent.click(screen.getByText("Project context"));
    await act(async () => reject(new Error("old mode failure")));
    expect(screen.queryByRole("alert")).not.toBeInTheDocument();
    expectNoApplyButtons();
    expect(screen.getByRole("combobox", { name: "Provider" })).toHaveValue("one");
    fireEvent.click(screen.getByText("Personal context"));
    expect(screen.queryByText(/old mode failure/)).not.toBeInTheDocument();
    expectNoApplyButtons();
  });
  it("ignores late success after adapter replacement", async () => {
    let finish!: (route: { providerId: string; modelId: string }) => void;
    const old = remote({ selectRoute: vi.fn(() => new Promise<RouteSelection>(resolve => { finish = resolve; })) });
    const result = mount(old);
    await act(async () => { pickTwo(); });
    const replacement = remote({ providers: [{ id: "fresh", label: "Fresh", models: [{ id: "new", label: "New", detail: "" }] }] });
    result.rerender({ adapter: replacement, view: "picker" });
    fireEvent.click(screen.getByText("Personal context"));
    await act(async () => finish({ providerId: "two", modelId: "wanted" }));
    expect(screen.getByTestId("route")).toHaveTextContent("fresh/new");
    expect(screen.getByText("Not applied")).toBeInTheDocument();
    expectNoApplyButtons();
  });
  it("shows an empty refreshed catalog without inventing replacement options", async () => {
    const adapter = remote({ refreshProviders: vi.fn().mockResolvedValue([]) }); mount(adapter);
    await act(async () => fireEvent.click(screen.getByRole("button", { name: "Refresh models" })));
    expect(screen.getByRole("combobox", { name: "Provider" })).toBeDisabled();
    expectNoApplyButtons();
    expect(screen.getByText("No provider is configured.")).toBeInTheDocument();
    expect(adapter.selectRoute).not.toHaveBeenCalled();
  });
  it("uses identical dynamic provider and actual-model choices in ordinary and Control Plane modes", async () => {
    const { adapter } = protectedAdapter(); mount(adapter);
    const optionValues = (name: string) => within(screen.getByRole("combobox", { name })).getAllByRole("option").map(option => ({ value: option.getAttribute("value"), label: option.textContent })).filter(option => option.value !== "");
    const personalProviders = optionValues("Provider");
    await act(async () => { pickTwo(); });
    expect(adapter.selectRoute).toHaveBeenCalledExactlyOnceWith({ providerId: "two", modelId: "wanted" });
    const personalModels = optionValues("Model");
    fireEvent.click(screen.getByText("Control context"));
    expect(screen.getByRole("status")).toHaveTextContent("Read-only");
    expect(optionValues("Provider")).toEqual(personalProviders);
    fireEvent.change(screen.getByRole("combobox", { name: "Provider" }), { target: { value: "two" } });
    await act(async () => {});
    expect(optionValues("Model")).toEqual(personalModels);
    expect(screen.getByRole("combobox", { name: "Model" })).toHaveValue("");
    expect(adapter.controlPlane.set).not.toHaveBeenCalled();
    expect(adapter.selectRoute).toHaveBeenCalledTimes(1);
  });
  it.each(["Control context", "Project context", "Personal context"])(
    "allows browsing without writes or elevation in %s when selection is restricted", async context => {
      const { adapter } = protectedAdapter({ canSelectModel: context !== "Personal context" });
      mount(adapter);
      fireEvent.click(screen.getByText(context));
      await act(async () => { pickTwo(); });
      expect(screen.getByRole("combobox", { name: "Model" })).toHaveValue("wanted");
      expect(screen.getByRole("status")).toHaveTextContent("Read-only");
      expect(adapter.selectRoute).not.toHaveBeenCalled();
      expect(adapter.controlPlane.set).not.toHaveBeenCalled();
      expect(adapter.authorizeTask).not.toHaveBeenCalled();
    },
  );
  it("rereads the protected binding without replacing an unlisted model by the first suggestion", async () => {
    const { adapter } = protectedAdapter({
      readModeModel: vi.fn().mockResolvedValue({ providerId: "two", modelId: "native-unlisted" }),
      modelsForProvider: vi.fn().mockResolvedValue(providers[1].models),
    });
    mount(adapter);
    fireEvent.click(screen.getByText("Control context"));
    await screen.findByText("Two / native-unlisted", { exact: false });
    expect(screen.getByRole("combobox", { name: "Model" })).toHaveValue("native-unlisted");
    expect(screen.getByRole("button", { name: "Set model" })).toBeDisabled();
    expect(adapter.readModeModel).toHaveBeenCalledWith("control_plane");
    expect(adapter.selectRoute).not.toHaveBeenCalled();
  });
  it("does not keep a Personal binding on screen after a refused Developer read", async () => {
    const { adapter } = protectedAdapter({
      committedRoute: { providerId: "one", modelId: "old" }, routeInitiallyApplied: true,
      readModeModel: vi.fn().mockRejectedValue(new Error("Binding denied")),
      modelsForProvider: vi.fn().mockResolvedValue([]),
    });
    mount(adapter);
    fireEvent.click(screen.getByText("Control context"));
    expect(await screen.findByRole("alert")).toHaveTextContent("Binding denied");
    expect(screen.queryByText("One / Old", { exact: false })).toBeNull();
    expect(screen.getByRole("button", { name: "Set model" })).toBeDisabled();
    expect(adapter.selectRoute).not.toHaveBeenCalled();
  });
  it("keeps manual entry available when discovery fails without applying each keystroke", async () => {
    const adapter = remote({ modelsForProvider: vi.fn().mockRejectedValue(new Error("Discovery offline")) });
    mount(adapter);
    fireEvent.click(screen.getByRole("combobox", { name: "Provider" }));
    fireEvent.click(screen.getByRole("option", { name: "Two" }));
    expect(await screen.findByRole("alert")).toHaveTextContent("Discovery offline");
    fireEvent.input(screen.getByRole("combobox", { name: "Model" }), { target: { value: "manually-typed" } });
    expect(adapter.selectRoute).not.toHaveBeenCalled();
    await act(async () => fireEvent.click(screen.getByRole("button", { name: "Set model" })));
    expect(adapter.selectRoute).toHaveBeenCalledExactlyOnceWith({ providerId: "two", modelId: "manually-typed" });
  });
  it("supports the catalog picker offline", async () => {
    const adapter = createLocalChatAdapter(); const fetch = vi.spyOn(globalThis, "fetch");
    try {
      mount(adapter);
      expect(screen.getByRole("region", { name: "Local model routing" })).toBeInTheDocument();
      expectNoApplyButtons();
      expect(fetch).not.toHaveBeenCalled();
    } finally { fetch.mockRestore(); }
  });
});
