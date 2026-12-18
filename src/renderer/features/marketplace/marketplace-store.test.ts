import { beforeEach, describe, expect, it, vi } from "vitest";

const { refreshComposerCatalog } = vi.hoisted(() => ({
  refreshComposerCatalog: vi.fn().mockResolvedValue(undefined),
}));
vi.mock("@renderer/features/chat/refresh-composer-catalog", () => ({
  refreshComposerCatalog,
}));

import type {
  MarketplaceListItem,
  MarketplacePluginItem,
  RuntimeEventEnvelope,
} from "@shared/contracts/ipc";

function makePlugin(overrides: Partial<MarketplacePluginItem>): MarketplacePluginItem {
  return {
    id: `${overrides.name ?? "plugin"}@${overrides.marketplace ?? "mkt"}`,
    name: overrides.name ?? "plugin",
    marketplace: overrides.marketplace ?? "mkt",
    installed: overrides.installed ?? false,
    ...overrides,
  };
}

const marketplaces: MarketplaceListItem[] = [
  { name: "alpha", sourceType: "github", sourceUri: "owner/alpha" },
  { name: "beta", sourceType: "github", sourceUri: "owner/beta" },
];

let useMarketplaceStore: typeof import("./marketplace-store").useMarketplaceStore;
let selectVisiblePlugins: typeof import("./marketplace-store").selectVisiblePlugins;

function installWindowMocks(opts: {
  reloadPlugins?: ReturnType<typeof vi.fn>;
  installMarketplacePlugin?: ReturnType<typeof vi.fn>;
  listMarketplaces?: ReturnType<typeof vi.fn>;
  listMarketplacePlugins?: ReturnType<typeof vi.fn>;
  uninstallMarketplacePlugin?: ReturnType<typeof vi.fn>;
  setMarketplacePluginEnabled?: ReturnType<typeof vi.fn>;
  authorizeMarketplacePlugin?: ReturnType<typeof vi.fn>;
  subscribeRuntimeEvents?: ReturnType<typeof vi.fn>;
} = {}) {
  const reloadPlugins = opts.reloadPlugins ?? vi.fn().mockResolvedValue({ ok: true });
  const installMarketplacePlugin =
    opts.installMarketplacePlugin ?? vi.fn().mockResolvedValue({ ok: true });
  const uninstallMarketplacePlugin =
    opts.uninstallMarketplacePlugin ?? vi.fn().mockResolvedValue({ ok: true });
  const setMarketplacePluginEnabled =
    opts.setMarketplacePluginEnabled ?? vi.fn().mockResolvedValue({ ok: true });
  const authorizeMarketplacePlugin =
    opts.authorizeMarketplacePlugin ?? vi.fn().mockResolvedValue({ ok: true });
  const subscribeRuntimeEvents =
    opts.subscribeRuntimeEvents ?? vi.fn().mockReturnValue(() => {});
  const listMarketplaces =
    opts.listMarketplaces ?? vi.fn().mockResolvedValue({ ok: true, marketplaces: [] });
  const listMarketplacePlugins =
    opts.listMarketplacePlugins ?? vi.fn().mockResolvedValue({ ok: true, plugins: [] });

  Object.defineProperty(globalThis, "window", {
    configurable: true,
    value: {
      codeWave: {
        reloadPlugins,
        installMarketplacePlugin,
        uninstallMarketplacePlugin,
        setMarketplacePluginEnabled,
        authorizeMarketplacePlugin,
        subscribeRuntimeEvents,
        subscribeActiveHandleChanged: vi.fn(() => () => {}),
        listMarketplaces,
        listMarketplacePlugins,
      },
    },
  });

  return {
    reloadPlugins,
    installMarketplacePlugin,
    uninstallMarketplacePlugin,
    setMarketplacePluginEnabled,
    authorizeMarketplacePlugin,
    subscribeRuntimeEvents,
    listMarketplaces,
    listMarketplacePlugins,
  };
}

describe("selectVisiblePlugins", () => {
  beforeEach(async () => {
    vi.resetModules();
    const mod = await import("./marketplace-store");
    useMarketplaceStore = mod.useMarketplaceStore;
    selectVisiblePlugins = mod.selectVisiblePlugins;

    useMarketplaceStore.setState({
      marketplaces: [],
      plugins: [],
      searchQuery: "",
      filter: "all",
      isLoading: false,
      error: null,
      operation: null,
      operationError: null,
    });
    const { useChatStore: freshChatStore } = await import(
      "@renderer/features/chat/chat-store"
    );
    freshChatStore.setState({ activeSessionHandle: "test-handle" });
    refreshComposerCatalog.mockClear();
  });

  it("groups by marketplace and puts installed first", () => {
    const plugins = [
      makePlugin({ name: "zoo", marketplace: "alpha", installed: false }),
      makePlugin({ name: "ape", marketplace: "alpha", installed: true, enabled: true }),
      makePlugin({ name: "bat", marketplace: "beta", installed: false }),
    ];
    const result = selectVisiblePlugins(plugins, marketplaces, "", "all");
    expect(result).toHaveLength(2);
    expect(result[0].marketplace).toBe("alpha");
    expect(result[0].plugins.map((p) => p.name)).toEqual(["ape", "zoo"]);
  });

  it("filters by search query", () => {
    const plugins = [
      makePlugin({ name: "foo", marketplace: "alpha", description: "first plugin" }),
      makePlugin({ name: "bar", marketplace: "alpha", keywords: ["foo"] }),
    ];
    const result = selectVisiblePlugins(plugins, marketplaces, "first", "all");
    expect(result[0].plugins).toHaveLength(1);
    expect(result[0].plugins[0].name).toBe("foo");
  });

  it("filters by installed status", () => {
    const plugins = [
      makePlugin({ name: "a", marketplace: "alpha", installed: true }),
      makePlugin({ name: "b", marketplace: "alpha", installed: false }),
    ];
    const result = selectVisiblePlugins(plugins, marketplaces, "", "installed");
    expect(result[0].plugins).toHaveLength(1);
    expect(result[0].plugins[0].name).toBe("a");
  });

  it("filters by not-installed status", () => {
    const plugins = [
      makePlugin({ name: "a", marketplace: "alpha", installed: true }),
      makePlugin({ name: "b", marketplace: "alpha", installed: false }),
    ];
    const result = selectVisiblePlugins(plugins, marketplaces, "", "not-installed");
    expect(result[0].plugins).toHaveLength(1);
    expect(result[0].plugins[0].name).toBe("b");
  });

  it("starts OAuth authorization via the new IPC and refreshes on success", async () => {
    const mocks = installWindowMocks();

    await useMarketplaceStore
      .getState()
      .authorizePlugin("figma@claude-plugins-official", "figma");

    expect(mocks.authorizeMarketplacePlugin).toHaveBeenCalledWith({
      pluginId: "figma@claude-plugins-official",
      serverName: "figma",
    });
    expect(mocks.subscribeRuntimeEvents).toHaveBeenCalled();

    const listener = mocks.subscribeRuntimeEvents.mock.calls[0][0] as (
      envelope: RuntimeEventEnvelope,
    ) => void;
    listener({
      handle: "test-handle",
      runtimeInstanceId: "test-instance",
      generation: 0,
      eventSeq: 0,
      projectId: "test-project",
      agentId: "test-agent",
      sessionId: null,
      event: {
        type: "mcp-auth-status",
        serverName: "figma",
        state: "success",
      },
    });

    await vi.waitFor(() => {
      expect(mocks.listMarketplaces).toHaveBeenCalled();
      expect(mocks.listMarketplacePlugins).toHaveBeenCalled();
    });
  });

  it("reports an operation error when OAuth authorization fails", async () => {
    const mocks = installWindowMocks();

    await useMarketplaceStore
      .getState()
      .authorizePlugin("figma@claude-plugins-official", "figma");

    const listener = mocks.subscribeRuntimeEvents.mock.calls[0][0] as (
      envelope: RuntimeEventEnvelope,
    ) => void;
    listener({
      handle: "test-handle",
      runtimeInstanceId: "test-instance",
      generation: 0,
      eventSeq: 0,
      projectId: "test-project",
      agentId: "test-agent",
      sessionId: null,
      event: {
        type: "mcp-auth-status",
        serverName: "figma",
        state: "error",
        detail: "User denied access",
      },
    });

    await vi.waitFor(() =>
      expect(useMarketplaceStore.getState().operationError).toEqual({
        pluginId: "figma@claude-plugins-official",
        message: "User denied access",
      }),
    );
  });

  it("reload plugins and refresh composer catalog after a successful install", async () => {
    const mocks = installWindowMocks();

    await useMarketplaceStore.getState().installPlugin("superpowers@claude-plugins-official");

    expect(mocks.installMarketplacePlugin).toHaveBeenCalledWith({
      pluginId: "superpowers@claude-plugins-official",
    });
    expect(mocks.reloadPlugins).toHaveBeenCalledTimes(1);
    expect(refreshComposerCatalog).toHaveBeenCalledTimes(1);
  });

  it("does not reload or refresh when install fails", async () => {
    const mocks = installWindowMocks({
      installMarketplacePlugin: vi
        .fn()
        .mockResolvedValue({ ok: false, reason: "network" }),
    });

    await useMarketplaceStore.getState().installPlugin("superpowers@claude-plugins-official");

    expect(mocks.reloadPlugins).not.toHaveBeenCalled();
    expect(refreshComposerCatalog).not.toHaveBeenCalled();
  });

  it("reload plugins and refresh composer catalog after a successful uninstall", async () => {
    const mocks = installWindowMocks();

    await useMarketplaceStore.getState().uninstallPlugin("superpowers@claude-plugins-official");

    expect(mocks.uninstallMarketplacePlugin).toHaveBeenCalledWith({
      pluginId: "superpowers@claude-plugins-official",
    });
    expect(mocks.reloadPlugins).toHaveBeenCalledTimes(1);
    expect(refreshComposerCatalog).toHaveBeenCalledTimes(1);
  });

  it("reload plugins and refresh composer catalog after toggling enabled state", async () => {
    const mocks = installWindowMocks();

    await useMarketplaceStore.getState().setPluginEnabled("superpowers@claude-plugins-official", false);

    expect(mocks.setMarketplacePluginEnabled).toHaveBeenCalledWith({
      pluginId: "superpowers@claude-plugins-official",
      enabled: false,
    });
    expect(mocks.reloadPlugins).toHaveBeenCalledTimes(1);
    expect(refreshComposerCatalog).toHaveBeenCalledTimes(1);
  });

  it("does not crash the operation when reload or refresh throws", async () => {
    const mocks = installWindowMocks({
      reloadPlugins: vi.fn().mockRejectedValue(new Error("sidecar gone")),
    });

    await expect(
      useMarketplaceStore.getState().installPlugin("superpowers@claude-plugins-official"),
    ).resolves.toBeUndefined();
    expect(mocks.installMarketplacePlugin).toHaveBeenCalled();
  });
});
