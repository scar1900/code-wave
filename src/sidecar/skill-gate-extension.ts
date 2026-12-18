// 在 agent 工具层实施项目/会话级 Skill 硬门禁与自动激活。
import { createHash } from "node:crypto";
import { readFile } from "node:fs/promises";
import { parseFrontmatter } from "@oh-my-pi/pi-utils";
import type {
  ExtensionAPI,
  ExtensionContext,
  ExtensionFactory,
  ToolDefinition,
  ToolResultEvent,
} from "@oh-my-pi/pi-coding-agent";
import { discoverContextFiles, getActiveSkills } from "@oh-my-pi/pi-coding-agent";
import type {
  SkillGateDenyCode,
  SkillGateOrigin,
  SkillGatePhase,
} from "@shared/contracts/ipc";
import {
  buildSkillListingReminder,
  classifySkillGateTool,
  evaluateSkillGate,
  resolveRequiredSkills,
  toSkillDescriptors,
} from "./skill-gate-policy";
import type {
  LoadedSkillEvidence,
  RequiredSkill,
  SkillDescriptor,
} from "./skill-gate-policy";

export const SKILL_GATE_EVENT_CHANNEL = "skill-gate:event";
export const SKILL_GATE_LEDGER_ENTRY = "codewave-skill-gate-ledger";
export const SKILL_GATE_PRESERVE_KEY = "codewaveSkillGate";

/** Plan→Build 切换时由 sidecar 发出，要求清空证据并重新武装 required/清单提醒。 */
export const SKILL_GATE_REARM_EVENT = "skill-gate:rearm";

/** 主模式（plan/build）切换时由 sidecar 发出，data 为 { primaryMode: "plan" | "build" }。 */
export const SKILL_GATE_MODE_EVENT = "skill-gate:mode";

/** 安全剥离 frontmatter；失败时回退到返回原始内容。 */
function extractBody(content: string): string {
  try {
    const { body } = parseFrontmatter(content, { level: "fatal" });
    return body;
  } catch {
    return content;
  }
}

type LedgerOptions = {
  origin?: SkillGateOrigin;
  contentHash?: string;
  denyCode?: SkillGateDenyCode;
  toolName?: string;
  sessionId?: string;
  loopId?: string;
};

type RecentPhase = {
  phase: SkillGatePhase;
  timestamp: number;
};

export function createSkillGateExtension(): ExtensionFactory {
  return (api: ExtensionAPI) => {
    // 当前会话/循环的 descriptor 与 required 快照。
    let descriptors: SkillDescriptor[] = [];
    let required: RequiredSkill[] = [];

    // 当前 loop 中已加载技能的哈希证据，key 为 skillName。
    const evidence = new Map<string, LoadedSkillEvidence>();

    // loopId 生成器。
    let loopCounter = 0;
    let currentLoopId: string | undefined;
    let currentSessionId: string | undefined;

    // 每个 skill 最近几条审计 phase，用于 session.compacting 保持审计连续性。
    const recentPhases = new Map<string, RecentPhase[]>();

    // 当前主模式是否处于 Plan Mode。由 sidecar 在 setPrimaryMode 切换时
    // 通过 SKILL_GATE_MODE_EVENT 同步；ExtensionContext 不暴露 plan-mode 状态，
    // 无法在 tool_call 钩子里直接读取，故用事件驱动缓存。
    let planModeEnabled = false;

    /** 合并 resolver 与缺失项目技能引用，得到最终 required 快照。 */
    function buildRequiredSnapshot(
      contextFiles: Array<{ path: string; content: string; depth?: number }>,
    ): {
      required: RequiredSkill[];
      warnings: Array<{ name: string; reason: "SKILL_MISSING"; referencedFrom: string }>;
    } {
      const { required: resolvedRequired, warnings: resolveWarnings } =
        resolveRequiredSkills(descriptors, contextFiles);
      const required = [
        ...resolvedRequired,
        ...resolveWarnings
          .filter((warning) => warning.reason === "SKILL_MISSING")
          .map((warning) => ({
            name: warning.name,
            origin: "project-instruction" as SkillGateOrigin,
            instructionPath: warning.referencedFrom,
          })),
      ];
      return { required, warnings: resolveWarnings };
    }

    async function refreshSnapshot(ctx: ExtensionContext): Promise<void> {
      currentSessionId = ctx.sessionManager.getSessionId();
      const skills = getActiveSkills();
      const contextFiles = await discoverContextFiles(ctx.cwd);
      const { descriptors: newDescriptors, warnings } = await toSkillDescriptors(skills);
      descriptors = newDescriptors;
      const { required: newRequired, warnings: resolveWarnings } = buildRequiredSnapshot(contextFiles);
      required = newRequired;

      for (const warning of warnings) {
        console.warn(warning);
      }
      for (const warning of resolveWarnings) {
        console.warn(
          `Skill gate: ${warning.name} referenced in ${warning.referencedFrom} is missing`,
        );
      }
    }

    function emitSkillState(
      phase: SkillGatePhase,
      skillName: string,
      options: {
        origin?: SkillGateOrigin;
        sourcePath?: string;
        contentHash?: string;
        denyCode?: SkillGateDenyCode;
        toolName?: string;
        message?: string;
      } = {},
    ): void {
      api.events.emit(SKILL_GATE_EVENT_CHANNEL, {
        type: "skill-state",
        phase,
        skillName,
        origin: options.origin,
        sourcePath: options.sourcePath,
        contentHash: options.contentHash,
        denyCode: options.denyCode,
        toolName: options.toolName,
        message: options.message,
      });
    }

    function appendLedger(
      phase: SkillGatePhase,
      skillName: string,
      options: LedgerOptions = {},
    ): void {
      const sessionId = options.sessionId ?? currentSessionId;
      const loopId = options.loopId ?? currentLoopId;
      if (!sessionId || !loopId) return;

      api.appendEntry(SKILL_GATE_LEDGER_ENTRY, {
        version: 1,
        phase,
        skillName,
        origin: options.origin,
        sessionId,
        loopId,
        contentHash: options.contentHash,
        denyCode: options.denyCode,
        toolName: options.toolName,
        timestamp: Date.now(),
      });

      const list = recentPhases.get(skillName) ?? [];
      list.push({ phase, timestamp: Date.now() });
      if (list.length > 5) list.shift();
      recentPhases.set(skillName, list);
    }

    /** 读取 SKILL.md 并记录证据；返回是否成功与正文。 */
    async function loadSkillEvidence(
      descriptor: SkillDescriptor,
      sessionId: string,
      loopId: string,
      origin: SkillGateOrigin | undefined,
    ): Promise<{ success: boolean; hash?: string; body?: string }> {
      try {
        const rawContent = await readFile(descriptor.filePath, "utf8");
        const hash = createHash("sha256").update(rawContent).digest("hex");
        const body = extractBody(rawContent);
        evidence.set(descriptor.name, {
          skillName: descriptor.name,
          contentHash: hash,
          sessionId,
          loopId,
          sourcePath: descriptor.filePath,
        });
        emitSkillState("loaded", descriptor.name, {
          origin,
          sourcePath: descriptor.filePath,
          contentHash: hash,
        });
        appendLedger("loaded", descriptor.name, {
          origin,
          contentHash: hash,
          sessionId,
          loopId,
        });
        return { success: true, hash, body };
      } catch (error) {
        const message = error instanceof Error ? error.message : String(error);
        console.warn(`加载技能证据失败: ${descriptor.name}: ${message}`);
        return { success: false };
      }
    }

    async function emitRequiredEvents(): Promise<void> {
      for (const skill of required) {
        emitSkillState("required", skill.name, { origin: skill.origin });
        // session_start/session_switch 时可能还没有 loopId，使用占位 loopId 写入审计。
        appendLedger(
          "required",
          skill.name,
          {
            origin: skill.origin,
            loopId: currentLoopId ?? "session-start",
          },
        );
      }
    }

    /**
     * 发送当前可用 skill 的清单提醒（每轮可见，不依赖 AGENTS.md 是否写了强制引用）。
     * 借鉴 Claude Code 的每轮系统提醒机制：模型在每次回复前都能看到全部可用 skill
     * 的 name+description 与固定的 BLOCKING REQUIREMENT 措辞，从而默认更积极调用。
     * descriptors 为空时不发送。
     */
    function sendListingReminder(): void {
      const reminder = buildSkillListingReminder(descriptors);
      if (!reminder) return;
      api.sendMessage(
        {
          customType: "codewave-skill-listing-reminder",
          content: reminder,
          display: false,
          attribution: "agent",
        },
        { deliverAs: "nextTurn" },
      );
    }

    api.on("session_start", async (event, ctx) => {
      await refreshSnapshot(ctx);
      await emitRequiredEvents();
    });

    api.on("session_switch", async (event, ctx) => {
      await refreshSnapshot(ctx);
      await emitRequiredEvents();
    });

    /**
     * Plan→Build 切换时由 sidecar 触发：清空已加载证据并重新武装 required 与清单提醒。
     * 目的是让 build 模式第一轮的模型上下文里有最新的强制提醒可见，而不是依赖
     * Plan Mode 阶段几轮之前的隐藏消息；随后的 edit/write 调用会被要求重新走一遍
     * skill 加载（在 build 模式的新 before_agent_start 中完成）。
     */
    api.events.on(SKILL_GATE_REARM_EVENT, () => {
      evidence.clear();
      void emitRequiredEvents();
      sendListingReminder();
    });

    /**
     * 主模式切换时由 sidecar 触发，同步 planModeEnabled 缓存。
     * ExtensionContext 不暴露 plan-mode 状态，无法在 tool_call 钩子里直接读取，
     * 故用事件驱动缓存。data 期望为 { primaryMode: "plan" | "build" }。
     */
    api.events.on(SKILL_GATE_MODE_EVENT, (data) => {
      if (
        data !== null &&
        typeof data === "object" &&
        "primaryMode" in data &&
        typeof data.primaryMode === "string"
      ) {
        planModeEnabled = data.primaryMode === "plan";
      }
    });

    api.on("before_agent_start", async (event, ctx) => {
      currentSessionId = ctx.sessionManager.getSessionId();
      currentLoopId = `${currentSessionId}:${++loopCounter}`;
      evidence.clear();

      // 重新解析 required snapshot（context files 可能已变化）。
      const contextFiles = await discoverContextFiles(ctx.cwd);
      const { required: newRequired } = buildRequiredSnapshot(contextFiles);
      required = newRequired;

      const bodies: string[] = [];
      for (const skill of required) {
        const descriptor = descriptors.find((d) => d.name === skill.name);
        if (!descriptor) continue;

        const result = await loadSkillEvidence(
          descriptor,
          currentSessionId,
          currentLoopId,
          skill.origin,
        );
        if (result.success && result.body !== undefined) {
          bodies.push(
            `<skill name="${descriptor.name}" source="${descriptor.filePath}">${result.body}</skill>`,
          );
        }
      }

      // 注意：before_agent_start 事件触发时 SDK 已认定本轮 prompt 正在处理中
      // （isStreaming === true），此时用 api.sendMessage(..., { deliverAs: "nextTurn" })
      // 只会把消息排进内存队列等下一次 prompt() 才注入——也就是永远慢一拍，且新会话
      // 第一轮（队列被清空）完全看不到任何提醒。必须改用 handler 的返回值 result.message：
      // emitBeforeAgentStart 会把它直接注入本轮 messages（同步生效），因此本 handler
      // 只能返回一条 message，required-skills 正文与清单提醒合并进同一个 content。
      const segments: string[] = [];
      if (bodies.length > 0) {
        segments.push(`<required-skills>\n${bodies.join("\n")}\n</required-skills>`);
      }
      const reminder = buildSkillListingReminder(descriptors);
      if (reminder) {
        segments.push(reminder);
      }

      if (segments.length === 0) return;

      return {
        message: {
          customType: "codewave-skill-gate-reminder",
          content: segments.join("\n\n"),
          display: false,
          attribution: "agent",
        },
      };
    });

    api.on("agent_end", async () => {
      evidence.clear();
    });

    /** 从 read tool result 中安全提取 path，避免 inline cast。 */
    function getReadToolPath(event: ToolResultEvent): string | undefined {
      if (event.toolName !== "read") return undefined;
      const input = event.input;
      if (
        typeof input === "object" &&
        input !== null &&
        "path" in input &&
        typeof input.path === "string"
      ) {
        return input.path;
      }
      return undefined;
    }

    api.on("tool_result", async (event) => {
      if (event.isError) return;

      const path = getReadToolPath(event);
      if (!path) return;

      const match = path.match(/^skill:\/\/([A-Za-z0-9_.-]+)\/?$/);
      if (!match) return;

      const skillName = match[1];
      if (!skillName) return;

      const descriptor = descriptors.find((d) => d.name === skillName);
      if (!descriptor) return;

      const sessionId = currentSessionId;
      const loopId = currentLoopId;
      if (!sessionId || !loopId) return;

      await loadSkillEvidence(descriptor, sessionId, loopId, undefined);
    });

    api.on("tool_call", async (event) => {
      const sessionId = currentSessionId;
      const loopId = currentLoopId;
      if (!sessionId || !loopId) return;

      if (classifySkillGateTool(event.toolName, event.input, planModeEnabled) === "bootstrap")
        return;

      // 重新哈希每个 required skill，检测是否被外部修改。
      for (const skill of required) {
        const descriptor = descriptors.find((d) => d.name === skill.name);
        if (!descriptor) continue;

        try {
          const rawContent = await readFile(descriptor.filePath, "utf8");
          const freshHash = createHash("sha256").update(rawContent).digest("hex");
          const existing = evidence.get(skill.name);
          if (existing && existing.contentHash !== freshHash) {
            evidence.delete(skill.name);
            emitSkillState("stale", skill.name, {
              sourcePath: descriptor.filePath,
              message: "Skill content changed since loaded",
            });
            appendLedger("stale", skill.name, { sessionId, loopId });
          }
        } catch {
          evidence.delete(skill.name);
          emitSkillState("stale", skill.name, {
            sourcePath: descriptor.filePath,
            message: "Skill file no longer readable",
          });
          appendLedger("stale", skill.name, { sessionId, loopId });
        }
      }

      const decision = evaluateSkillGate({
        required,
        available: new Set(descriptors.map((d) => d.name)),
        loaded: Array.from(evidence.values()),
        sessionId,
        loopId,
        tool: { name: event.toolName, input: event.input },
        isPlanMode: planModeEnabled,
      });

      if (!decision.allow) {
        const skillName = decision.required[0]?.name ?? "unknown";
        emitSkillState("denied", skillName, {
          denyCode: decision.code,
          toolName: event.toolName,
          message: decision.required.map((r) => r.reason).join("\n"),
        });
        appendLedger("denied", skillName, {
          denyCode: decision.code,
          toolName: event.toolName,
          sessionId,
          loopId,
        });
        return {
          block: true,
          reason: decision.required.map((r) => r.reason).join("\n"),
        };
      }
    });

    api.on("session.compacting", () => {
      const lastEvents: Array<{
        skillName: string;
        phases: RecentPhase[];
      }> = [];
      for (const skill of required) {
        lastEvents.push({
          skillName: skill.name,
          phases: (recentPhases.get(skill.name) ?? []).slice(-5),
        });
      }

      return {
        preserveData: {
          [SKILL_GATE_PRESERVE_KEY]: {
            version: 1,
            required: required.map((r) => ({
              name: r.name,
              origin: r.origin,
              instructionPath: r.instructionPath,
            })),
            lastEvents,
          },
        },
      };
    });

    api.registerTool({
      name: "skill",
      label: "Skill",
      approval: "read",
      description:
        "Before responding to any user request — including generically phrased ones like \"fix this\" or \"update X\" that don't name a skill or its keywords — silently check the `<available-skills>` listing for a match by task intent. When one applies, calling this tool to load its full SKILL.md body is a BLOCKING REQUIREMENT that must happen BEFORE any other task response or side-effect tool. Call this tool with the exact skill name to load it.",
      parameters: api.zod.object({
        name: api.zod.string().describe("Exact name of the skill to load"),
      }),
      execute: async (_toolCallId, params) => {
        const { name } = params as { name: string };
        const descriptor = descriptors.find((d) => d.name === name);
        if (!descriptor) {
          return {
            content: [
              {
                type: "text",
                text: `Unknown skill: ${name}. Available: ${descriptors.map((d) => d.name).join(", ")}`,
              },
            ],
            isError: true,
          };
        }

        const sessionId = currentSessionId;
        const loopId = currentLoopId;

        try {
          const rawContent = await readFile(descriptor.filePath, "utf8");
          const body = extractBody(rawContent);

          if (sessionId && loopId) {
            const hash = createHash("sha256").update(rawContent).digest("hex");
            evidence.set(descriptor.name, {
              skillName: descriptor.name,
              contentHash: hash,
              sessionId,
              loopId,
              sourcePath: descriptor.filePath,
            });
            emitSkillState("loaded", descriptor.name, {
              sourcePath: descriptor.filePath,
              contentHash: hash,
            });
            appendLedger("loaded", descriptor.name, {
              contentHash: hash,
              sessionId,
              loopId,
            });
          }

          return {
            content: [
              {
                type: "text",
                text: `${descriptor.filePath}\n\n---\n\n${body}`,
              },
            ],
          };
        } catch (error) {
          const message = error instanceof Error ? error.message : String(error);
          return {
            content: [
              { type: "text", text: `Failed to read skill ${descriptor.name}: ${message}` },
            ],
            isError: true,
          };
        }
      },
    } as ToolDefinition);
  };
}
