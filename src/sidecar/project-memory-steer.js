import * as fs from "node:fs";
import * as os from "node:os";
import * as path from "node:path";

const MEMORY_FILES = [
  ["architecture.md", "architecture"],
  ["product.md", "product"],
  ["style.md", "style"],
];

/** 单份记忆文件进入首轮约束时的上限，避免一条隐藏消息吃掉整窗上下文。 */
export const PROJECT_MEMORY_FILE_CHAR_LIMIT = 8000;

function limitBankName(name) {
  if (name.length <= 64) return name;
  const hash = Bun.hash(name).toString(36);
  const prefixLength = Math.max(1, 63 - hash.length);
  const prefix = name.slice(0, prefixLength).replace(/-+$/g, "") || "bank";
  return `${prefix}-${hash}`;
}

function sanitizeBankName(value) {
  const raw = value?.trim();
  if (!raw) return undefined;
  const sanitized = raw.replace(/[^a-zA-Z0-9_-]+/g, "-").replace(/^-+|-+$/g, "");
  return sanitized ? limitBankName(sanitized) : undefined;
}

/**
 * Sharpshooter 银行 id：`path.resolve(cwd)` 的 basename 加 `Bun.hash`。
 * 与 SDK `projectBankSegment` 一致，不走 git 根、也不 realpath。
 *
 * @param {string} cwd
 * @param {string} [digest] 测试注入的哈希；缺省时用 Bun.hash。
 */
export function sharpshooterBankId(cwd, digest) {
  const projectRoot = path.resolve(cwd || ".");
  const project = sanitizeBankName(path.basename(projectRoot)) ?? "default";
  const hash = digest ?? Bun.hash(projectRoot).toString(36);
  return limitBankName(`${project}-${hash}`);
}

/**
 * @param {NodeJS.ProcessEnv} [env]
 * @param {(target: string) => boolean} [existsSync]
 */
export function projectMemoryRoot(env = process.env, existsSync = fs.existsSync) {
  const xdg = env.XDG_STATE_HOME;
  if (xdg && existsSync(path.join(xdg, "omp"))) {
    return path.join(xdg, "omp", "memories", "sharpshooter");
  }
  const home = env.HOME || os.homedir();
  return path.join(home, ".omp", "agent", "memories", "sharpshooter");
}

export function sharpshooterBankDir(cwd, env = process.env, existsSync = fs.existsSync, digest) {
  return path.join(projectMemoryRoot(env, existsSync), sharpshooterBankId(cwd, digest));
}

/** @param {string} text */
export function truncateMemoryFile(text) {
  const trimmed = text.trim();
  if (trimmed.length <= PROJECT_MEMORY_FILE_CHAR_LIMIT) return trimmed;
  return `${trimmed.slice(0, PROJECT_MEMORY_FILE_CHAR_LIMIT).trimEnd()}…`;
}

/**
 * @param {Record<string, string | undefined>} files 文件名到正文
 * @returns {string | null}
 */
export function renderProjectDecisionMemorySteer(files) {
  const sections = [];
  for (const [filename, heading] of MEMORY_FILES) {
    const body = truncateMemoryFile(files[filename] ?? "");
    if (!body) continue;
    sections.push(`## ${heading}\n\n${body}`);
  }
  if (sections.length === 0) return null;
  return `<project-decision-memory priority="CRITICAL">
这些是本项目的既定决策。本会话必须遵守。只有用户在当前消息里明确改口才可以违反。不要把它们当成背景介绍。

${sections.join("\n\n")}
</project-decision-memory>`;
}

/**
 * 读取当前项目的三份决策记忆。都为空时返回 null。
 *
 * @param {string} cwd
 * @param {{ bankDir?: string, env?: NodeJS.ProcessEnv, existsSync?: (target: string) => boolean }} [options]
 * @returns {Promise<string | null>}
 */
export async function readProjectDecisionMemory(cwd, options = {}) {
  const bankDir = options.bankDir ?? sharpshooterBankDir(cwd, options.env, options.existsSync);
  /** @type {Record<string, string>} */
  const files = {};
  for (const [filename] of MEMORY_FILES) {
    try {
      files[filename] = await fs.promises.readFile(path.join(bankDir, filename), "utf8");
    } catch {
      files[filename] = "";
    }
  }
  return renderProjectDecisionMemorySteer(files);
}
