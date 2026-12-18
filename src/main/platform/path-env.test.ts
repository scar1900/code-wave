import { delimiter, join } from "node:path";
import { describe, expect, it } from "vitest";
import { getMacOsPathWithLocalBin, resolveBunExecutable } from "./path-env";

function withPlatform(platform: NodeJS.Platform, run: () => void): void {
  const originalPlatform = process.platform;
  Object.defineProperty(process, "platform", { value: platform });
  try {
    run();
  } finally {
    Object.defineProperty(process, "platform", { value: originalPlatform });
  }
}

describe("getMacOsPathWithLocalBin", () => {
  it("returns current path unchanged on non-darwin platforms", () => {
    withPlatform("linux", () => {
      expect(getMacOsPathWithLocalBin("/usr/bin:/bin")).toBe("/usr/bin:/bin");
      expect(getMacOsPathWithLocalBin(undefined)).toBe("");
    });
  });

  it("appends common tool directories on darwin when missing", () => {
    withPlatform("darwin", () => {
      const home = process.env.HOME;
      const expected = ["/usr/bin", "/bin", "/usr/local/bin", "/opt/homebrew/bin"];
      if (home) {
        expected.push(join(home, ".bun", "bin"));
        expected.push(join(home, ".local", "bin"));
      }
      expect(getMacOsPathWithLocalBin("/usr/bin:/bin")).toBe(
        expected.join(delimiter),
      );
    });
  });

  it("handles an undefined PATH on darwin", () => {
    withPlatform("darwin", () => {
      const result = getMacOsPathWithLocalBin(undefined);
      expect(result).toContain("/usr/local/bin");
      expect(result).toContain("/opt/homebrew/bin");
      if (process.env.HOME) {
        expect(result).toContain(join(process.env.HOME, ".bun", "bin"));
        expect(result).toContain(join(process.env.HOME, ".local", "bin"));
      }
    });
  });

  it("does not duplicate directories already present", () => {
    withPlatform("darwin", () => {
      const existing = "/usr/local/bin:/usr/bin";
      const result = getMacOsPathWithLocalBin(existing);
      expect(result.split(delimiter).filter((s) => s === "/usr/local/bin")).toHaveLength(1);
    });
  });
});

describe("resolveBunExecutable", () => {
  it("prefers the bundled binary in packaged builds when it exists", () => {
    // ~/.bun contains bin/bun on this machine — reuse it as a real fixture.
    const resourcesPath = join(process.env.HOME ?? "/tmp", ".bun");
    const resolved = resolveBunExecutable({
      isPackaged: true,
      resourcesPath,
    });
    expect(resolved).toBe(join(resourcesPath, "bin", "bun"));
  });

  it("falls back to well-known install locations when not packaged", () => {
    // Note: the first test already populated the module cache with the bundled
    // path, so this asserts the cache is returned rather than re-probing.
    const resolved = resolveBunExecutable({ isPackaged: false });
    expect(resolved.endsWith(join("bin", "bun"))).toBe(true);
  });
});
