import { describe, it, expect, afterEach } from "vitest";
import { execFileSync } from "node:child_process";
import { existsSync, mkdtempSync, mkdirSync, symlinkSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { tmpdir } from "node:os";
import { ProjectTextFileReader, MAX_PROJECT_TEXT_FILE_BYTES } from "./project-text-file-reader";

describe("ProjectTextFileReader", () => {
  const dirs: string[] = [];

  afterEach(() => {
    for (const dir of dirs) {
      if (existsSync(dir)) {
        execFileSync("rm", ["-rf", dir], { stdio: "pipe" });
      }
    }
    dirs.length = 0;
  });

  function tmpDir(): string {
    const dir = mkdtempSync(join(tmpdir(), "code-wave-test-txt-"));
    dirs.push(dir);
    return dir;
  }

  const reader = new ProjectTextFileReader();

  it("reads a text file by relative path", async () => {
    const dir = tmpDir();
    writeFileSync(join(dir, "hello.txt"), "Hello, world!");
    const result = await reader.read({ projectPath: dir, filePath: "hello.txt" });
    expect(result.ok).toBe(true);
    if (result.ok) {
      expect(result.content).toBe("Hello, world!");
    }
  });

  it("reads a text file by absolute path within project", async () => {
    const dir = tmpDir();
    const absPath = join(dir, "abs.txt");
    writeFileSync(absPath, "absolute");
    const result = await reader.read({ projectPath: dir, filePath: absPath });
    expect(result.ok).toBe(true);
    if (result.ok) {
      expect(result.content).toBe("absolute");
    }
  });

  it("rejects .. traversal", async () => {
    const dir = tmpDir();
    const result = await reader.read({ projectPath: dir, filePath: "../outside.txt" });
    expect(result.ok).toBe(false);
    if (result.ok) throw new Error("Expected failure");
    expect(result.reason).toBe("outside-project");
  });

  it("rejects sibling-prefix attack", async () => {
    const dir = tmpDir();
    // Create a sibling directory whose name is a prefix of our dir + suffix
    const siblingDir = dir + "-attack";
    dirs.push(siblingDir);
    mkdirSync(siblingDir);
    writeFileSync(join(siblingDir, "secret.txt"), "secret");

    const result = await reader.read({ projectPath: dir, filePath: "../" + siblingDir.split("/").pop() + "/secret.txt" });
    expect(result.ok).toBe(false);
    if (result.ok) throw new Error("Expected failure");
    expect(result.reason).toBe("outside-project");
  });

  it("rejects symlink escape", async () => {
    const dir = tmpDir();
    const outsideDir = mkdtempSync(join(tmpdir(), "code-wave-test-outside-"));
    dirs.push(outsideDir);
    writeFileSync(join(outsideDir, "escape.txt"), "escaped");
    symlinkSync(outsideDir, join(dir, "link-out"));

    const result = await reader.read({ projectPath: dir, filePath: "link-out/escape.txt" });
    expect(result.ok).toBe(false);
    if (result.ok) throw new Error("Expected failure");
    expect(result.reason).toBe("outside-project");
  });

  it("rejects missing target", async () => {
    const dir = tmpDir();
    const result = await reader.read({ projectPath: dir, filePath: "nope.txt" });
    expect(result.ok).toBe(false);
    if (result.ok) throw new Error("Expected failure");
    expect(result.reason).toBe("missing-file");
  });

  it("rejects directory target", async () => {
    const dir = tmpDir();
    mkdirSync(join(dir, "subdir"));
    const result = await reader.read({ projectPath: dir, filePath: "subdir" });
    expect(result.ok).toBe(false);
    if (result.ok) throw new Error("Expected failure");
    expect(result.reason).toBe("directory");
  });

  it("rejects binary file (NUL bytes)", async () => {
    const dir = tmpDir();
    const buf = Buffer.from([0x48, 0x65, 0x6c, 0x6c, 0x6f, 0x00, 0x77, 0x6f, 0x72, 0x6c, 0x64]);
    writeFileSync(join(dir, "bin.dat"), buf);
    const result = await reader.read({ projectPath: dir, filePath: "bin.dat" });
    expect(result.ok).toBe(false);
    if (result.ok) throw new Error("Expected failure");
    expect(result.reason).toBe("binary");
  });

  it("rejects invalid UTF-8", async () => {
    const dir = tmpDir();
    // 0xFF is invalid UTF-8 leading byte
    const buf = Buffer.from([0x48, 0x65, 0x6c, 0x6c, 0x6f, 0xFF, 0x21]);
    writeFileSync(join(dir, "bad.txt"), buf);
    const result = await reader.read({ projectPath: dir, filePath: "bad.txt" });
    expect(result.ok).toBe(false);
    if (result.ok) throw new Error("Expected failure");
    expect(result.reason).toBe("unsupported-encoding");
  });

  it("rejects oversized file", async () => {
    const dir = tmpDir();
    const largeBuf = Buffer.alloc(MAX_PROJECT_TEXT_FILE_BYTES + 1, 0x41); // 'A'
    writeFileSync(join(dir, "large.txt"), largeBuf);
    const result = await reader.read({ projectPath: dir, filePath: "large.txt" });
    expect(result.ok).toBe(false);
    if (result.ok) throw new Error("Expected failure");
    expect(result.reason).toBe("oversized");
  });

  it("rejects blank project path", async () => {
    const result = await reader.read({ projectPath: "", filePath: "test.txt" });
    expect(result.ok).toBe(false);
    if (result.ok) throw new Error("Expected failure");
    expect(result.reason).toBe("invalid-path");
  });

  it("rejects blank file path", async () => {
    const dir = tmpDir();
    const result = await reader.read({ projectPath: dir, filePath: "" });
    expect(result.ok).toBe(false);
    if (result.ok) throw new Error("Expected failure");
    expect(result.reason).toBe("invalid-path");
  });
});
