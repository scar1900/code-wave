import { afterEach, describe, expect, it, vi } from "vitest";
import { mkdtemp, mkdir, rm, writeFile } from "node:fs/promises";
import { join } from "node:path";
import { tmpdir } from "node:os";

vi.mock("@oh-my-pi/pi-coding-agent/capability", () => ({
  registerProvider: vi.fn(),
}));

vi.mock("@oh-my-pi/pi-coding-agent/capability/skill", () => ({
  skillCapability: { id: "skill" },
}));

// 真实 scanner 在 vitest 下不可加载(SDK 子图依赖 bun:sqlite 等 bun 内建),
// 这里用记录式假 scanner 钉住 provider 传给 scanSkillsFromDir 的 options 契约
// (includeSelf/level);真实扫描行为由 bun 运行时的集成校验覆盖
// (CODEWAVE_RESOURCES_PATH=$PWD/build bun -e 调 loadBuiltinSkills)。
const { scanCalls } = vi.hoisted(() => ({
  scanCalls: [] as Array<{
    dir: string;
    providerId: string;
    level: string;
    includeSelf?: boolean;
  }>,
}));

vi.mock("@oh-my-pi/pi-coding-agent/discovery/helpers", () => ({
  scanSkillsFromDir: vi.fn(async (_ctx: unknown, options: (typeof scanCalls)[number]) => {
    scanCalls.push({ ...options });
    return { items: [{ name: options.dir.split("/").pop() ?? "" }] };
  }),
}));
// @ts-expect-error plain JS sidecar module has no declaration file
const mod = (await import("./codewave-builtin-provider.js")) as unknown as {
  loadBuiltinSkills: (
    ctx: { home: string; cwd: string; env: Record<string, string> },
    resourcesPath?: string,
  ) => Promise<{ items: { name: string }[] }>;
  setBuiltinSkillToggles: (toggles: Record<string, boolean>) => void;
};
const { loadBuiltinSkills, setBuiltinSkillToggles } = mod;

describe("codewave-builtin-provider", () => {
  const dirs: string[] = [];

  afterEach(async () => {
    setBuiltinSkillToggles({});
    scanCalls.length = 0;
    await Promise.all(dirs.map((dir) => rm(dir, { recursive: true, force: true })));
  });

  it("loads system skills unconditionally and project skills only when toggled on", async () => {
    const resourcesDir = await mkdtemp(join(tmpdir(), "code-wave-builtin-skills-"));
    dirs.push(resourcesDir);

    await mkdir(join(resourcesDir, "builtin-skills", "init-harness"), { recursive: true });
    await mkdir(join(resourcesDir, "builtin-skills", "api-codegen"), { recursive: true });

    await writeFile(
      join(resourcesDir, "builtin-skills", "manifest.json"),
      JSON.stringify({
        version: 1,
        skills: [
          { id: "init-harness", scope: "system", dir: "init-harness" },
          { id: "api-codegen", scope: "project", dir: "api-codegen" },
        ],
      }),
      "utf8",
    );

    await writeFile(
      join(resourcesDir, "builtin-skills", "init-harness", "SKILL.md"),
      "---\nname: init-harness\ndescription: init harness\n---\n# Init Harness\n",
      "utf8",
    );
    await writeFile(
      join(resourcesDir, "builtin-skills", "api-codegen", "SKILL.md"),
      "---\nname: api-codegen\ndescription: api codegen\n---\n# API Codegen\n",
      "utf8",
    );

    const ctx = {
      home: "/tmp/home",
      cwd: "/tmp/project",
      env: {},
    };

    setBuiltinSkillToggles({});
    const withoutProjectToggle = await loadBuiltinSkills(ctx, resourcesDir);
    expect(withoutProjectToggle.items.map((item) => item.name)).toEqual(["init-harness"]);

    setBuiltinSkillToggles({ "api-codegen": true });
    const withProjectToggle = await loadBuiltinSkills(ctx, resourcesDir);
    // 假 scanner 按 manifest 顺序返回,不做真实排序。
    expect(withProjectToggle.items.map((item) => item.name)).toEqual([
      "init-harness",
      "api-codegen",
    ]);

    // options 契约:内置布局的 SKILL.md 直接在 skill 目录下,必须 includeSelf;
    // level 用 SDK 联合的合法值 "user"(system/project 语义由 manifest scope 承担)。
    expect(scanCalls.length).toBeGreaterThan(0);
    for (const call of scanCalls) {
      expect(call.includeSelf).toBe(true);
      expect(call.level).toBe("user");
    }
  });

  it("returns an empty result when the manifest is missing", async () => {
    const resourcesDir = await mkdtemp(join(tmpdir(), "code-wave-builtin-skills-"));
    dirs.push(resourcesDir);

    await expect(
      loadBuiltinSkills({ home: "/tmp/home", cwd: "/tmp/project", env: {} }, resourcesDir),
    ).resolves.toEqual({ items: [] });
  });

  it("includes the repo's bundled-skill seed assets", async () => {
    const repoResourcesDir = join(process.cwd(), "build");

    const result = await loadBuiltinSkills(
      { home: "/tmp/home", cwd: "/tmp/project", env: {} },
      repoResourcesDir,
    );

    // 假 scanner 按 manifest 顺序返回:仅 system scope(api-codegen 为 project
    // 且 toggle 已重置),顺序为 manifest 中的 init-harness → browser-operations
    // → project-decision-memory。
    expect(result.items.map((item) => item.name)).toEqual([
      "init-harness",
      "browser-operations",
      "project-decision-memory",
    ]);
  });
});
