import { copyFile, mkdir, chmod, rm } from "node:fs/promises";
import { existsSync } from "node:fs";
import { join, resolve } from "node:path";

const root = resolve(new URL("..", import.meta.url).pathname);
const src = join(root, "node_modules/@oven/bun-darwin-aarch64/bin/bun");
const outDir = join(root, "build/bin");
const out = join(outDir, "bun");

if (!existsSync(src)) {
  throw new Error(
    `Missing bun binary at ${src}. Run \`npm install\` first.`,
  );
}

await rm(out, { force: true });
await mkdir(outDir, { recursive: true });
await copyFile(src, out);
await chmod(out, 0o755);
console.log(`bun binary staged at ${out}`);
