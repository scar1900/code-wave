const { existsSync } = require("node:fs");
const { copyFile, mkdir, readdir } = require("node:fs/promises");
const { join, resolve } = require("node:path");

const projectRoot = resolve(__dirname, "..");

exports.default = async function restoreChangelog(context) {
  if (context.electronPlatformName !== "darwin") return;

  const resourcesPath = join(context.appOutDir, `${context.packager.appInfo.productFilename}.app`, "Contents", "Resources");
  const unpackedModules = join(resourcesPath, "app.asar.unpacked", "node_modules", "@oh-my-pi");
  const srcModules = join(projectRoot, "node_modules", "@oh-my-pi");
  if (!existsSync(unpackedModules) || !existsSync(srcModules)) return;

  const packages = await readdir(unpackedModules, { withFileTypes: true });
  for (const entry of packages) {
    if (!entry.isDirectory()) continue;
    const pkg = entry.name;
    const src = join(srcModules, pkg, "CHANGELOG.md");
    if (!existsSync(src)) continue;
    const dstDir = join(unpackedModules, pkg);
    await copyFile(src, join(dstDir, "CHANGELOG.md"));
    console.log(`[restore-changelog] restored @oh-my-pi/${pkg}/CHANGELOG.md`);
  }
};
