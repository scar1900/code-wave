import { describe, expect, it, vi } from "vitest";

vi.mock(
  "@oh-my-pi/pi-coding-agent/slash-commands/available-commands",
  () => ({
    buildAvailableSlashCommands: vi.fn(
      async (session: {
        skills: ReadonlyArray<{ name: string; description?: string }>;
        skillsSettings?: { enableSkillCommands?: boolean };
      }) => {
        const commands: Array<{
          name: string;
          description?: string;
          source: "builtin" | "skill" | "extension" | "custom" | "file";
        }> = [
          { name: "plan", description: "Create a plan", source: "builtin" },
          { name: "goal", description: "Set a goal", source: "builtin" },
          { name: "init", description: "Initialize project", source: "builtin" },
          {
            name: "green",
            description: "Extension command",
            source: "extension",
          },
        ];
        if (session.skillsSettings?.enableSkillCommands) {
          for (const skill of session.skills) {
            commands.push({
              name: `skill:${skill.name}`,
              description: skill.description,
              source: "skill",
            });
          }
        }
        return commands;
      },
    ),
  }),
);

vi.mock("@oh-my-pi/pi-coding-agent/task/discovery", () => ({
  discoverAgents: vi.fn(async () => ({
    agents: [],
    projectAgentsDir: null,
  })),
}));

import { buildComposerCatalog } from "./composer-catalog";

describe("buildComposerCatalog", () => {
  it("keeps allow-listed builtin commands and all session-provided skills", async () => {
    const catalog = await buildComposerCatalog({
      session: {
        customCommands: [],
        mcpPromptCommands: [],
        skills: [
          {
            name: "brainstorming",
            description: "Superpowers brainstorming",
            filePath: "/home/.omp/plugins/cache/plugins/claude-plugins-official___superpowers___6.1.1/skills/brainstorming/SKILL.md",
            baseDir: "/home/.omp/plugins/cache/plugins/claude-plugins-official___superpowers___6.1.1/skills/brainstorming",
            source: "omp-plugins:user",
          },
          {
            name: "gsd-debug",
            description: "GSD agent skill from ~/.agents/skills",
            filePath: "/home/.agents/skills/gsd-debug/SKILL.md",
            baseDir: "/home/.agents/skills/gsd-debug",
            source: "agents:user",
          },
          {
            name: "codex-old",
            description: "Codex CLI skill",
            filePath: "/home/.codex/skills/codex-old/SKILL.md",
            baseDir: "/home/.codex/skills/codex-old",
            source: "codex:user",
          },
          {
            name: "claude-old",
            description: "Claude Code skill",
            filePath: "/home/.claude/skills/claude-old/SKILL.md",
            baseDir: "/home/.claude/skills/claude-old",
            source: "claude:user",
          },
          {
            name: "managed-old",
            description: "Managed auto-learn skill",
            filePath: "/home/.omp/agent/managed/managed-old/SKILL.md",
            baseDir: "/home/.omp/agent/managed/managed-old",
            source: "omp-managed:user",
          },
          {
            name: "native-old",
            description: "Native OMP skill",
            filePath: "/home/.omp/agent/skills/native-old/SKILL.md",
            baseDir: "/home/.omp/agent/skills/native-old",
            source: "native:user",
          },
        ],
        skillsSettings: { enableSkillCommands: true },
        setSlashCommands: () => {},
        sessionManager: { getCwd: () => "/tmp/project" },
      },
      loadFileCommands: async () => [],
      discoverAgents: async () => ({
        agents: [
          {
            name: "executor",
            description: "Implementation agent",
            source: "project",
            systemPrompt: "",
          },
        ],
        projectAgentsDir: null,
      }),
    });

    expect(catalog.slashCommands.map((c) => c.name)).toEqual([
      "init",
      "skill:brainstorming",
      "skill:gsd-debug",
      "skill:codex-old",
      "skill:claude-old",
      "skill:managed-old",
      "skill:native-old",
    ]);
    expect(catalog.slashCommands.some((item) => item.name === "plan")).toBe(false);
    expect(catalog.slashCommands.some((item) => item.name === "goal")).toBe(false);
    expect(catalog.slashCommands.some((item) => item.name === "green")).toBe(false);
    expect(catalog.roleAgents).toContainEqual(
      expect.objectContaining({
        name: "executor",
        kind: "agent",
        source: "project-agent",
      }),
    );
  });

  it("includes runtime roles in the roleAgents list", async () => {
    const catalog = await buildComposerCatalog({
      session: {
        customCommands: [],
        mcpPromptCommands: [],
        skills: [],
        skillsSettings: { enableSkillCommands: true },
        setSlashCommands: () => {},
        sessionManager: { getCwd: () => "/tmp/project" },
      },
      loadFileCommands: async () => [],
      discoverAgents: async () => ({
        agents: [],
        projectAgentsDir: null,
      }),
    });

    expect(
      catalog.roleAgents.some(
        (r) => r.name === "default" && r.kind === "role",
      ),
    ).toBe(true);
    expect(
      catalog.roleAgents.some((r) => r.name === "smol" && r.kind === "role"),
    ).toBe(true);
  });
});
