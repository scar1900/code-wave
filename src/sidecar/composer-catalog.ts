import {
  buildAvailableSlashCommands,
  type AvailableCommandsSession,
  type InternalAvailableSlashCommand,
} from "@oh-my-pi/pi-coding-agent/slash-commands/available-commands";
import {
  discoverAgents,
  type DiscoveryResult,
} from "@oh-my-pi/pi-coding-agent/task/discovery";
import type { FileSlashCommand } from "@oh-my-pi/pi-coding-agent";
import type {
  RoleAgentCatalogItem,
  SlashCatalogItem,
} from "@shared/contracts/ipc";

const RUNTIME_ROLES = [
  { name: "default", description: "Default execution role" },
  { name: "smol", description: "Fast lightweight role" },
  { name: "slow", description: "Deliberate deeper-analysis role" },
  { name: "plan", description: "Planning role" },
  { name: "task", description: "Task/subagent role" },
  { name: "advisor", description: "Advisory review role" },
  { name: "designer", description: "Design-focused planning role" },
  { name: "vision", description: "Vision-assisted role" },
] as const;

// code-wave 暂时只暴露白名单内的 builtin slash command。
// SDK 大部分 builtin slash command（/model、/plan、/goal、…）和 bundled
// custom command（/green、/review、/autoresearch）依赖 ACP 客户端调度 +
// 配套 UI；当前 sidecar sendPrompt 直接调用 session.prompt 不解析 slash，
// 这些命令原样转发给 LLM 后会被回复 "I don't recognize..."。
// 后续按需把命令接成对应客户端交互后，再把对应名字加入白名单。
//
// skill 类型的 slash command 由 SDK 内部通过 promptCustomMessage 消化
// （不依赖 ACP 调度）。session.skills 已在 sidecar bootstrap 时按用户在
// Settings 里的 external provider toggle（持久化在 ui-preferences.json）
// 经 computeDisabledProviders 过滤——此处直接信任 session.skills，不再
// 二次筛选，避免与用户配置漂移。
const ALLOWED_SLASH_COMMAND_NAMES = new Set<string>(["init"]);

export async function buildComposerCatalog(options: {
  session: AvailableCommandsSession;
  cwd?: string;
  loadFileCommands?: (
    cwd: string,
  ) => Promise<FileSlashCommand[]>;
  discoverAgents?: (cwd: string) => Promise<DiscoveryResult>;
}): Promise<{
  slashCommands: SlashCatalogItem[];
  roleAgents: RoleAgentCatalogItem[];
}> {
  const slashCommands: InternalAvailableSlashCommand[] =
    await buildAvailableSlashCommands(
      options.session,
      options.loadFileCommands,
    );

  const normalizedSlash: SlashCatalogItem[] = slashCommands
    .filter((command) => {
      if (ALLOWED_SLASH_COMMAND_NAMES.has(command.name)) return true;
      if (command.source === "skill") return true;
      return false;
    })
    .map((command) => ({
      name: command.name,
      aliases: command.aliases,
      description: command.description,
      source: command.source,
      inlineHint: command.input?.hint,
      subcommands: command.subcommands,
      availability: "available" as const,
    }));

  const discovered = await (options.discoverAgents ?? discoverAgents)(
    options.cwd ?? options.session.sessionManager.getCwd(),
  );

  const roleAgents: RoleAgentCatalogItem[] = [
    ...RUNTIME_ROLES.map((role) => ({
      name: role.name,
      kind: "role" as const,
      source: "runtime-role" as const,
      description: role.description,
      availability: "available" as const,
    })),
    ...discovered.agents.map((agent) => ({
      name: agent.name,
      kind: "agent" as const,
      source:
        agent.source === "project"
          ? ("project-agent" as const)
          : agent.source === "user"
            ? ("user-agent" as const)
            : ("bundled-agent" as const),
      description: agent.description,
      availability: "available" as const,
    })),
  ];

  return { slashCommands: normalizedSlash, roleAgents };
}
