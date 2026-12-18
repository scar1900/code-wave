import { mkdtemp, mkdir, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, describe, expect, it } from "vitest";
import {
  PROJECT_MEMORY_FILE_CHAR_LIMIT,
  projectMemoryRoot,
  readProjectDecisionMemory,
  renderProjectDecisionMemorySteer,
  sharpshooterBankDir,
  sharpshooterBankId,
} from "./project-memory-steer.js";

describe("project decision memory steer", () => {
  const dirs: string[] = [];

  afterEach(async () => {
    await Promise.all(dirs.splice(0).map((dir) => rm(dir, { recursive: true, force: true })));
  });

  it("builds the sharpshooter bank id from the project basename and hash", () => {
    expect(sharpshooterBankId("/Users/example/code-wave", "1rb4i76g6gc5l")).toBe(
      "code-wave-1rb4i76g6gc5l",
    );
    expect(sharpshooterBankId("/Users/example/herfarm flutter!", "abc")).toBe(
      "herfarm-flutter-abc",
    );
  });

  it("uses the XDG state root when that omp directory exists", () => {
    expect(projectMemoryRoot({ HOME: "/Users/me" }, () => false)).toBe(
      "/Users/me/.omp/agent/memories/sharpshooter",
    );
    expect(
      projectMemoryRoot({ XDG_STATE_HOME: "/xdg", HOME: "/Users/me" }, (target) => target === "/xdg/omp"),
    ).toBe("/xdg/omp/memories/sharpshooter");
    expect(
      sharpshooterBankDir("/Users/example/mumuji", { HOME: "/Users/me" }, () => false, "647xlvei3l7h"),
    ).toBe("/Users/me/.omp/agent/memories/sharpshooter/mumuji-647xlvei3l7h");
  });

  it("returns null when the bank has no decision text", async () => {
    const bankDir = await mkdtemp(join(tmpdir(), "code-wave-memory-"));
    dirs.push(bankDir);
    await writeFile(join(bankDir, "architecture.md"), "   \n", "utf8");

    await expect(readProjectDecisionMemory("/unused", { bankDir })).resolves.toBeNull();
  });

  it("renders all three sections and truncates an oversized file", async () => {
    const bankDir = await mkdtemp(join(tmpdir(), "code-wave-memory-"));
    dirs.push(bankDir);
    await mkdir(bankDir, { recursive: true });
    const oversized = "A".repeat(PROJECT_MEMORY_FILE_CHAR_LIMIT + 40);
    await writeFile(join(bankDir, "architecture.md"), "Use the sidecar boundary.\n", "utf8");
    await writeFile(join(bankDir, "product.md"), oversized, "utf8");
    await writeFile(join(bankDir, "style.md"), "Powerline status bar.\n", "utf8");

    const steer = await readProjectDecisionMemory("/unused", { bankDir });
    expect(steer).toContain("本会话必须遵守");
    expect(steer).toContain("## architecture\n\nUse the sidecar boundary.");
    expect(steer).toContain("## product\n\n");
    expect(steer).toContain("## style\n\nPowerline status bar.");
    expect(steer).toContain("…");
    expect(steer).not.toContain(oversized);

    expect(
      renderProjectDecisionMemorySteer({
        "architecture.md": "",
        "product.md": "  ",
        "style.md": "",
      }),
    ).toBeNull();
  });
});
