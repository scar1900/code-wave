import { Download, RefreshCw, ShieldCheck } from "lucide-react";
import { useT } from "@renderer/i18n/useT";
import type { MarketplacePluginItem } from "@shared/contracts/ipc";
import type { MarketplaceOperation, MarketplaceOperationError } from "./marketplace-store";

const PIXEL_ICONS = [
  "M2 2h12v12H2z M5 2v5h6V2z M5 9v3h6V9z",
  "M1 2h5v5H1z M10 2h5v5h-5z M1 10h5v5H1z M10 10h5v5h-5z",
  "M2 2h3v3H2z M7 2h3v3H7z M12 2h3v3h-3z M2 7h3v3H2z M7 7h3v3H7z M12 7h3v3h-3z M2 12h3v3H2z M7 12h3v3H7z M12 12h3v3h-3z",
  "M6 1h4v2h3v2h2v6h-2v2h-3v2H6v-2H3v-2H1V5h2V3h3z M6 5v1H5v4h1v1h4v-1h1V6h-1V5z",
  "M2 3h12v2h2v6h-2v2H2v-2H0V5h2z M4 6v4h2V6z M10 6v4h2V6z",
  "M2 1h4v4H5v2h6V5h-1V1h4v4h-2v4H5v2h1v4H2v-4h2V6H2z",
] as const;

type MarketplacePluginCardProps = {
  plugin: MarketplacePluginItem;
  operation: MarketplaceOperation | null;
  operationError: MarketplaceOperationError | null;
  onInstall: (pluginId: string) => void;
  onUninstall: (pluginId: string) => void;
  onSetEnabled: (pluginId: string, enabled: boolean) => void;
  onAuthorize: (pluginId: string, serverName: string) => void;
};

export function MarketplacePluginCard({
  plugin,
  operation,
  operationError,
  onInstall,
  onUninstall,
  onSetEnabled,
  onAuthorize,
}: MarketplacePluginCardProps) {
  const t = useT();
  const isBusy = operation?.pluginId === plugin.id;
  const isInstalling = isBusy && operation?.type === "install";
  const isUninstalling = isBusy && operation?.type === "uninstall";
  const isEnabling = isBusy && (operation?.type === "enable" || operation?.type === "disable");
  const isAuthorizing = isBusy && operation?.type === "authorize";
  const authServers = plugin.mcpServers ?? [];
  const hasUnauthorizedServer = authServers.some(
    (serverName) => plugin.mcpServerAuth?.[serverName] !== "authorized",
  );
  const community = plugin.tags?.some((tag) => tag.toLowerCase() === "community");
  const iconIndex = [...plugin.id].reduce((sum, char) => sum + char.charCodeAt(0), 0) % PIXEL_ICONS.length;
  const enabled = plugin.enabled !== false;
  const statusTone = !plugin.installed
    ? "idle"
    : hasUnauthorizedServer
      ? "pending"
      : plugin.enabled === false
        ? "disabled"
        : "enabled";
  const statusLabel = !plugin.installed
    ? t("marketplace.card.notInstalled")
    : hasUnauthorizedServer
      ? t("marketplace.card.authorizationRequired")
      : plugin.enabled === false
        ? t("marketplace.card.disabled")
        : t("marketplace.card.enabled");

  return (
    <div className="marketplace-card">
      <div className="marketplace-card-header">
        <div className="marketplace-card-heading">
          <span className="marketplace-card-cartridge" aria-hidden="true">
            <svg className="marketplace-card-pixel-icon" viewBox="0 0 16 16" shapeRendering="crispEdges">
              <path fill="currentColor" d={PIXEL_ICONS[iconIndex]} />
            </svg>
          </span>
          <h4 className="marketplace-card-name" title={[plugin.name, plugin.version, plugin.category, plugin.marketplace].filter(Boolean).join(" · ")}>{plugin.name}</h4>
          {community ? (
            <span className="marketplace-card-badge">{t("marketplace.card.community")}</span>
          ) : null}
        </div>
        {plugin.description ? (
          <p className="marketplace-card-description" title={plugin.description}>{plugin.description}</p>
        ) : null}
      </div>
      {plugin.author?.name ? (
        <div className="marketplace-card-meta">
          {t("marketplace.card.by")} <strong>{plugin.author.name}</strong>
        </div>
      ) : null}
      <div className="marketplace-card-actions">
        {plugin.installed ? (
          <button
            type="button"
            role="switch"
            aria-checked={enabled}
            aria-label={`${t("marketplace.card.toggle")} ${plugin.name}`}
            title={t(enabled ? "marketplace.card.disable" : "marketplace.card.enable")}
            className={`marketplace-card-status is-${enabled ? statusTone : "disabled"}`}
            disabled={isEnabling}
            onClick={() => onSetEnabled(plugin.id, !enabled)}
          >
            <span className="marketplace-card-status-dot" />
            {enabled ? statusLabel : t("marketplace.card.disabled")}
          </button>
        ) : (
          <span className="marketplace-card-status">
            <span className="marketplace-card-status-dot" />
            {statusLabel}
          </span>
        )}
        <div className="marketplace-card-action-group">
          {plugin.installed && hasUnauthorizedServer ? (
            <button
              type="button"
              className="marketplace-card-button is-primary"
              onClick={() => {
                const target = authServers.find(
                  (serverName) => plugin.mcpServerAuth?.[serverName] !== "authorized",
                );
                onAuthorize(plugin.id, target ?? authServers[0] ?? "");
              }}
              disabled={isAuthorizing || authServers.length === 0}
            >
              <ShieldCheck size={12} />
              {isAuthorizing
                ? t("marketplace.card.authorizing")
                : t("marketplace.card.authorize")}
            </button>
          ) : plugin.installed && authServers.length > 0 ? (
            <button
              type="button"
              className="marketplace-card-button is-warn"
              onClick={() => onAuthorize(plugin.id, authServers[0] ?? "")}
              disabled={isAuthorizing}
              title={authServers.join(", ")}
            >
              <RefreshCw size={12} />
              {isAuthorizing
                ? t("marketplace.card.reauthorizing")
                : t("marketplace.card.reauthorize")}
            </button>
          ) : null}

          {plugin.installed ? (
            <button
              type="button"
              className="marketplace-card-button is-ghost"
              onClick={() => onUninstall(plugin.id)}
              disabled={isUninstalling}
            >
              {isUninstalling ? t("marketplace.card.uninstalling") : t("marketplace.card.uninstall")}
            </button>
          ) : (
            <button
              type="button"
              className="marketplace-card-button is-primary"
              onClick={() => onInstall(plugin.id)}
              disabled={isInstalling}
            >
              <Download size={12} />
              {isInstalling ? t("marketplace.card.installing") : t("marketplace.card.install")}
            </button>
          )}
        </div>
      </div>
      {operationError?.pluginId === plugin.id ? (
        <div className="marketplace-card-error" role="alert">
          {operationError.message}
        </div>
      ) : null}
    </div>
  );
}
