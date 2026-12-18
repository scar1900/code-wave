// Electron main starts this script with the bundled Bun executable to bypass Node 24's
// ERR_UNSUPPORTED_NODE_MODULES_TYPE_STRIPPING restriction for .ts files in node_modules.
// The SDK worktree module must execute on the Bun side of this stdio JSON-lines bridge.
import * as readline from "node:readline";
import * as worktree from "@oh-my-pi/pi-coding-agent/task/worktree";

const methods = {
  getRepoRoot: worktree.getRepoRoot,
  captureBaseline: worktree.captureBaseline,
  parseIsolationMode: worktree.parseIsolationMode,
  ensureIsolation: worktree.ensureIsolation,
  captureDeltaPatch: worktree.captureDeltaPatch,
  commitToBranch: worktree.commitToBranch,
  mergeTaskBranches: worktree.mergeTaskBranches,
  branchExists,
  applyNestedPatches: worktree.applyNestedPatches,
  cleanupTaskBranches: worktree.cleanupTaskBranches,
  cleanupIsolation: worktree.cleanupIsolation,
};

/** True when `branchName` resolves to a commit in the repository. */
async function branchExists(repoRoot, branchName) {
  const result = Bun.spawnSync(
    ["git", "-C", repoRoot, "rev-parse", "--verify", "--quiet", "--end-of-options", `${branchName}^{commit}`],
    { stdout: "ignore", stderr: "ignore" },
  );
  return result.exitCode === 0;
}

const input = readline.createInterface({ input: process.stdin });

for await (const line of input) {
  void handleRequest(line);
}

async function handleRequest(line) {
  let request;

  try {
    request = JSON.parse(line);
  } catch (error) {
    writeResponse({
      id: null,
      ok: false,
      error: {
        message: String(error?.message ?? error),
        name: error?.name ?? "Error",
        stack: error?.stack,
      },
    });
    return;
  }

  const { id, method, args } = request;
  const fn = methods[method];

  if (!fn) {
    writeResponse({
      id,
      ok: false,
      error: {
        message: `Unknown method: ${method}`,
        name: "UnknownMethodError",
      },
    });
    return;
  }

  try {
    const result = await fn(...args);
    writeResponse({ id, ok: true, value: result === undefined ? null : result });
  } catch (error) {
    const rawMessage = String(error?.message ?? error);
    // Baseline capture over huge untracked trees can exhaust the JSC heap
    // mid-request; surface an actionable hint instead of the bare OOM text.
    const message = /out of memory/i.test(rawMessage)
      ? `${rawMessage} — the project baseline (likely many/large untracked files) exceeded the isolation helper's memory. Commit or .gitignore untracked files, then retry.`
      : rawMessage;
    writeResponse({
      id,
      ok: false,
      error: {
        message,
        name: error?.name ?? "Error",
        stack: error?.stack,
      },
    });
  }
}

function writeResponse(response) {
  process.stdout.write(`${JSON.stringify(response)}\n`);
}
