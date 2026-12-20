import { spawn } from "node:child_process";
import { existsSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { app } from "electron";
import {
  getMacOsPathWithLocalBin,
  resolveBunExecutable,
} from "@main/platform/path-env";
import { buildSidecarEnv } from "@main/platform/proxy-settings";
import type {
  ProviderModelOption,
  SupportedProvider,
} from "@shared/types/provider";

export type DiscoverProviderModelsInput = {
  provider: SupportedProvider;
  /** OAuth 供应商（openai-codex）无需 API key。 */
  apiKey?: string;
  baseUrl: string;
};

type DiscoverProviderModelsResponse =
  | {
      ok: true;
      models: ProviderModelOption[];
    }
  | {
      ok: false;
      error: string;
    };

export async function discoverProviderModels(
  input: DiscoverProviderModelsInput,
): Promise<ProviderModelOption[]> {
  const helperPath = getProviderModelsHelperPath();
  const helperEnv = await buildSidecarEnv(process.env);

  return await new Promise<ProviderModelOption[]>((resolve, reject) => {
    const bunExecutable = resolveBunExecutable({
      isPackaged: app.isPackaged,
      resourcesPath: process.resourcesPath,
    });
    const child = spawn(bunExecutable, [helperPath], {
      cwd: process.cwd(),
      stdio: ["pipe", "pipe", "pipe"],
      env: {
        ...helperEnv,
        PATH: getMacOsPathWithLocalBin(process.env.PATH),
        CODEWAVE_RESOURCES_PATH:
          process.env.CODEWAVE_RESOURCES_PATH ?? process.resourcesPath,
      },
    });

    let stdout = "";
    let stderr = "";

    child.stdout.on("data", (chunk) => {
      stdout += chunk.toString();
    });

    child.stderr.on("data", (chunk) => {
      stderr += chunk.toString();
    });

    child.once("error", (error) => {
      reject(error);
    });

    child.once("exit", (code) => {
      const responseLine = stdout
        .trim()
        .split("\n")
        .map((line) => line.trim())
        .filter(Boolean)
        .at(-1);

      if (!responseLine) {
        const detail = stderr.trim() || `bun helper exited with code ${code ?? "unknown"}`;
        reject(new Error(`Provider model discovery produced no output: ${detail}`));
        return;
      }

      let response: DiscoverProviderModelsResponse;
      try {
        response = JSON.parse(responseLine) as DiscoverProviderModelsResponse;
      } catch (error) {
        reject(
          new Error(
            `Provider model discovery returned invalid JSON: ${
              error instanceof Error ? error.message : String(error)
            }`,
          ),
        );
        return;
      }

      if (!response.ok) {
        reject(new Error(response.error));
        return;
      }

      resolve(response.models);
    });

    child.stdin.write(`${JSON.stringify(input)}\n`);
    child.stdin.end();
  });
}

function getProviderModelsHelperPath(): string {
  const candidates = [
    fileURLToPath(new URL("../../sidecar/provider-models.js", import.meta.url)),
    fileURLToPath(new URL("../sidecar/provider-models.js", import.meta.url)),
    fileURLToPath(new URL("./sidecar/provider-models.js", import.meta.url)),
  ].map(rewriteAsarPathToUnpacked);

  for (const candidate of candidates) {
    if (existsSync(candidate)) {
      return candidate;
    }
  }

  return candidates[0];
}

/**
 * In packaged builds the main-process bundle lives inside app.asar, so
 * import.meta.url resolves the helper to an asar-internal path. `existsSync`
 * is patched by Electron to see asar contents, but bun is a separate binary
 * that cannot read inside the archive. electron-builder asarUnpack already
 * extracts dist-electron/main/sidecar/**, so rewrite the path to the
 * unpacked mirror. No-op for paths that do not contain app.asar.
 */
function rewriteAsarPathToUnpacked(candidate: string): string {
  const marker = "/app.asar/";
  const idx = candidate.indexOf(marker);
  if (idx === -1) return candidate;
  return `${candidate.slice(0, idx)}/app.asar.unpacked/${candidate.slice(idx + marker.length)}`;
}
