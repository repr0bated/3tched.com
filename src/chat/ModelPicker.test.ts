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
  return { ...createLocalChatAdapter(), kind: "remote", providers, selectRoute: vi.fn(async selection => selection), ...overrides } as DoorChatAdapter;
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
  let current: RouteSelection = { providerId: "one", modelId: "old" };
  const mutate = vi.fn(async (selection: RouteSelection) => { current = selection; });
  const adapter = remote({
    authorizeTask: vi.fn().mockResolvedValue(undefined),
    controlPlane: {
      access: vi.fn().mockResolvedValue("admin"),
      current: vi.fn(async () => current),
      set: vi.fn(async () => {
        throw new Error("The owner changes that agent with the threetched CLI.");
      }),
    },
    ...overrides,
  });
  return { adapter, mutate };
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
    if (control) await screen.findByText("One / Old");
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
    await screen.findByText("One / Old");
    expect(optionValues("Provider")).toEqual(personalProviders);
    fireEvent.change(screen.getByRole("combobox", { name: "Provider" }), { target: { value: "two" } });
    await act(async () => {});
    expect(optionValues("Model")).toEqual(personalModels);
    expect(screen.getByRole("combobox", { name: "Model" })).toHaveValue("");
    expect(adapter.controlPlane.set).not.toHaveBeenCalled();
    expect(adapter.selectRoute).toHaveBeenCalledTimes(1);
  });
  it("keeps an unmatched native current model truthful while offering real catalog choices", async () => {
    const { adapter, mutate } = protectedAdapter();
    vi.mocked(adapter.controlPlane.current).mockResolvedValue({ providerId: "custom.native", modelId: "native-model" });
    mount(adapter, true);
    expect(await screen.findByText("custom.native / native-model")).toBeInTheDocument();
    expect(screen.getByRole("combobox", { name: "Provider" })).toHaveValue("one");
    expect(screen.getByRole("combobox", { name: "Model" })).toHaveValue("old");
    expect(screen.queryByRole("option", { name: /custom.native/ })).not.toBeInTheDocument();
    expect(screen.queryByText("No models for this provider yet")).not.toBeInTheDocument();
    expect(screen.getByText(/Current route is not in the shared catalog/)).toBeInTheDocument();
    expectNoApplyButtons();
    pickTwo();
    expect(screen.queryByRole("dialog")).not.toBeInTheDocument();
    expect(screen.getByRole("option", { name: "Wanted" })).toBeInTheDocument();
    expect(screen.getByText("Current model").parentElement).toHaveTextContent("custom.native / native-model");
    expect(adapter.controlPlane.set).not.toHaveBeenCalled();
    expect(adapter.selectRoute).not.toHaveBeenCalled();
    expect(adapter.authorizeTask).not.toHaveBeenCalled();
    expect(screen.getByRole("alert")).toHaveTextContent("threetched CLI");
    expect(mutate).not.toHaveBeenCalled();
  });
  it("uses a known provider's catalog model when its current native model is unlisted", async () => {
    const { adapter } = protectedAdapter();
    vi.mocked(adapter.controlPlane.current).mockResolvedValue({ providerId: "two", modelId: "native-unlisted" });
    mount(adapter, true);
    expect(await screen.findByText("Two / native-unlisted")).toBeInTheDocument();
    expect(screen.getByRole("combobox", { name: "Provider" })).toHaveValue("two");
    expect(screen.getByRole("combobox", { name: "Model" })).toHaveValue("first");
    expect(screen.queryByRole("option", { name: /native-unlisted/ })).not.toBeInTheDocument();
    expect(adapter.controlPlane.set).not.toHaveBeenCalled();
  });
  it.each([
    { current: { providerId: "custom.native", modelId: "native-model" }, label: "custom.native / native-model", provider: "one", model: "old" },
    { current: { providerId: "two", modelId: "native-model" }, label: "Two / native-model", provider: "two", model: "first" },
  ])("reconciles late catalog arrivals for $current.providerId without changing the agent", async ({ current, label, provider, model }) => {
    const { adapter } = protectedAdapter({ providers: providers.map(provider => ({ ...provider, models: [] })) });
    adapter.refreshProviders = vi.fn().mockResolvedValue(providers);
    vi.mocked(adapter.controlPlane.current).mockResolvedValue(current);
    mount(adapter, true);
    await screen.findByText(label);
    // Explicit refresh discovers models and rereads the protected current route.
    await act(async () => fireEvent.click(screen.getByRole("button", { name: "Refresh models" })));
    expect(screen.getByRole("combobox", { name: "Provider" })).toHaveValue(provider);
    expect(screen.getByRole("combobox", { name: "Model" })).toHaveValue(model);
    expect(adapter.controlPlane.current).toHaveBeenCalledTimes(2);
    pickTwo();
    expect(screen.queryByRole("dialog")).not.toBeInTheDocument();
    expect(adapter.controlPlane.set).not.toHaveBeenCalled();
    expect(adapter.selectRoute).not.toHaveBeenCalled();
    expect(screen.getByRole("alert")).toHaveTextContent("threetched CLI");
    expect(screen.getByText("Current model").parentElement).toHaveTextContent(label);
  });
  it("falls back to a provider with actual models when the initial provider is empty", async () => {
    const { adapter } = protectedAdapter({ providers: [{ ...providers[0], models: [] }, providers[1]] });
    vi.mocked(adapter.controlPlane.current).mockResolvedValue({ providerId: "custom.native", modelId: "native-model" });
    mount(adapter, true);
    await screen.findByText("custom.native / native-model");
    expect(screen.getByRole("combobox", { name: "Provider" })).toHaveValue("two");
    expect(screen.getByRole("combobox", { name: "Model" })).toHaveValue("first");
    expectNoApplyButtons();
    expect(adapter.controlPlane.set).not.toHaveBeenCalled();
  });
  it("does not retarget Control Plane selection at the picker or an elevated patch", async () => {
    const { adapter, mutate } = protectedAdapter(); mount(adapter, true);
    await screen.findByText("One / Old");
    expect(screen.getByRole("status")).toHaveTextContent("threetched CLI");
    await act(async () => { pickTwo(); });
    expect(screen.queryByRole("dialog")).not.toBeInTheDocument();
    expect(adapter.controlPlane.set).not.toHaveBeenCalled();
    expect(adapter.authorizeTask).not.toHaveBeenCalled();
    expect(adapter.selectRoute).not.toHaveBeenCalled();
    expect(mutate).not.toHaveBeenCalled();
    expect(screen.getByRole("alert")).toHaveTextContent("threetched CLI");
    expect(screen.getByText("Current model").parentElement).toHaveTextContent("One / Old");
  });
  it("does not apply an own-model Control Plane change from this surface", async () => {
    const { adapter, mutate } = protectedAdapter();
    vi.mocked(adapter.controlPlane.access).mockResolvedValue("self");
    mount(adapter, true);
    await screen.findByText("One / Old");
    await act(async () => { pickTwo(); });
    expect(screen.queryByRole("dialog")).not.toBeInTheDocument();
    expect(adapter.controlPlane.set).not.toHaveBeenCalled();
    expect(adapter.authorizeTask).not.toHaveBeenCalled();
    expect(adapter.selectRoute).not.toHaveBeenCalled();
    expect(mutate).not.toHaveBeenCalled();
  });

  it("does not apply when authoritative access fails", async () => {
    const { adapter } = protectedAdapter();
    vi.mocked(adapter.controlPlane.access).mockRejectedValue(new Error("access unavailable"));
    mount(adapter, true);
    await screen.findByRole("alert");
    await act(async () => { pickTwo(); });
    expectNoApplyButtons();
    expect(adapter.controlPlane.set).not.toHaveBeenCalled();
    expect(adapter.authorizeTask).not.toHaveBeenCalled();
  });
  it("refreshes Control Plane choices from the same dynamic catalog without changing the model", async () => {
    const { adapter } = protectedAdapter();
    const refreshed = [{ ...providers[0], models: [...providers[0].models, { id: "fresh", label: "New catalog model", detail: "" }] }, providers[1]];
    adapter.refreshProviders = vi.fn().mockResolvedValue(refreshed);
    mount(adapter, true); await screen.findByText("One / Old");
    await act(async () => fireEvent.click(screen.getByRole("button", { name: "Refresh models" })));
    expect(screen.getByRole("option", { name: "New catalog model" })).toBeInTheDocument();
    expect(screen.getByRole("combobox", { name: "Model" })).toHaveValue("old");
    expect(adapter.controlPlane.set).not.toHaveBeenCalled();
    expect(adapter.selectRoute).not.toHaveBeenCalled();
  });
  it("waits for catalog refresh before rereading the Control Plane current selection", async () => {
    const { adapter } = protectedAdapter();
    let finishCatalog!: (providers: ChatAdapter["providers"]) => void;
    adapter.refreshProviders = vi.fn(() => new Promise<ChatAdapter["providers"]>(resolve => { finishCatalog = resolve; }));
    mount(adapter, true); await screen.findByText("One / Old");
    expect(adapter.controlPlane.current).toHaveBeenCalledTimes(1);
    fireEvent.click(screen.getByRole("button", { name: "Refresh models" }));
    expect(adapter.controlPlane.current).toHaveBeenCalledTimes(1);
    await act(async () => finishCatalog(providers));
    expect(adapter.controlPlane.current).toHaveBeenCalledTimes(2);
    expect(screen.getByText("Current model").parentElement).toHaveTextContent("One / Old");
  });
  it("keeps a missing protected surface truthful without falling back to ordinary selection", () => {
    const adapter = remote(); mount(adapter, true);
    expect(screen.getByRole("status")).toHaveTextContent("unavailable through this identity's adapter");
    expect(adapter.selectRoute).not.toHaveBeenCalled();
    expect(screen.getByRole("combobox", { name: "Provider" })).toBeInTheDocument();
    expect(screen.getByRole("option", { name: "Two" })).toBeInTheDocument();
    expectNoApplyButtons();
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
