const { notarize } = require("@electron/notarize");
const { build } = require("../package.json");

exports.default = async function notarizing(context) {
  const { electronPlatformName, appOutDir } = context;
  if (electronPlatformName !== "darwin") return;
  if (!process.env.APPLE_TEAM_ID) {
    console.log("Skipping notarization (no APPLE_TEAM_ID set)");
    return;
  }

  const appName = context.packager.appInfo.productFilename;
  const appPath = `${appOutDir}/${appName}.app`;

  console.log(`Notarizing: ${appPath}`);

  await notarize({
    tool: "notarytool",
    teamId: process.env.APPLE_TEAM_ID,
    appleId: process.env.APPLE_ID,
    appleIdPassword: process.env.APPLE_APP_SPECIFIC_PASSWORD,
    appPath,
  });

  console.log("Notarization complete");
};
