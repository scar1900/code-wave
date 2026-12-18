import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { mkdtemp, mkdir, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join, sep } from "node:path";
import { listProjectFiles } from "./list-project-files";

let projectDir: string;

beforeEach(async () => {
  projectDir = await mkdtemp(join(tmpdir(), "code-wave-list-files-"));
});

afterEach(async () => {
  await rm(projectDir, { recursive: true, force: true });
});

describe("listProjectFiles", () => {
  it("returns all files past the old 5,000 cap and respects ignore rules", async () => {
    // Create 5,001 flat files: file-0000.ts .. file-5000.ts
    for (let i = 0; i < 5001; i++) {
      const name = `file-${String(i).padStart(4, "0")}.ts`;
      await writeFile(join(projectDir, name), "");
    }

    // Nested target
    await mkdir(join(projectDir, "source", "deep"), { recursive: true });
    await writeFile(join(projectDir, "source", "deep", "EVNetworkManager.m"), "");

    // .env at root
    await writeFile(join(projectDir, ".env"), "SECRET=1");

    // node_modules (ignored)
    await mkdir(join(projectDir, "node_modules"), { recursive: true });
    await writeFile(join(projectDir, "node_modules", "ignored.ts"), "");

    // .hidden (ignored)
    await mkdir(join(projectDir, ".hidden"), { recursive: true });
    await writeFile(join(projectDir, ".hidden", "ignored.ts"), "");

    const files = await listProjectFiles(projectDir);

    expect(files).toHaveLength(5003);
    expect(files).toContain("source/deep/EVNetworkManager.m");
    expect(files).toContain(".env");
    expect(files).not.toContain(`node_modules${sep}ignored.ts`);
    expect(files).not.toContain(`.hidden${sep}ignored.ts`);

    // Sorted ascending by localeCompare
    const sorted = [...files].sort((a, b) => a.localeCompare(b));
    expect(files).toEqual(sorted);

    // First three entries are predictable because localeCompare on file-0000..file-5000
    expect(files[0]).toBe(".env");
    expect(files[1]).toMatch(/^file-000[01]\.ts$/);
  });
});
