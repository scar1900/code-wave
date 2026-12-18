#!/usr/bin/env node

/**
 * Smoke test runner for the project-inspector IPC handlers.
 *
 * 1. Creates a temporary git repo with a staged README.md.
 * 2. Spawns the built Electron binary with the preload smoke entry.
 * 3. Asserts the JSON output matches expectations.
 * 4. Cleans up.
 *
 * Usage: node scripts/run-project-inspector-electron-smoke.mjs
 */

import { execFileSync } from "node:child_process";
import { mkdtempSync, writeFileSync, rmSync } from "node:fs";
import { join } from "node:path";
import { tmpdir } from "node:os";

// ---------------------------------------------------------------------------
// 1. Create temporary git repo
// ---------------------------------------------------------------------------
const repoDir = mkdtempSync(join(tmpdir(), "code-wave-smoke-"));
execFileSync("git", ["init", repoDir], { stdio: "pipe" });
execFileSync("git", ["config", "user.email", "test@test.com"], {
  cwd: repoDir,
  stdio: "pipe",
});
execFileSync("git", ["config", "user.name", "Test"], {
  cwd: repoDir,
  stdio: "pipe",
});

// Create and commit a baseline file
writeFileSync(join(repoDir, "src.txt"), "original\n");
execFileSync("git", ["add", "src.txt"], { cwd: repoDir, stdio: "pipe" });
execFileSync("git", ["commit", "-m", "initial"], { cwd: repoDir, stdio: "pipe" });

// Modify src.txt
writeFileSync(join(repoDir, "src.txt"), "modified\n");

// Stage README.md
writeFileSync(join(repoDir, "README.md"), "# Smoke Test\n\nThis is a smoke test.\n");
execFileSync("git", ["add", "README.md"], { cwd: repoDir, stdio: "pipe" });

// ---------------------------------------------------------------------------
// 2. Run the smoke test
// ---------------------------------------------------------------------------
let output = "";
try {
  output = execFileSync(
    process.execPath,
    [
      "dist-electron/main/project-inspector-electron-smoke.js",
    ],
    {
      env: {
        ...process.env,
        CODE_WAVE_INSPECTOR_SMOKE_REPO: repoDir,
        ELECTRON_RUN_AS_NODE: "1",
      },
      stdio: "pipe",
      timeout: 30_000,
      encoding: "utf8",
    },
  );
} catch (err) {
  // If ELECTRON_RUN_AS_NODE didn't work, try the electron binary directly
  try {
    output = execFileSync(
      "npx",
      [
        "electron",
        "dist-electron/main/project-inspector-electron-smoke.js",
      ],
      {
        env: {
          ...process.env,
          CODE_WAVE_INSPECTOR_SMOKE_REPO: repoDir,
        },
        stdio: "pipe",
        timeout: 30_000,
        encoding: "utf8",
      },
    );
  } catch (innerErr) {
    console.error("Smoke test failed to execute:", innerErr);
    cleanup();
    process.exit(1);
  }
}

// ---------------------------------------------------------------------------
// 3. Assert results
// ---------------------------------------------------------------------------
let result;
try {
  const trimmed = output.trim();
  const lastLine = trimmed.split("\n").pop() ?? trimmed;
  result = JSON.parse(lastLine);
} catch {
  console.error("Failed to parse smoke test output:", output);
  cleanup();
  process.exit(1);
}

const passed =
  result.diff &&
  result.diff.ok === true &&
  result.read &&
  result.read.ok === true;

// ---------------------------------------------------------------------------
// 4. Cleanup
// ---------------------------------------------------------------------------
function cleanup() {
  try {
    rmSync(repoDir, { recursive: true, force: true });
  } catch {
    // best-effort
  }
}

if (!passed) {
  console.error("Smoke test assertions failed:", JSON.stringify(result, null, 2));
  cleanup();
  process.exit(1);
}

console.log("PASS: project-inspector IPC smoke test");
cleanup();
process.exit(0);
