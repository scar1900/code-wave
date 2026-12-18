import { describe, expect, it, vi } from "vitest";
import { createDefaultMarketplaceInitializer } from "./default-marketplace-init";

describe("createDefaultMarketplaceInitializer", () => {
  it("serializes concurrent initialization so default marketplace is added once", async () => {
    const addMarketplace = vi.fn(async () => {
      await new Promise((resolve) => setTimeout(resolve, 10));
      return { name: "official" };
    });

    const initializer = createDefaultMarketplaceInitializer({
      registryPath: "/tmp/marketplaces.json",
      defaultMarketplaceSource: "anthropics/claude-plugins-official",
      pathExists: () => false,
      addMarketplace,
      logError: () => {},
    });

    const [first, second, third] = await Promise.all([
      initializer.ensureInitialized(),
      initializer.ensureInitialized(),
      initializer.ensureInitialized(),
    ]);

    expect(addMarketplace).toHaveBeenCalledTimes(1);
    expect(first).toEqual({ defaultMarketplaceName: "official", initError: null });
    expect(second).toEqual(first);
    expect(third).toEqual(first);
  });
});
