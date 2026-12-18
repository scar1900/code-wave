// Mock Bun global for tests (SDK uses Bun.env)
if (typeof globalThis.Bun === "undefined") {
  (globalThis as any).Bun = {
    env: process.env,
    Glob: class {
      constructor(private pattern: string) {}
      scanSync(dir: string): string[] {
        const fs = require("node:fs");
        try {
          const files = fs.readdirSync(dir);
          const regex = new RegExp("^" + this.pattern.replace(/\*/g, ".*") + "$");
          return files.filter((f: string) => regex.test(f));
        } catch {
          return [];
        }
      }
      async *scan(dir: string): AsyncGenerator<string> {
        const files = this.scanSync(dir);
        for (const file of files) {
          yield file;
        }
      }
    },
  };
}

// Mock "bun" module (SDK imports YAML from "bun")
vi.mock("bun", () => ({
  YAML: {
    parse: (text: string) => {
      const result: any = {};
      const lines = text.split("\n");
      for (const line of lines) {
        const match = line.match(/^(\w+):\s*(.+)$/);
        if (match) {
          result[match[1]] = match[2].trim();
        }
      }
      return result;
    },
    stringify: (obj: any) => {
      return Object.entries(obj)
        .map(([key, value]) => `${key}: ${value}`)
        .join("\n");
    },
  },
}));

// Mock mermaid for jsdom tests (mermaid requires browser APIs not in jsdom)
vi.mock("mermaid", () => ({
  default: {
    initialize: vi.fn(),
    render: vi.fn(async (id: string, code: string) => {
      if (!code || code === "INVALID SYNTAX") {
        throw new Error("Syntax error");
      }
      await new Promise((resolve) => setTimeout(resolve, 50));
      return { svg: `<svg id="${id}"><text>diagram</text></svg>` };
    }),
  },
}));

// Mock native module (SDK loads native bindings at import time)
vi.mock("@oh-my-pi/pi-natives", () => ({
  loadNative: () => ({}),
  MacAppearanceObserver: undefined,
  MacOSPowerAssertion: undefined,
  Process: undefined,
  PtySession: undefined,
  Shell: undefined,
  __ompInstallTokioRuntime: undefined,
  __piNativesV16_2_5: undefined,
  applyBashFixups: undefined,
  astEdit: undefined,
  astGrep: undefined,
}));

// Mock window.matchMedia for jsdom tests (theme-store reads prefers-color-scheme at module load)
if (typeof window !== "undefined" && typeof window.matchMedia !== "function") {
  Object.defineProperty(window, "matchMedia", {
    writable: true,
    value: vi.fn().mockImplementation((query: string) => ({
      matches: false,
      media: query,
      onchange: null,
      addListener: vi.fn(),
      removeListener: vi.fn(),
      addEventListener: vi.fn(),
      removeEventListener: vi.fn(),
      dispatchEvent: vi.fn(),
    })),
  });
}

// Mock IntersectionObserver for jsdom tests (ProjectRail's sidebar-head sentinel)
if (typeof globalThis.IntersectionObserver === "undefined") {
  class IntersectionObserverMock {
    readonly root: Element | null = null;
    readonly rootMargin: string = "";
    readonly thresholds: ReadonlyArray<number> = [];
    private readonly callback: IntersectionObserverCallback;
    constructor(callback: IntersectionObserverCallback) {
      this.callback = callback;
    }
    observe(): void {}
    unobserve(): void {}
    disconnect(): void {}
    takeRecords(): IntersectionObserverEntry[] {
      return [];
    }
  }
  Object.defineProperty(globalThis, "IntersectionObserver", {
    writable: true,
    value: IntersectionObserverMock,
  });
}
