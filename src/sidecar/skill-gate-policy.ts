import { readFile } from "node:fs/promises";
import * as path from "node:path";
import { parseFrontmatter } from "@oh-my-pi/pi-utils";
import type { Skill } from "@oh-my-pi/pi-coding-agent";
import type {
  SkillGateDenyCode,
  SkillGateOrigin,
  SkillGatePhase,
} from "@shared/contracts/ipc";

export type { SkillGateDenyCode, SkillGateOrigin, SkillGatePhase };

/** 单个技能的本地元数据描述，与 SDK Skill 解耦。 */
export type SkillDescriptor = {
  name: string;
  description: string;
  whenToUse: string | undefined;
  filePath: string;
  source: string;
  alwaysApply: boolean;
};

/** 被声明为阻塞性前置条件的技能。 */
export type RequiredSkill = {
  name: string;
  origin: SkillGateOrigin;
  instructionPath?: string;
};

/** 当前 loop 中技能已被加载并哈希取证的证据。 */
export type LoadedSkillEvidence = {
  skillName: string;
  contentHash: string;
  sessionId: string;
  loopId: string;
  sourcePath: string;
};

/** 技能门禁决策结果。 */
export type SkillGateDecision =
  | { allow: true }
  | {
      allow: false;
      code: SkillGateDenyCode;
      required: Array<{ name: string; reason: string }>;
      remediation: "call-skill-tool";
    };

const SKILL_URI_RE = /skill:\/\/(?<name>[A-Za-z0-9_.-]+)/g;

const BLOCKING_KEYWORDS = [
  "MUST",
  "REQUIRED",
  "BLOCKING REQUIREMENT",
  "必须",
  "强制",
  "不可跳过",
];

/** 单条清单条目的最大字符数，超出则截断（含省略号）。仿 Claude Code 的 250 字符上限，
 * 避免长 description 挤占清单预算、稀释模型的匹配信号。 */
const MAX_LISTING_ENTRY_CHARS = 250;

/** 清单整体的最大字符数（不含外层 <available-skills> 包裹标签与固定指令文本）。
 * 固定预算而非按上下文窗口百分比计算——code-wave 未在此层暴露 contextWindowTokens，
 * 8000 字符对应 Claude Code DEFAULT_CHAR_BUDGET 的量级（1% × 200k tokens × 4 chars/token）。 */
const MAX_LISTING_TOTAL_CHARS = 8_000;

const BOOTSTRAP_TOOLS: Record<string, true> = {
  skill: true,
  read: true,
  grep: true,
  glob: true,
  ast_grep: true,
  lsp: true,
  mcp__codegraph_explore: true,
  mcp__codegraph_node: true,
  mcp__codegraph_search: true,
  todo: true,
  ask: true,
  resolve: true,
  job: true,
  irc: true,
};

/**
 * Plan Mode 下的豁免工具白名单，比全局 BOOTSTRAP_TOOLS 更小。
 * Plan Mode 本身不允许 edit/write 业务代码，模型主要依赖 read/grep/task 等探索工具——
 * 若这些工具也豁免门禁，Plan Mode 全程永远不会触发 required skill 拦截。
 * 因此仅保留 skill（加载技能本身）、ask（澄清问题）、resolve（提交/驳回计划）三个豁免。
 */
const PLAN_MODE_BOOTSTRAP_TOOLS: Record<string, true> = {
  skill: true,
  ask: true,
  resolve: true,
};

type MarkdownSegment = { heading: string; text: string };

/**
 * 安全解析 frontmatter：优先使用 @oh-my-pi/pi-utils 的 parseFrontmatter，
 * 在 Node 环境下若其依赖 Bun.YAML 失败，则降级到极简 key: value 解析器。
 */
function parseFrontmatterSafe(
  content: string,
): { frontmatter: Record<string, unknown>; body: string } {
  try {
    // 使用 fatal 级别，使 YAML 解析失败时抛出异常，从而降级到自带解析器。
    // 默认 warn 级别会在内部 fallback 到简单正则，导致布尔值被解析为字符串。
    return parseFrontmatter(content, { level: "fatal" });
  } catch {
    return parseSimpleFrontmatter(content);
  }
}

/** 极简 frontmatter 解析器，仅处理简单的 key: value 形态。 */
function parseSimpleFrontmatter(
  content: string,
): { frontmatter: Record<string, unknown>; body: string } {
  const normalized = content.replace(/\r\n?/g, "\n");
  if (!normalized.startsWith("---")) {
    return { frontmatter: {}, body: normalized };
  }

  const endIndex = normalized.indexOf("\n---", 3);
  if (endIndex === -1) {
    return { frontmatter: {}, body: normalized };
  }

  const metadata = normalized.slice(4, endIndex);
  const body = normalized.slice(endIndex + 4).trim();
  const frontmatter: Record<string, unknown> = {};

  for (const line of metadata.split("\n")) {
    const match = line.match(/^([\w-]+):\s*(.*)$/);
    if (match) {
      const [, key, rawValue] = match;
      frontmatter[key] = parseScalar(rawValue.trim());
    }
  }

  return { frontmatter, body };
}

function parseScalar(value: string): unknown {
  if (value === "true" || value === "yes") return true;
  if (value === "false" || value === "no") return false;
  if (/^-?\d+$/.test(value)) return Number(value);
  if (/^-?\d+\.\d+$/.test(value)) return Number(value);
  return value;
}

/** 将 Markdown 按标题拆分成若干段，每段保留标题行。 */
function splitMarkdownSegments(content: string): MarkdownSegment[] {
  const normalized = content.replace(/\r\n?/g, "\n");
  const segments: MarkdownSegment[] = [];
  const lines = normalized.split("\n");
  let currentHeading = "";
  const currentLines: string[] = [];

  for (const line of lines) {
    const headingMatch = line.match(/^(#{1,6}\s+.+)$/);
    if (headingMatch) {
      if (currentLines.length > 0) {
        segments.push({
          heading: currentHeading,
          text: currentLines.join("\n"),
        });
      }
      currentHeading = headingMatch[1];
      currentLines.length = 0;
      currentLines.push(line);
    } else {
      currentLines.push(line);
    }
  }

  if (currentLines.length > 0) {
    segments.push({ heading: currentHeading, text: currentLines.join("\n") });
  }

  return segments;
}

/** 提取匹配点周围的上下文：标题、所在行、所在句子。 */
function extractContext(segment: MarkdownSegment, matchIndex: number): string {
  const text = segment.text;
  const lineStart = text.lastIndexOf("\n", matchIndex) + 1;
  const lineEnd = text.indexOf("\n", matchIndex);
  const line = text.slice(
    lineStart,
    lineEnd === -1 ? text.length : lineEnd,
  );
  const sentence = extractSentence(text, matchIndex);
  return `${segment.heading}\n${line}\n${sentence}`;
}

function extractSentence(text: string, index: number): string {
  const terminators = /[.!?。！？]\s+/g;
  let start = 0;
  let end = text.length;

  terminators.lastIndex = 0;
  while (terminators.exec(text)) {
    const pos = terminators.lastIndex;
    if (pos <= index) {
      start = pos;
    } else if (pos > index && end === text.length) {
      end = pos;
      break;
    }
  }

  return text.slice(start, end).trim();
}

function isBlocking(context: string): boolean {
  const lower = context.toLowerCase();
  return BLOCKING_KEYWORDS.some((keyword) => lower.includes(keyword.toLowerCase()));
}

/**
 * 从 SDK Skill 数组构建本地 SkillDescriptor 数组。
 * 单独读取每个 SKILL.md 的 frontmatter，仅当 `alwaysApply === true` 时启用始终应用。
 */
export async function toSkillDescriptors(
  skills: readonly Skill[],
): Promise<{ descriptors: SkillDescriptor[]; warnings: string[] }> {
  const descriptors: SkillDescriptor[] = [];
  const warnings: string[] = [];

  for (const skill of skills) {
    const filePath =
      skill.filePath ??
      (skill as unknown as { path?: string }).path ??
      "";

    const descriptor: SkillDescriptor = {
      name: skill.name,
      description: skill.description,
      whenToUse: undefined,
      filePath,
      source: skill.source,
      alwaysApply: false,
    };

    if (filePath) {
      try {
        const content = await readFile(filePath, "utf8");
        const { frontmatter } = parseFrontmatterSafe(content);
        // 真实 YAML 解析返回 boolean true；pi-utils 降级解析器返回字符串 "true"，
        // 两者均代表 alwaysApply 语义。
        const rawAlwaysApply = frontmatter.alwaysApply;
        descriptor.alwaysApply = rawAlwaysApply === true || rawAlwaysApply === "true";
        const rawWhenToUse = frontmatter.whenToUse ?? frontmatter.when_to_use;
        descriptor.whenToUse =
          typeof rawWhenToUse === "string" && rawWhenToUse.trim().length > 0
            ? rawWhenToUse.trim()
            : undefined;
      } catch (error) {
        const message = error instanceof Error ? error.message : String(error);
        warnings.push(
          `Failed to read skill metadata for ${skill.name}: ${message}`,
        );
      }
    }

    descriptors.push(descriptor);
  }

  return { descriptors, warnings };
}

/**
 * 从项目上下文文件中提取阻塞性 skill:// 引用。
 * 仅处理文件名为 agents.md 的文件；只有引用所在段落标题、所在行或所在句子包含阻塞性关键词时，
 * 才将该 skill 标记为项目指令要求的 RequiredSkill。
 */
export function extractRequiredSkillReferences(
  contextFiles: Array<{ path: string; content: string; depth?: number }>,
  descriptors: readonly SkillDescriptor[],
): RequiredSkill[] {
  const descriptorNames = new Set(descriptors.map((d) => d.name));
  const required: RequiredSkill[] = [];
  const seen = new Set<string>();

  for (const file of contextFiles) {
    if (path.basename(file.path).toLowerCase() !== "agents.md") continue;

    const segments = splitMarkdownSegments(file.content);
    for (const segment of segments) {
      for (const match of segment.text.matchAll(SKILL_URI_RE)) {
        const name = match.groups?.name;
        if (!name || !descriptorNames.has(name) || seen.has(name)) continue;

        const context = extractContext(segment, match.index ?? 0);
        if (!isBlocking(context)) continue;

        required.push({
          name,
          origin: "project-instruction",
          instructionPath: file.path,
        });
        seen.add(name);
      }
    }
  }

  return required;
}

/**
 * 合并 alwaysApply 技能与项目指令引用，按 descriptor 顺序去重。
 * 始终应用技能排在前面；若同一技能同时被项目指令要求，最终 origin 为 project-instruction。
 * 对于项目指令中引用但本地不可用的 skill，返回 SKILL_MISSING 警告候选。
 */
export function resolveRequiredSkills(
  descriptors: readonly SkillDescriptor[],
  contextFiles: Array<{ path: string; content: string; depth?: number }>,
): {
  required: RequiredSkill[];
  warnings: Array<{ name: string; reason: "SKILL_MISSING"; referencedFrom: string }>;
} {
  const required: RequiredSkill[] = [];
  const seen = new Set<string>();

  // 1. 始终应用技能按 descriptor 顺序入列
  for (const descriptor of descriptors) {
    if (descriptor.alwaysApply) {
      required.push({ name: descriptor.name, origin: "always-apply" });
      seen.add(descriptor.name);
    }
  }

  // 2. 收集所有 agents.md 中的阻塞性 skill:// 引用，并区分已知/未知
  const descriptorNames = new Set(descriptors.map((d) => d.name));
  const warnings: Array<{ name: string; reason: "SKILL_MISSING"; referencedFrom: string }> = [];
  const blockingRefs: Array<{ name: string; instructionPath: string }> = [];
  const warnedNames = new Set<string>();

  for (const file of contextFiles) {
    if (path.basename(file.path).toLowerCase() !== "agents.md") continue;

    const segments = splitMarkdownSegments(file.content);
    for (const segment of segments) {
      for (const match of segment.text.matchAll(SKILL_URI_RE)) {
        const name = match.groups?.name;
        if (!name) continue;

        const context = extractContext(segment, match.index ?? 0);
        if (!isBlocking(context)) continue;

        if (!descriptorNames.has(name)) {
          if (!warnedNames.has(name)) {
            warnings.push({ name, reason: "SKILL_MISSING", referencedFrom: file.path });
            warnedNames.add(name);
          }
          continue;
        }

        blockingRefs.push({ name, instructionPath: file.path });
      }
    }
  }

  // 3. 按文档顺序合并项目指令引用；已存在则升级 origin
  for (const ref of blockingRefs) {
    if (seen.has(ref.name)) {
      const existing = required.find((r) => r.name === ref.name);
      if (existing) {
        existing.origin = "project-instruction";
        existing.instructionPath = ref.instructionPath;
      }
      continue;
    }
    required.push({
      name: ref.name,
      origin: "project-instruction",
      instructionPath: ref.instructionPath,
    });
    seen.add(ref.name);
  }

  return { required, warnings };
}

/**
 * 将工具调用分类为引导类（bootstrap）或副作用类（side-effect）。
 * 引导类工具只读或用于恢复门禁，不会直接修改仓库状态。
 *
 * `isPlanMode` 为 true 时使用更小的 PLAN_MODE_BOOTSTRAP_TOOLS 白名单：
 * Plan Mode 下模型不能用 edit/write 写业务代码，主要依赖 read/grep/task 等探索工具，
 * 若这些也豁免则 Plan Mode 全程不触发 required skill 拦截。
 */
export function classifySkillGateTool(
  toolName: string,
  _input: unknown,
  isPlanMode = false,
): "bootstrap" | "side-effect" {
  if (isPlanMode) {
    return PLAN_MODE_BOOTSTRAP_TOOLS[toolName] === true ? "bootstrap" : "side-effect";
  }
  return BOOTSTRAP_TOOLS[toolName] === true ? "bootstrap" : "side-effect";
}

/**
 * 评估当前工具调用是否满足技能门禁要求。
 *
 * 注意：本函数是纯函数，不重新读取磁盘文件，因此不会主动检测 SKILL.md 是否已过期（STALE）。
 * 过期检测由扩展侧在每次副作用工具前重新哈希并清理证据完成；若证据已清除，
 * 此处会因找不到 evidence 而返回 SKILL_REQUIRED。
 */
export function evaluateSkillGate(input: {
  required: RequiredSkill[];
  available: ReadonlySet<string>;
  loaded: readonly LoadedSkillEvidence[];
  sessionId: string;
  loopId: string;
  tool: { name: string; input: unknown };
  /** 当前是否处于 Plan Mode；为 true 时用更小的豁免白名单。 */
  isPlanMode?: boolean;
}): SkillGateDecision {
  if (input.required.length === 0) return { allow: true };
  if (
    classifySkillGateTool(input.tool.name, input.tool.input, input.isPlanMode) ===
    "bootstrap"
  ) {
    return { allow: true };
  }

  for (const skill of input.required) {
    if (!input.available.has(skill.name)) {
      return {
        allow: false,
        code: "SKILL_MISSING",
        required: [
          {
            name: skill.name,
            reason: `Skill "${skill.name}" is referenced by project instructions but is not available.`,
          },
        ],
        remediation: "call-skill-tool",
      };
    }
  }

  for (const skill of input.required) {
    const evidence = input.loaded.find(
      (e) =>
        e.skillName === skill.name &&
        e.sessionId === input.sessionId &&
        e.loopId === input.loopId,
    );
    if (!evidence) {
      return {
        allow: false,
        code: "SKILL_REQUIRED",
        required: [
          {
            name: skill.name,
            reason: `Skill "${skill.name}" is required before this tool. Call skill({ name: "${skill.name}" }) before retrying this tool.`,
          },
        ],
        remediation: "call-skill-tool",
      };
    }
  }

  return { allow: true };
}

/** 将单个 skill 格式化为清单条目：`- name: description - whenToUse`（whenToUse 缺失时省略该段）。
 * 超过 MAX_LISTING_ENTRY_CHARS 时截断并追加省略号，避免单条描述过长稀释整体清单的匹配信号密度。 */
function formatSkillEntry(descriptor: SkillDescriptor): string {
  const combined = descriptor.whenToUse
    ? `${descriptor.description} - ${descriptor.whenToUse}`
    : descriptor.description;
  const truncated =
    combined.length > MAX_LISTING_ENTRY_CHARS
      ? `${combined.slice(0, MAX_LISTING_ENTRY_CHARS - 1)}…`
      : combined;
  return `- ${descriptor.name}: ${truncated}`;
}

/**
 * 构造每轮可见的可用 skill 清单提醒，借鉴 Claude Code 的每轮系统提醒机制
 * （不依赖 AGENTS.md 是否写了强制引用，默认就积极提示模型调用匹配 skill）。
 *
 * 每条目格式为 `name: description - whenToUse`，单条截断至 MAX_LISTING_ENTRY_CHARS，
 * 整份清单裁剪至 MAX_LISTING_TOTAL_CHARS 以内——超出预算时按 descriptor 原有顺序
 * 从尾部丢弃整条目（不做局部截断，避免产出信息不完整的半条目）。
 *
 * 返回 null 表示当前没有可用 skill，不应发送空提醒。
 */
export function buildSkillListingReminder(
  descriptors: readonly SkillDescriptor[],
): string | null {
  if (descriptors.length === 0) return null;

  const entries = descriptors.map(formatSkillEntry);
  const kept: string[] = [];
  let usedChars = 0;
  for (const entry of entries) {
    const nextChars = usedChars + entry.length + (kept.length > 0 ? 1 : 0);
    if (nextChars > MAX_LISTING_TOTAL_CHARS && kept.length > 0) break;
    kept.push(entry);
    usedChars = nextChars;
  }

  return [
    "<available-skills>",
    "Before writing your reply or calling any other tool, silently scan this list against the user's current request — including requests phrased generically (e.g. \"fix this\", \"modify X\") without explicit keywords. Skills apply by task intent, not by whether the user named the skill or its keywords.",
    "When the user's request matches one, calling the `skill` tool for it BEFORE any other response or side-effect tool is a BLOCKING REQUIREMENT — do not skip it, do not guess its contents.",
    "",
    ...kept,
    "</available-skills>",
  ].join("\n");
}
