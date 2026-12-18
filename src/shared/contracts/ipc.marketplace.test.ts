import { describe, expect, it } from "vitest";
import type {
  MarketplacePluginItem,
  ListMarketplacesResult,
  UninstallMarketplacePluginInput,
} from "./ipc";

describe("marketplace contract types", () => {
  it("accepts valid plugin item", () => {
    const item: MarketplacePluginItem = {
      id: "foo@bar",
      name: "foo",
      marketplace: "bar",
      installed: true,
      enabled: true,
    };
    expect(item.id).toBe("foo@bar");
  });

  it("accepts ok marketplaces result", () => {
    const result: ListMarketplacesResult = {
      ok: true,
      marketplaces: [{ name: "bar", sourceType: "github", sourceUri: "owner/repo" }],
    };
    expect(result.ok).toBe(true);
  });

  it("accepts uninstall input with only pluginId", () => {
    const input: UninstallMarketplacePluginInput = { pluginId: "foo@bar" };
    expect(input.pluginId).toBe("foo@bar");
  });

  it("accepts uninstall input with projectPath", () => {
    const input: UninstallMarketplacePluginInput = {
      pluginId: "foo@bar",
      projectPath: "/tmp/project",
    };
    expect(input.projectPath).toBe("/tmp/project");
  });
});
