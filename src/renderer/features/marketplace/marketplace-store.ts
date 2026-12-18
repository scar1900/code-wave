import { create } from "zustand";
import type {
  MarketplaceListItem,
  MarketplacePluginItem,
} from "@shared/contracts/ipc";
import { refreshComposerCatalog } from "@renderer/features/chat/refresh-composer-catalog";
import { useChatStore } from "@renderer/features/chat/chat-store";

async function syncPluginRuntimeState(): Promise<void> {
  try {
    const handle = useChatStore.getState().activeSessionHandle;
    if (!handle) return;
    await window.codeWave.reloadPlugins(handle);
    await refreshComposerCatalog();
  } catch (error) {
    console.warn("marketplace: post-operation refresh failed", error);
  }
}

export type MarketplaceFilter = "all" | "installed" | "not-installed";

export type MarketplaceOperation =
  | { type: "install"; pluginId: string }
  | { type: "uninstall"; pluginId: string }
  | { type: "enable"; pluginId: string }
  | { type: "disable"; pluginId: string }
  | { type: "authorize"; pluginId: string; serverName: string };

export type MarketplaceOperationError = {
  pluginId: string;
  message: string;
};

type MarketplaceState = {
  marketplaces: MarketplaceListItem[];
  plugins: MarketplacePluginItem[];
  searchQuery: string;
  filter: MarketplaceFilter;
  isLoading: boolean;
  error: string | null;
  operation: MarketplaceOperation | null;
  operationError: MarketplaceOperationError | null;

  setSearchQuery: (query: string) => void;
  setFilter: (filter: MarketplaceFilter) => void;
  load: () => Promise<void>;
  installPlugin: (pluginId: string) => Promise<void>;
  uninstallPlugin: (pluginId: string) => Promise<void>;
  setPluginEnabled: (pluginId: string, enabled: boolean) => Promise<void>;
  authorizePlugin: (pluginId: string, serverName: string) => Promise<boolean>;
  addMarketplace: (source: string) => Promise<void>;
  removeMarketplace: (name: string) => Promise<void>;
  refreshMarketplaces: () => Promise<void>;
};

function getErrorMessage(error: unknown): string {
  return error instanceof Error ? error.message : String(error);
}

let unsubscribeAuthEvents: (() => void) | null = null;

function ensureAuthEventSubscription(
  set: (state: Partial<MarketplaceState>) => void,
  get: () => MarketplaceState,
) {
  if (unsubscribeAuthEvents) return;
  if (typeof window === "undefined" || !window.codeWave?.subscribeRuntimeEvents) return;

  unsubscribeAuthEvents = window.codeWave.subscribeRuntimeEvents((envelope) => {
    if (envelope.event.type !== "mcp-auth-status") return;
    const event = envelope.event;

    if (event.state === "success") {
      set({ operation: null, operationError: null });
      void get().load();
    } else if (event.state === "error") {
      const currentOp = get().operation;
      const pluginId = currentOp?.type === "authorize" ? currentOp.pluginId : "";
      set({
        operation: null,
        operationError: pluginId
          ? { pluginId, message: event.detail ?? "Authorization failed" }
          : null,
      });
    }
  });
}

export const useMarketplaceStore = create<MarketplaceState>((set, get) => ({
  marketplaces: [],
  plugins: [],
  searchQuery: "",
  filter: "all",
  isLoading: false,
  error: null,
  operation: null,
  operationError: null,

  setSearchQuery: (searchQuery) => set({ searchQuery }),
  setFilter: (filter) => set({ filter }),

  load: async () => {
    set({ isLoading: true, error: null, operationError: null });
    try {
      const [marketplacesResult, pluginsResult] = await Promise.all([
        window.codeWave.listMarketplaces(),
        window.codeWave.listMarketplacePlugins(),
      ]);

      if (!marketplacesResult.ok) {
        set({ error: marketplacesResult.reason, isLoading: false });
        return;
      }
      if (!pluginsResult.ok) {
        set({ error: pluginsResult.reason, isLoading: false });
        return;
      }

      set({
        marketplaces: marketplacesResult.marketplaces,
        plugins: pluginsResult.plugins,
        isLoading: false,
      });
    } catch (error) {
      set({ error: getErrorMessage(error), isLoading: false });
    }
  },

  installPlugin: async (pluginId) => {
    set({ operation: { type: "install", pluginId }, operationError: null });
    try {
      const result = await window.codeWave.installMarketplacePlugin({ pluginId });
      if (!result.ok) {
        set({ operationError: { pluginId, message: result.reason }, operation: null });
        return;
      }
      await get().load();
      await syncPluginRuntimeState();
    } catch (error) {
      set({ operationError: { pluginId, message: getErrorMessage(error) }, operation: null });
    } finally {
      set({ operation: null });
    }
  },

  uninstallPlugin: async (pluginId) => {
    set({ operation: { type: "uninstall", pluginId }, operationError: null });
    try {
      const result = await window.codeWave.uninstallMarketplacePlugin({ pluginId });
      if (!result.ok) {
        set({ operationError: { pluginId, message: result.reason }, operation: null });
        return;
      }
      await get().load();
      await syncPluginRuntimeState();
    } catch (error) {
      set({ operationError: { pluginId, message: getErrorMessage(error) }, operation: null });
    } finally {
      set({ operation: null });
    }
  },

  setPluginEnabled: async (pluginId, enabled) => {
    set({ operation: { type: enabled ? "enable" : "disable", pluginId }, operationError: null });
    try {
      const result = await window.codeWave.setMarketplacePluginEnabled({ pluginId, enabled });
      if (!result.ok) {
        set({ operationError: { pluginId, message: result.reason }, operation: null });
        return;
      }
      await get().load();
      await syncPluginRuntimeState();
    } catch (error) {
      set({ operationError: { pluginId, message: getErrorMessage(error) }, operation: null });
    } finally {
      set({ operation: null });
    }
  },

  authorizePlugin: async (pluginId, serverName) => {
    ensureAuthEventSubscription(set, get);
    set({
      operation: { type: "authorize", pluginId, serverName },
      operationError: null,
    });
    try {
      const result = await window.codeWave.authorizeMarketplacePlugin({
        pluginId,
        serverName,
      });
      if (!result.ok) {
        set({ operationError: { pluginId, message: result.reason }, operation: null });
        return false;
      }
      return true;
    } catch (error) {
      set({ operationError: { pluginId, message: getErrorMessage(error) }, operation: null });
      return false;
    }
  },

  addMarketplace: async (source) => {
    set({ isLoading: true, error: null });
    try {
      const result = await window.codeWave.addMarketplace({ source });
      if (!result.ok) {
        set({ error: result.reason, isLoading: false });
        return;
      }
      await get().load();
    } catch (error) {
      set({ error: getErrorMessage(error), isLoading: false });
    }
  },

  removeMarketplace: async (name) => {
    set({ isLoading: true, error: null });
    try {
      const result = await window.codeWave.removeMarketplace({ name });
      if (!result.ok) {
        set({ error: result.reason, isLoading: false });
        return;
      }
      await get().load();
    } catch (error) {
      set({ error: getErrorMessage(error), isLoading: false });
    }
  },

  refreshMarketplaces: async () => {
    set({ isLoading: true, error: null });
    try {
      const result = await window.codeWave.refreshMarketplaces();
      if (!result.ok) {
        set({ error: result.reason, isLoading: false });
        return;
      }
      await get().load();
    } catch (error) {
      set({ error: getErrorMessage(error), isLoading: false });
    }
  },
}));

export type GroupedPlugins = {
  marketplace: string;
  plugins: MarketplacePluginItem[];
}[];

export function selectVisiblePlugins(
  plugins: MarketplacePluginItem[],
  marketplaces: MarketplaceListItem[],
  searchQuery: string,
  filter: MarketplaceFilter,
): GroupedPlugins {
  const query = searchQuery.trim().toLowerCase();

  const filtered = plugins.filter((plugin) => {
    if (filter === "installed" && !plugin.installed) return false;
    if (filter === "not-installed" && plugin.installed) return false;
    if (!query) return true;
    const haystack = [
      plugin.name,
      plugin.description,
      plugin.category,
      ...(plugin.keywords ?? []),
      ...(plugin.tags ?? []),
    ]
      .filter(Boolean)
      .join(" ")
      .toLowerCase();
    return haystack.includes(query);
  });

  const marketplaceOrder = new Map(marketplaces.map((m, i) => [m.name, i]));

  const byMarketplace = new Map<string, MarketplacePluginItem[]>();
  for (const plugin of filtered) {
    const list = byMarketplace.get(plugin.marketplace) ?? [];
    list.push(plugin);
    byMarketplace.set(plugin.marketplace, list);
  }

  const grouped: GroupedPlugins = [];
  for (const [marketplace, items] of byMarketplace) {
    const sorted = [...items].sort((a, b) => {
      if (a.installed && !b.installed) return -1;
      if (!a.installed && b.installed) return 1;
      return a.name.localeCompare(b.name);
    });
    grouped.push({ marketplace, plugins: sorted });
  }

  grouped.sort((a, b) => {
    const orderA = marketplaceOrder.get(a.marketplace) ?? Number.MAX_SAFE_INTEGER;
    const orderB = marketplaceOrder.get(b.marketplace) ?? Number.MAX_SAFE_INTEGER;
    return orderA - orderB;
  });

  return grouped;
}
