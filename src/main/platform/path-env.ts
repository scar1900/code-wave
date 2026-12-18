import { existsSync } from "node:fs";
import { delimiter, join } from "node:path";

/**
 * Returns a PATH that includes common tool-install locations on macOS.
 *
 * GUI-launched Electron apps inherit a minimal launchd PATH that usually omits
 * /usr/local/bin, /opt/homebrew/bin, ~/.bun/bin, and ~/.local/bin, which breaks
 * tools installed by Homebrew, bun, uv, or manual copy. This helper is used when
 * spawning child processes so they get the same PATH conventions a normal
 * terminal session would have.
 */
export function getMacOsPathWithLocalBin(currentPath: string | undefined): string {
  if (process.platform !== "darwin") return currentPath ?? "";
  const segments = (currentPath ?? "").split(delimiter).filter(Boolean);
  const home = process.env.HOME;
  for (const extra of [
    "/usr/local/bin",
    "/opt/homebrew/bin",
    ...(home ? [join(home, ".bun", "bin")] : []),
    ...(home ? [join(home, ".local", "bin")] : []),
  ]) {
    if (!segments.includes(extra)) {
      segments.push(extra);
    }
  }
  return segments.join(delimiter);
}

let cachedBunExecutable: string | null | undefined;

/**
 * Resolves the bun executable for child processes.
 *
 * Resolution order:
 * 1. Packaged builds (or explicit options) probe `<resources>/bin/bun` — the
 *    binary electron-builder copies from build/bin via extraResources.
 * 2. CODEWAVE_RESOURCES_PATH (set by the main process when spawning the
 *    sidecar) — used when the caller can't import electron's `app`.
 * 3. Well-known install locations (bun's default ~/.bun/bin, Homebrew).
 * 4. Bare "bun" as a PATH fallback.
 *
 * The result is cached because spawn sites call this per process launch.
 */
export function resolveBunExecutable(options?: {
  isPackaged?: boolean;
  resourcesPath?: string;
}): string {
  if (cachedBunExecutable !== undefined && cachedBunExecutable !== null) {
    return cachedBunExecutable;
  }

  const resourcesPath =
    options?.resourcesPath ?? process.env.CODEWAVE_RESOURCES_PATH;
  if ((options?.isPackaged ?? resourcesPath !== undefined) && resourcesPath) {
    const bundled = join(resourcesPath, "bin", "bun");
    if (existsSync(bundled)) {
      cachedBunExecutable = bundled;
      return bundled;
    }
  }

  const home = process.env.HOME;
  const candidates = [
    home ? join(home, ".bun", "bin", "bun") : null,
    "/opt/homebrew/bin/bun",
    "/usr/local/bin/bun",
  ];
  for (const candidate of candidates) {
    if (candidate && existsSync(candidate)) {
      cachedBunExecutable = candidate;
      return candidate;
    }
  }

  cachedBunExecutable = null;
  return "bun";
}
