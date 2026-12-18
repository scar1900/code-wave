---
name: project-decision-memory
description: Use when the user explicitly asks to add, update, or remove a project decision memory (项目决策记忆, 项目记忆, 记到项目记忆, 加入项目记忆). Writes the decision into the home-scoped memory markdown for the current project.
---

# Project decision memory

The chat model has no memory-write tool. When the user explicitly asks to record a project decision, write it yourself into the sharpshooter markdown files. Do not tell the user you cannot add it, and do not wait for the background extractor.

Ordinary corrections, bug reports, and implementation requests are not this skill. Use it only when the user asks to add, change, or delete a project decision memory.

## Where the files live

Memories are per project and never go in the git repo. The bank id is derived from the session working directory (the directory Code Wave opened), not the git root and not a realpath.

Resolve the bank with `bun` (Node's hash will not match):

```bash
bun -e '
const path = require("path");
const cwd = process.cwd();
function limit(name) {
  if (name.length <= 64) return name;
  const hash = Bun.hash(name).toString(36);
  const prefixLength = Math.max(1, 63 - hash.length);
  const prefix = name.slice(0, prefixLength).replace(/-+$/g, "") || "bank";
  return prefix + "-" + hash;
}
function sanitize(value) {
  const raw = String(value ?? "").trim();
  if (!raw) return undefined;
  const sanitized = raw.replace(/[^a-zA-Z0-9_-]+/g, "-").replace(/^-+|-+$/g, "");
  return sanitized ? limit(sanitized) : undefined;
}
const projectRoot = path.resolve(cwd);
const project = sanitize(path.basename(projectRoot)) ?? "default";
const bankId = limit(project + "-" + Bun.hash(projectRoot).toString(36));
const xdg = process.env.XDG_STATE_HOME;
const fs = require("fs");
const root = xdg && fs.existsSync(path.join(xdg, "omp"))
  ? path.join(xdg, "omp", "memories", "sharpshooter")
  : path.join(process.env.HOME, ".omp", "agent", "memories", "sharpshooter");
console.log(path.join(root, bankId));
'
```

That directory holds only these three files:

- `architecture.md` — component boundaries, chosen abstractions, protocol or storage direction, explicit "X over Y".
- `product.md` — behavior, UX, defaults, scope, naming, workflow.
- `style.md` — visual language, presentation, typography, prose or voice rules.

Create the directory if it is missing. Do not edit `queue/`, `state.json`, or `consolidate.lock`.

## How to write

1. If the user has not stated the decision, ask for the rule before writing.
2. Read all three files first. Put the decision in exactly one file. If the user names the file, use that one.
3. Keep every unrelated bullet. Add or replace only the decision they asked about. A later automatic consolidation rewrites these files and keeps bullets that still read as standing rules, so write a rule a fresh agent can follow, not a task note.
4. One timeless normative line per bullet, under a short `##` section. No "the user wants", "currently", "for now", file paths, line numbers, or symbol names. Product words (composer, status bar, guild chat) are fine.
5. Stay under 120 lines per file.
6. After writing, tell the user the file path and the bullet you added. It is injected on the next new session, not this one.
