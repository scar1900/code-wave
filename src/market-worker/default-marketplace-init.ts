type DefaultMarketplaceInitResult = {
  defaultMarketplaceName: string | null;
  initError: string | null;
};

type CreateDefaultMarketplaceInitializerOptions = {
  registryPath: string;
  defaultMarketplaceSource: string;
  pathExists: (path: string) => boolean;
  addMarketplace: (source: string) => Promise<{ name: string }>;
  logError: (detail: string) => void;
};

export function createDefaultMarketplaceInitializer({
  registryPath,
  defaultMarketplaceSource,
  pathExists,
  addMarketplace,
  logError,
}: CreateDefaultMarketplaceInitializerOptions) {
  let initialized = false;
  let initializationPromise: Promise<DefaultMarketplaceInitResult> | null = null;
  let defaultMarketplaceName: string | null = null;
  let initError: string | null = null;

  async function ensureInitialized(): Promise<DefaultMarketplaceInitResult> {
    if (initialized) {
      return { defaultMarketplaceName, initError };
    }

    if (initializationPromise) {
      return initializationPromise;
    }

    initializationPromise = (async () => {
      if (!pathExists(registryPath)) {
        try {
          const entry = await addMarketplace(defaultMarketplaceSource);
          defaultMarketplaceName = entry.name;
          initError = null;
        } catch (error) {
          initError = error instanceof Error ? error.message : String(error);
          logError(initError);
        }
      }

      initialized = true;
      return { defaultMarketplaceName, initError };
    })();

    try {
      return await initializationPromise;
    } finally {
      initializationPromise = null;
    }
  }

  function getState(): DefaultMarketplaceInitResult {
    return { defaultMarketplaceName, initError };
  }

  return {
    ensureInitialized,
    getState,
  };
}
