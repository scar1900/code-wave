import { spawn } from "node:child_process";
import { existsSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { app } from "electron";
import {
  getMacOsPathWithLocalBin,
  resolveBunExecutable,
} from "@main/platform/path-env";
import { buildSidecarEnv } from "@main/platform/proxy-settings";
import type { SupportedProvider } from "@shared/types/provider";

const OPENAI_CODEX_PROVIDER: SupportedProvider = "openai-codex";

type ProviderOAuthStatusResponse =
  | {
      ok: true;
      hasOAuth: boolean;
    }
  | {
      ok: false;
      error: string;
    };

/**
 * 查询 provider 是否已有持久化 OAuth 凭据（openai-codex 的凭据由 SDK
 * AuthStorage 持久化，不在 keychain）。只对 openai-codex 走 sidecar
 * AuthStorage 查询；其他 provider 一律视为未授权。任何失败（helper 缺失、
 * 子进程错误、无效输出）都安全降级为 false，不阻塞设置页。
 */
export async function hasOAuthCredential(
  provider: SupportedProvider,
): Promise<boolean> {
  if (provider !== OPENAI_CODEX_PROVIDER) {
    return false;
  }
  try {
    const response = await queryAuthStorageHasOAuth();
    return response.ok ? response.hasOAuth : false;
  } catch {
    return false;
  }
}

async function queryAuthStorageHasOAuth(): Promise<ProviderOAuthStatusResponse> {
  const helperPath = getProviderAuthStatusHelperPath();
  const helperEnv = await buildSidecarEnv(process.env);

  return await new Promise<ProviderOAuthStatusResponse>((resolve) => {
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
      resolve({ ok: false, error: error.message });
    });

    child.once("exit", (code) => {
      const responseLine = stdout
        .trim()
        .split("\n")
        .map((line) => line.trim())
        .filter(Boolean)
        .at(-1);

      if (!responseLine) {
        const detail =
          stderr.trim() || `bun helper exited with code ${code ?? "unknown"}`;
        resolve({
          ok: false,
          error: `Provider OAuth status helper produced no output: ${detail}`,
        });
        return;
      }

      let response: ProviderOAuthStatusResponse;
      try {
        response = JSON.parse(responseLine) as ProviderOAuthStatusResponse;
      } catch {
        resolve({
          ok: false,
          error: "Provider OAuth status helper returned invalid JSON",
        });
        return;
      }

      resolve(response);
    });

    child.stdin.end();
  });
}

function getProviderAuthStatusHelperPath(): string {
  const candidates = [
    fileURLToPath(
      new URL("../../sidecar/provider-auth-status.js", import.meta.url),
    ),
    fileURLToPath(
      new URL("../sidecar/provider-auth-status.js", import.meta.url),
    ),
    fileURLToPath(new URL("./sidecar/provider-auth-status.js", import.meta.url)),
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
