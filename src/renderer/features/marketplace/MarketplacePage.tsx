import { useEffect } from "react";
import { SlidersHorizontal } from "lucide-react";
import { ThemeToggleButton } from "@renderer/features/navigation/ThemeToggleButton";
import { useT } from "@renderer/i18n/useT";
import { useUiPreferencesStore } from "@renderer/state/ui-preferences-store";
import { useChatStore } from "@renderer/features/chat/chat-store";
import { useMarketplaceStore } from "./marketplace-store";
import { MarketplaceSidebar } from "./MarketplaceSidebar";
import { MarketplaceGrid } from "./MarketplaceGrid";

export function MarketplacePage() {
  const t = useT();
  const setView = useUiPreferencesStore((s) => s.setView);
  const {
    marketplaces,
    plugins,
    searchQuery,
    filter,
    isLoading,
    error,
    operation,
    operationError,
    setSearchQuery,
    setFilter,
    load,
    installPlugin,
    uninstallPlugin,
    setPluginEnabled,
    authorizePlugin,
    addMarketplace,
    removeMarketplace,
    refreshMarketplaces,
  } = useMarketplaceStore();

  useEffect(() => {
    void load();
  }, [load]);

  return (
    <div className="marketplace-page">
      <MarketplaceSidebar
        marketplaces={marketplaces}
        isLoading={isLoading}
        onBack={() => {
          void window.codeWave.setUiPreferences({ lastView: "chat" });
          const handle = useChatStore.getState().activeSessionHandle;
          if (!handle) {
            setView("chat");
            return;
          }
          void window.codeWave.reloadPlugins(handle);
          setView("chat");
        }}
        onAddMarketplace={(source) => void addMarketplace(source)}
        onRemoveMarketplace={(name) => void removeMarketplace(name)}
      />
      <main className="marketplace-main">
        <header className="marketplace-topbar">
          <div className="marketplace-topbar-title">
            <SlidersHorizontal size={18} />
            <h1>{t("marketplace.pageTitle")}</h1>
          </div>
          <ThemeToggleButton />
        </header>
        {error ? (
          <div className="marketplace-global-error" role="alert">
            {error}
          </div>
        ) : null}
        <MarketplaceGrid
          marketplaces={marketplaces}
          plugins={plugins}
          searchQuery={searchQuery}
          filter={filter}
          isLoading={isLoading}
          operation={operation}
          operationError={operationError}
          onSearchChange={setSearchQuery}
          onFilterChange={setFilter}
          onRefresh={() => void refreshMarketplaces()}
          onInstall={(pluginId) => void installPlugin(pluginId)}
          onUninstall={(pluginId) => void uninstallPlugin(pluginId)}
          onSetEnabled={(pluginId, enabled) => void setPluginEnabled(pluginId, enabled)}
          onAuthorize={(pluginId, serverName) => void authorizePlugin(pluginId, serverName)}
        />
      </main>
    </div>
  );
}
