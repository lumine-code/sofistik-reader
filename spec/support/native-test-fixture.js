const fs = require("node:fs");
const path = require("node:path");
const { resolveInterface } = require("../../lib");

function installedFixture() {
  const directory = process.env.SOFISTIK_TEST_CDB_DIR;
  const databasePath = directory && path.resolve(directory, "main-5.cdb");
  if (process.platform !== "win32" || !databasePath || !fs.existsSync(databasePath)) {
    pending("Requires main-5.cdb in SOFISTIK_TEST_CDB_DIR and Windows.");
    return null;
  }

  const version = process.env.SOFISTIK_TEST_VERSION || "2026";
  const options = { version, edition: "educational" };
  try {
    return { databasePath, options, runtime: resolveInterface(options) };
  } catch (error) {
    if (process.env.SOFISTIK_TEST_VERSION) throw error;
    pending(`Requires the educational SOFiSTiK ${version} CDB interface.`);
    return null;
  }
}

module.exports = { installedFixture };
