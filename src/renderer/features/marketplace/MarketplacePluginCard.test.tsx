// @vitest-environment jsdom

import { act } from "react";
import ReactDOM from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { useUiPreferencesStore } from "@renderer/state/ui-preferences-store";
import type { MarketplacePluginItem } from "@shared/contracts/ipc";
import { MarketplacePluginCard } from "./MarketplacePluginCard";

declare global {
  var IS_REACT_ACT_ENVIRONMENT: boolean | undefined;
}

function makePlugin(overrides: Partial<MarketplacePluginItem>): MarketplacePluginItem {
  return {
    id: `${overrides.name ?? "plugin"}@${overrides.marketplace ?? "mkt"}`,
    name: overrides.name ?? "plugin",
    marketplace: overrides.marketplace ?? "mkt",
    installed: overrides.installed ?? false,
    ...overrides,
  };
}

describe("MarketplacePluginCard", () => {
  let container: HTMLDivElement;
  let root: ReactDOM.Root;

  beforeEach(() => {
    globalThis.IS_REACT_ACT_ENVIRONMENT = true;
    container = document.createElement("div");
    document.body.appendChild(container);
    root = ReactDOM.createRoot(container);
    useUiPreferencesStore.setState({
      locale: "en-US",
      view: "marketplace",
      lastProjectId: undefined,
      composerApprovalPolicy: "approval",
    });
  });

  afterEach(() => {
    act(() => {
      root.unmount();
    });
    container.remove();
    vi.restoreAllMocks();
  });

  it("shows an authorize action for installed plugins with MCP servers", async () => {
    const onAuthorize = vi.fn();

    await act(async () => {
      root.render(
        <MarketplacePluginCard
          plugin={makePlugin({
            name: "figma",
            marketplace: "claude-plugins-official",
            installed: true,
            enabled: true,
            mcpServers: ["figma"],
          })}
          operation={null}
          operationError={null}
          onInstall={() => {}}
          onUninstall={() => {}}
          onSetEnabled={() => {}}
          onAuthorize={onAuthorize}
        />,
      );
    });

    const authorizeButton = Array.from(container.querySelectorAll("button")).find(
      (button) => button.textContent?.includes("Authorize"),
    ) as HTMLButtonElement | undefined;

    expect(authorizeButton).toBeDefined();

    await act(async () => {
      authorizeButton?.click();
    });

    expect(onAuthorize).toHaveBeenCalledWith("figma@claude-plugins-official", "figma");
  });
});
