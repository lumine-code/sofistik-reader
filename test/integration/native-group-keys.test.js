const { describe, it } = require("node:test");
const assert = require("node:assert/strict");
const path = require("node:path");
const { CdbDatabase, GROUP_FLAGS } = require("../../lib");
const { loadNativeAddon } = require("../../lib/native-addon");
const { installedFixture } = require("../support/native-test-fixture");

describe("native group key enumeration", () => {
  it("continues past the global zero key to load-case group states", async (t) => {
    const fixture = installedFixture(t);
    if (!fixture) return;
    const { databasePath, options } = fixture;
    const database = new CdbDatabase(databasePath, options);
    try {
      const keys = Array.from(await database.keys("loadCaseGroups"));
      for (const key of [0, 302, 4011, 4012, 5011, 5012]) assert.ok(keys.includes(key));
      assert.equal(keys.filter((key) => key === 0).length, 1);
      const read = await database.read("loadCaseGroups", 4011);
      assert.ok(read.count > 0);
      const index = Array.from(read.columns.ng).findIndex(
        (group, row) => group === 51 && read.columns.typ[row] === 0,
      );
      assert.ok(index >= 0);
      assert.equal(read.columns.inf[index] & GROUP_FLAGS.active, 0);
    } finally {
      await database.dispose();
    }
  });

  it("returns no secondary keys for a missing primary instead of inventing key zero", (t) => {
    const fixture = installedFixture(t);
    if (!fixture) return;
    const { databasePath, runtime } = fixture;
    const previousPath = process.env.PATH;
    let reader;
    try {
      process.env.PATH = [
        path.dirname(runtime.dllPath),
        runtime.installRoot,
        previousPath || "",
      ].join(path.delimiter);
      const { CdbReader } = loadNativeAddon();
      reader = new CdbReader(databasePath, runtime.dllPath);
      assert.deepEqual(Array.from(reader.keys(9999)), []);
      assert.ok(Array.from(reader.keys(11)).includes(0));
    } finally {
      reader?.close();
      if (previousPath === undefined) delete process.env.PATH;
      else process.env.PATH = previousPath;
    }
  });
});
