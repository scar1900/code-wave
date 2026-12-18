import { describe, expect, it } from "vitest";
import {
  mkdirSync,
  mkdtempSync,
  rmSync,
  utimesSync,
  writeFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { resolveProjectPlansDir, resolveActivePlanFilePath } from "./plan-paths";

describe("resolveProjectPlansDir", () => {
  it("returns <projectPath>/.plans", () => {
    expect(resolveProjectPlansDir("/Users/me/project")).toBe("/Users/me/project/.plans");
  });

  it("ignores trailing slash on projectPath", () => {
    expect(resolveProjectPlansDir("/Users/me/project/")).toBe("/Users/me/project/.plans");
  });
});

describe("resolveActivePlanFilePath", () => {
  function setupProject() {
    const projectRoot = mkdtempSync(join(tmpdir(), "cw-plan-"));
    const plansLocal = join(projectRoot, ".plans", "local");
    mkdirSync(plansLocal, { recursive: true });
    return { projectRoot, plansLocal, cleanup: () => rmSync(projectRoot, { recursive: true, force: true }) };
  }

  it("returns null when no plan files exist", () => {
    const { projectRoot, cleanup } = setupProject();
    try {
      expect(resolveActivePlanFilePath(projectRoot)).toBeNull();
    } finally {
      cleanup();
    }
  });

  it("returns the most recent plan file when sinceMs is 0", () => {
    const { projectRoot, plansLocal, cleanup } = setupProject();
    try {
      writeFileSync(join(plansLocal, "old.md"), "# old");
      writeFileSync(join(plansLocal, "new.md"), "# new");
      expect(resolveActivePlanFilePath(projectRoot)).toBe("local://new.md");
    } finally {
      cleanup();
    }
  });

  it("filters out stale plan files from a previous session", () => {
    const { projectRoot, plansLocal, cleanup } = setupProject();
    try {
      // Stale plan left behind by a previous session.
      writeFileSync(join(plansLocal, "stale.md"), "# stale");
      const staleSeconds = Math.floor(Date.now() / 1000) - 60;
      utimesSync(join(plansLocal, "stale.md"), staleSeconds, staleSeconds);

      // New session starts now — stale.md predates it.
      const sessionStartedAt = Date.now();
      expect(resolveActivePlanFilePath(projectRoot, sessionStartedAt)).toBeNull();

      // LLM writes a fresh plan during this session.
      writeFileSync(join(plansLocal, "fresh.md"), "# fresh");
      expect(resolveActivePlanFilePath(projectRoot, sessionStartedAt)).toBe("local://fresh.md");
    } finally {
      cleanup();
    }
  });

  it("returns null when every plan file predates sinceMs", () => {
    const { projectRoot, plansLocal, cleanup } = setupProject();
    try {
      writeFileSync(join(plansLocal, "a.md"), "# a");
      writeFileSync(join(plansLocal, "b.md"), "# b");
      const base = Math.floor(Date.now() / 1000) - 120;
      utimesSync(join(plansLocal, "a.md"), base, base);
      utimesSync(join(plansLocal, "b.md"), base + 30, base + 30);

      expect(resolveActivePlanFilePath(projectRoot, Date.now())).toBeNull();
    } finally {
      cleanup();
    }
  });

  it("returns null when the .plans/local directory does not exist", () => {
    const projectRoot = mkdtempSync(join(tmpdir(), "cw-empty-"));
    try {
      expect(resolveActivePlanFilePath(projectRoot)).toBeNull();
    } finally {
      rmSync(projectRoot, { recursive: true, force: true });
    }
  });
});
