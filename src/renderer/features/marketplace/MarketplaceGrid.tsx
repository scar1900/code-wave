import { useMemo } from "react";
import { RefreshCw, Search } from "lucide-react";
import { useT } from "@renderer/i18n/useT";
import type { MarketplaceListItem, MarketplacePluginItem } from "@shared/contracts/ipc";
import { MarketplacePluginCard } from "./MarketplacePluginCard";
import {
  type MarketplaceFilter,
  type MarketplaceOperation,
  type MarketplaceOperationError,
  selectVisiblePlugins,
} from "./marketplace-store";

type MarketplaceGridProps = {
  marketplaces: MarketplaceListItem[];
  plugins: MarketplacePluginItem[];
  searchQuery: string;
  filter: MarketplaceFilter;
  isLoading: boolean;
  operation: MarketplaceOperation | null;
  operationError: MarketplaceOperationError | null;
  onSearchChange: (query: string) => void;
  onFilterChange: (filter: MarketplaceFilter) => void;
  onRefresh: () => void;
  onInstall: (pluginId: string) => void;
  onUninstall: (pluginId: string) => void;
  onSetEnabled: (pluginId: string, enabled: boolean) => void;
  onAuthorize: (pluginId: string, serverName: string) => void;
};

export function MarketplaceGrid({
  marketplaces,
  plugins,
  searchQuery,
  filter,
  isLoading,
  operation,
  operationError,
  onSearchChange,
  onFilterChange,
  onRefresh,
  onInstall,
  onUninstall,
  onSetEnabled,
  onAuthorize,
}: MarketplaceGridProps) {
  const t = useT();
  const grouped = useMemo(
    () => selectVisiblePlugins(plugins, marketplaces, searchQuery, filter),
    [plugins, marketplaces, searchQuery, filter],
  );
  const resultCount = grouped.reduce((sum, group) => sum + group.plugins.length, 0);

  return (
    <div className="marketplace-grid-shell">
      <div className="marketplace-toolbar">
        <label className="marketplace-search">
          <Search size={15} />
          <input
            type="search"
            placeholder={t("marketplace.searchPlaceholder")}
            value={searchQuery}
            onChange={(e) => onSearchChange(e.target.value)}
          />
        </label>
        <div className="marketplace-filter-group">
          {(["all", "installed", "not-installed"] as MarketplaceFilter[]).map((f) => (
            <button
              key={f}
              type="button"
              className={filter === f ? "active" : undefined}
              onClick={() => onFilterChange(f)}
            >
              {t(`marketplace.filter.${f}`)}
            </button>
          ))}
        </div>
        <div className="marketplace-toolbar-right">
          <span className="marketplace-result-count">
            {t("marketplace.resultCount", { count: resultCount })}
          </span>
          <button
            type="button"
            className={isLoading ? "marketplace-refresh is-spinning" : "marketplace-refresh"}
            onClick={onRefresh}
            disabled={isLoading}
            title={isLoading ? t("marketplace.refreshing") : t("marketplace.refresh")}
            aria-label={isLoading ? t("marketplace.refreshing") : t("marketplace.refresh")}
          >
            <RefreshCw size={16} />
          </button>
        </div>
      </div>
      <div className="marketplace-scroll">
        {grouped.length === 0 ? (
          <div className="marketplace-empty-main">{t("marketplace.noPlugins")}</div>
        ) : (
          grouped.map((group) => (
            <section key={group.marketplace} className="marketplace-section">
              {marketplaces.length > 1 && (
                <div className="marketplace-section-heading">
                  <h3 className="marketplace-section-name">{group.marketplace}</h3>
                  <span className="marketplace-section-count">
                    {t("marketplace.resultCount", { count: group.plugins.length })}
                  </span>
                </div>
              )}
              <div className="marketplace-cards">
                {group.plugins.map((plugin) => (
                  <MarketplacePluginCard
                    key={plugin.id}
                    plugin={plugin}
                    operation={operation}
                    operationError={operationError}
                    onInstall={onInstall}
                    onUninstall={onUninstall}
                    onSetEnabled={onSetEnabled}
                    onAuthorize={onAuthorize}
                  />
                ))}
              </div>
            </section>
          ))
        )}
      </div>
    </div>
  );
}
