import { describe, expect, it, vi, beforeEach, afterEach } from "vitest";
import { mkdtemp, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import * as path from "node:path";
import type { Skill } from "@oh-my-pi/pi-coding-agent";
import {
  buildSkillListingReminder,
  classifySkillGateTool,
  evaluateSkillGate,
  extractRequiredSkillReferences,
  resolveRequiredSkills,
  toSkillDescriptors,
  type LoadedSkillEvidence,
  type RequiredSkill,
  type SkillDescriptor,
} from "./skill-gate-policy";

// SDK 类型仅在编译时存在，运行时 mock 为空对象。
vi.mock("@oh-my-pi/pi-coding-agent", () => ({}));

let tempDir: string;

beforeEach(async () => {
  tempDir = await mkdtemp(path.join(tmpdir(), "skill-gate-"));
});

afterEach(async () => {
  await rm(tempDir, { recursive: true, force: true });
});

function skillFile(name: string): string {
  return path.join(tempDir, `${name}.md`);
}

function makeSkill(name: string, filePath: string): Skill {
  return {
    name,
    description: `Description for ${name}`,
    filePath,
    baseDir: tempDir,
    source: "project",
  };
}

describe("toSkillDescriptors", () => {
  it("按输入顺序返回 descriptor，并正确读取 alwaysApply", async () => {
    await writeFile(
      skillFile("alpha"),
      "---\nalwaysApply: true\n---\nAlpha skill body",
    );
    await writeFile(
      skillFile("beta"),
      "---\nalwaysApply: false\n---\nBeta skill body",
    );

    const skills: Skill[] = [
      makeSkill("alpha", skillFile("alpha")),
      makeSkill("beta", skillFile("beta")),
    ];

    const { descriptors, warnings } = await toSkillDescriptors(skills);
    expect(warnings).toHaveLength(0);
    expect(descriptors.map((d) => d.name)).toEqual(["alpha", "beta"]);
    expect(descriptors[0].alwaysApply).toBe(true);
    expect(descriptors[1].alwaysApply).toBe(false);
  });

  it("文件缺失时返回 warning 并将 alwaysApply 设为 false", async () => {
    const missingPath = path.join(tempDir, "missing.md");
    const skills: Skill[] = [makeSkill("missing", missingPath)];

    const { descriptors, warnings } = await toSkillDescriptors(skills);
    expect(descriptors[0].alwaysApply).toBe(false);
    expect(warnings).toHaveLength(1);
    expect(warnings[0]).toContain("Failed to read skill metadata");
  });

  it("解析 frontmatter 中的 whenToUse（兼容 when_to_use 与 whenToUse，缺失时为 undefined）", async () => {
    await writeFile(
      skillFile("snake"),
      "---\nwhen_to_use: Use when editing config\n---\nSnake skill body",
    );
    await writeFile(
      skillFile("camel"),
      "---\nwhenToUse: Use when writing code\n---\nCamel skill body",
    );
    await writeFile(
      skillFile("plain"),
      "---\ndescription: Plain\n---\nPlain skill body",
    );

    const skills: Skill[] = [
      makeSkill("snake", skillFile("snake")),
      makeSkill("camel", skillFile("camel")),
      makeSkill("plain", skillFile("plain")),
    ];

    const { descriptors, warnings } = await toSkillDescriptors(skills);
    expect(warnings).toHaveLength(0);
    expect(descriptors[0].whenToUse).toBe("Use when editing config");
    expect(descriptors[1].whenToUse).toBe("Use when writing code");
    expect(descriptors[2].whenToUse).toBeUndefined();
  });
});

describe("extractRequiredSkillReferences", () => {
  it("只处理 agents.md 并仅识别阻塞性 skill:// 引用", () => {
    const content = [
      "# Project Rules",
      "You MUST use skill://prj-rules before editing.",
      "## Examples",
      "See also skill://prj-rules for reference.",
      "You can call skill://prj-optional as an example.",
    ].join("\n");

    const descriptors: SkillDescriptor[] = [
      {
        name: "prj-rules",
        description: "Rules",
        whenToUse: undefined,
        filePath: skillFile("prj-rules"),
        source: "project",
        alwaysApply: false,
      },
      {
        name: "prj-optional",
        description: "Optional",
        whenToUse: undefined,
        filePath: skillFile("prj-optional"),
        source: "project",
        alwaysApply: false,
      },
    ];

    const contextFiles = [{ path: path.join(tempDir, "AGENTS.md"), content }];
    const required = extractRequiredSkillReferences(contextFiles, descriptors);
    expect(required.map((r) => r.name)).toEqual(["prj-rules"]);
    expect(required[0].origin).toBe("project-instruction");
    expect(required[0].instructionPath).toBe(contextFiles[0].path);
  });

  it("忽略非 agents.md 文件，但处理嵌套目录中的 AGENTS.md", () => {
    const descriptors: SkillDescriptor[] = [
      {
        name: "prj-rules",
        description: "Rules",
        whenToUse: undefined,
        filePath: skillFile("prj-rules"),
        source: "project",
        alwaysApply: false,
      },
    ];

    const contextFiles = [
      {
        path: path.join(tempDir, "README.md"),
        content: "MUST use skill://prj-rules.",
      },
      {
        path: path.join(tempDir, "docs", "AGENTS.md"),
        content: "## Blocking\nREQUIRED skill://prj-rules before editing.",
      },
    ];

    const required = extractRequiredSkillReferences(contextFiles, descriptors);
    expect(required.map((r) => r.name)).toEqual(["prj-rules"]);
    expect(required[0].instructionPath).toBe(contextFiles[1].path);
  });
});

describe("resolveRequiredSkills", () => {
  it("合并 alwaysApply 与项目指令，并去重保留 descriptor 顺序", () => {
    const descriptors: SkillDescriptor[] = [
      {
        name: "always-a",
        description: "Always A",
        whenToUse: undefined,
        filePath: skillFile("always-a"),
        source: "project",
        alwaysApply: true,
      },
      {
        name: "proj-a",
        description: "Project A",
        whenToUse: undefined,
        filePath: skillFile("proj-a"),
        source: "project",
        alwaysApply: false,
      },
      {
        name: "always-b",
        description: "Always B",
        whenToUse: undefined,
        filePath: skillFile("always-b"),
        source: "project",
        alwaysApply: true,
      },
    ];

    const contextFiles = [
      {
        path: path.join(tempDir, "AGENTS.md"),
        content: "## Rules\nMUST use skill://proj-a and skill://always-b before editing.",
      },
    ];

    const { required, warnings } = resolveRequiredSkills(
      descriptors,
      contextFiles,
    );
    expect(warnings).toHaveLength(0);
    expect(required.map((r) => ({ name: r.name, origin: r.origin }))).toEqual([
      { name: "always-a", origin: "always-apply" },
      { name: "always-b", origin: "project-instruction" },
      { name: "proj-a", origin: "project-instruction" },
    ]);
  });

  it("对未知引用生成 SKILL_MISSING 警告", () => {
    const descriptors: SkillDescriptor[] = [];
    const contextFiles = [
      {
        path: path.join(tempDir, "AGENTS.md"),
        content: "## Rules\nMUST use skill://unknown-skill before editing.",
      },
    ];

    const { required, warnings } = resolveRequiredSkills(
      descriptors,
      contextFiles,
    );
    expect(required).toHaveLength(0);
    expect(warnings).toEqual([
      {
        name: "unknown-skill",
        reason: "SKILL_MISSING",
        referencedFrom: contextFiles[0].path,
      },
    ]);
  });
});

describe("classifySkillGateTool", () => {
  it("将允许列表中的工具分类为 bootstrap", () => {
    const bootstrapTools = [
      "skill",
      "read",
      "grep",
      "glob",
      "ast_grep",
      "lsp",
      "mcp__codegraph_explore",
      "mcp__codegraph_node",
      "mcp__codegraph_search",
      "todo",
      "ask",
      "resolve",
      "job",
      "irc",
    ];

    for (const toolName of bootstrapTools) {
      expect(classifySkillGateTool(toolName, {})).toBe("bootstrap");
    }
  });

  it("将 side-effect 工具分类为 side-effect", () => {
    expect(classifySkillGateTool("edit", {})).toBe("side-effect");
    expect(classifySkillGateTool("write", {})).toBe("side-effect");
    expect(classifySkillGateTool("bash", {})).toBe("side-effect");
    expect(classifySkillGateTool("mcp__foo", {})).toBe("side-effect");
    expect(classifySkillGateTool("newTool", {})).toBe("side-effect");
  });
});

describe("evaluateSkillGate", () => {
  const required: RequiredSkill[] = [
    { name: "prj-rules", origin: "project-instruction" },
  ];
  const available = new Set(["prj-rules"]);

  it("无 required 时允许", () => {
    const result = evaluateSkillGate({
      required: [],
      available: new Set(),
      loaded: [],
      sessionId: "s1",
      loopId: "l1",
      tool: { name: "edit", input: {} },
    });
    expect(result).toEqual({ allow: true });
  });

  it("bootstrap 工具即使 required 未满足也允许", () => {
    const result = evaluateSkillGate({
      required,
      available,
      loaded: [],
      sessionId: "s1",
      loopId: "l1",
      tool: { name: "read", input: { path: "foo.md" } },
    });
    expect(result).toEqual({ allow: true });
  });

  it("required skill 不可用时拒绝 SKILL_MISSING", () => {
    const result = evaluateSkillGate({
      required,
      available: new Set(),
      loaded: [],
      sessionId: "s1",
      loopId: "l1",
      tool: { name: "edit", input: {} },
    });

    expect(result.allow).toBe(false);
    if (!result.allow) {
      expect(result.code).toBe("SKILL_MISSING");
      expect(result.required[0].reason).toBe(
        'Skill "prj-rules" is referenced by project instructions but is not available.',
      );
      expect(result.remediation).toBe("call-skill-tool");
    }
  });

  it("required skill 无证据时拒绝 SKILL_REQUIRED", () => {
    const result = evaluateSkillGate({
      required,
      available,
      loaded: [],
      sessionId: "s1",
      loopId: "l1",
      tool: { name: "edit", input: {} },
    });

    expect(result.allow).toBe(false);
    if (!result.allow) {
      expect(result.code).toBe("SKILL_REQUIRED");
      expect(result.required[0].reason).toBe(
        'Skill "prj-rules" is required before this tool. Call skill({ name: "prj-rules" }) before retrying this tool.',
      );
    }
  });

  it("存在匹配 evidence 时允许", () => {
    const loaded: LoadedSkillEvidence[] = [
      {
        skillName: "prj-rules",
        contentHash: "hash1",
        sessionId: "s1",
        loopId: "l1",
        sourcePath: "rules.md",
      },
    ];

    const result = evaluateSkillGate({
      required,
      available,
      loaded,
      sessionId: "s1",
      loopId: "l1",
      tool: { name: "edit", input: {} },
    });
    expect(result).toEqual({ allow: true });
  });
});

describe("buildSkillListingReminder", () => {
  it("returns null for empty descriptors", () => {
    expect(buildSkillListingReminder([])).toBeNull();
  });

  it("includes each descriptor name and description", () => {
    const descriptors: SkillDescriptor[] = [
      { name: "wiki-rules", description: "Coding standards", whenToUse: undefined, filePath: "/a", source: "project", alwaysApply: false },
      { name: "wiki-donot", description: "Pitfall records", whenToUse: undefined, filePath: "/b", source: "project", alwaysApply: false },
    ];
    const result = buildSkillListingReminder(descriptors);
    expect(result).not.toBeNull();
    expect(result!).toContain("wiki-rules");
    expect(result!).toContain("Coding standards");
    expect(result!).toContain("wiki-donot");
    expect(result!).toContain("Pitfall records");
    expect(result!).toContain("BLOCKING REQUIREMENT");
    expect(result!).toContain("<available-skills>");
  });

  it("whenToUse 存在时条目拼接为 description - whenToUse", () => {
    const descriptors: SkillDescriptor[] = [
      {
        name: "wiki-rules",
        description: "Coding standards",
        whenToUse: "Use when editing code",
        filePath: "/a",
        source: "project",
        alwaysApply: false,
      },
    ];
    const result = buildSkillListingReminder(descriptors);
    expect(result).not.toBeNull();
    expect(result!).toContain("wiki-rules: Coding standards - Use when editing code");
  });

  it("单条 combined 超过 250 字符时截断并以省略号结尾", () => {
    const descriptors: SkillDescriptor[] = [
      {
        name: "wiki-rules",
        description: "a".repeat(300),
        whenToUse: undefined,
        filePath: "/a",
        source: "project",
        alwaysApply: false,
      },
    ];
    const result = buildSkillListingReminder(descriptors);
    expect(result).not.toBeNull();
    expect(result!).toContain("wiki-rules: " + "a".repeat(249) + "…");
    expect(result!).not.toContain("a".repeat(250));
  });

  it("整份清单超出预算时丢弃尾部条目，但第一条始终保留", () => {
    // 每条 description 先被 formatSkillEntry 截断至 250 字符（含省略号），单条 entry 约 261 字符；
    // 40 条合计远超 8000 字符预算，必然触发整体预算裁剪路径（单条截断先行、整体预算后裁）。
    const descriptors: SkillDescriptor[] = Array.from({ length: 40 }, (_, i) => ({
      name: `skill-${i}`,
      description: "a".repeat(500),
      whenToUse: undefined,
      filePath: `/skills/skill-${i}`,
      source: "project",
      alwaysApply: false,
    }));
    const result = buildSkillListingReminder(descriptors);
    expect(result).not.toBeNull();
    expect(result!).toContain("skill-0");
    expect(result!).not.toContain("skill-39");
    expect(result!).toContain("</available-skills>");
  });

  it("固定指令文本包含每轮静默扫描清单与阻塞要求的措辞", () => {
    const descriptors: SkillDescriptor[] = [
      { name: "wiki-rules", description: "Coding standards", whenToUse: undefined, filePath: "/a", source: "project", alwaysApply: false },
    ];
    const result = buildSkillListingReminder(descriptors);
    expect(result).not.toBeNull();
    expect(result!).toContain("silently scan this list against the user's current request");
    expect(result!).toContain("BLOCKING REQUIREMENT");
  });
});

describe("classifySkillGateTool plan mode", () => {
  it("plan mode: skill/ask/resolve are bootstrap", () => {
    for (const tool of ["skill", "ask", "resolve"]) {
      expect(classifySkillGateTool(tool, {}, true)).toBe("bootstrap");
    }
  });

  it("plan mode: read/grep/task/task are side-effect", () => {
    for (const tool of ["read", "grep", "glob", "ast_grep", "task"]) {
      expect(classifySkillGateTool(tool, {}, true)).toBe("side-effect");
    }
  });

  it("non-plan mode: read/grep are still bootstrap (regression)", () => {
    for (const tool of ["read", "grep", "glob", "ast_grep"]) {
      expect(classifySkillGateTool(tool, {}, false)).toBe("bootstrap");
    }
  });

  it("default isPlanMode=false: read is bootstrap", () => {
    expect(classifySkillGateTool("read", {})).toBe("bootstrap");
  });
});
