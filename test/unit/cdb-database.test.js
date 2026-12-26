const { describe, it, mock } = require("node:test");
const assert = require("node:assert/strict");
const path = require("node:path");
const { CdbDatabase, openDatabase } = require("../../lib");

function fixture() {
  const requests = [];
  const bridge = {
    disposed: false,
    async request(operation, options) {
      requests.push({ operation, options });
      if (operation === "open") return 17;
      if (operation === "records") return { name: options.payload.name, count: 2, columns: {} };
      if (operation === "keys") return Int32Array.from([101, 102]);
      return true;
    },
    dispose() {
      this.disposed = true;
    },
  };
  let factoryCalls = 0;
  const database = openDatabase("models/main.cdb", {
    version: "2026",
    edition: "educational",
    environmentRoot: "installed/sofistik",
    exists: () => true,
    bridgeFactory() {
      factoryCalls += 1;
      return bridge;
    },
  });
  return { bridge, database, requests, factoryCalls: () => factoryCalls };
}

const installRoot = path.join(path.resolve("installed/sofistik"), "2026", "SOFiSTiK 2026");

describe("CdbDatabase", () => {
  it("forwards an explicit envelope omission without changing decoding policy", async () => {
    const { database, requests } = fixture();
    await database.read("beamHingeReactions", 151, { includeEnvelope: false });
    assert.deepEqual(requests.at(-1).options.payload, {
      name: "beamHingeReactions",
      secondary: 151,
      decodePolicy: "variable-tail",
      includeEnvelope: false,
    });
    await assert.rejects(
      database.read("beamHingeReactions", 151, { includeEnvelope: "false" }),
      TypeError,
    );
    await database.dispose();
  });
  it("opens on the first read and hands the worker the resolved interface", async () => {
    const { database, requests, factoryCalls } = fixture();
    assert.equal(factoryCalls(), 0);

    assert.deepEqual(await database.read("nodes"), { name: "nodes", count: 2, columns: {} });
    assert.deepEqual(Array.from(await database.keys("loadCase")), [101, 102]);
    assert.partialDeepStrictEqual(
      await database.read("nodeResults", 101, { decodePolicy: "variable-tail" }),
      { name: "nodeResults" },
    );

    assert.equal(factoryCalls(), 1);
    assert.deepEqual(
      requests.map(({ operation }) => operation),
      ["open", "records", "keys", "records"],
    );
    assert.deepEqual(requests[0].options.payload, {
      databasePath: path.resolve("models/main.cdb"),
      dllPath: path.join(installRoot, "interfaces", "64bit", "sof_cdb_w_edu-2026.dll"),
      // The worker is handed the whole environment, not only this release: a
      // record stored in a form this release does not describe is looked up in
      // the releases installed beside it.
      environmentRoot: path.resolve("installed/sofistik"),
      version: "2026",
      installRoot,
    });
    // A read names the record, the key it is stored under, and whether the
    // caller accepts the fields an older database does store.
    assert.deepEqual(requests.at(-1).options.payload, {
      name: "nodeResults",
      secondary: 101,
      decodePolicy: "variable-tail",
    });
  });

  it("owns one worker bridge per database and disposes it once", async () => {
    const first = fixture();
    const second = fixture();

    await Promise.all([first.database.read("nodes"), second.database.read("nodes")]);
    assert.equal(first.factoryCalls(), 1);
    assert.equal(second.factoryCalls(), 1);
    assert.notEqual(first.bridge, second.bridge);

    await first.database.dispose();
    await first.database.dispose();
    assert.deepEqual(first.requests.at(-1), {
      operation: "close",
      options: { readerId: 17, timeoutMs: 2000 },
    });
    assert.equal(first.bridge.disposed, true);
    // read is async, so a closed database rejects rather than throwing.
    await assert.rejects(first.database.read("nodes"), /closed/i);
  });

  it("validates the runtime selection at the public boundary", () => {
    assert.throws(() => new CdbDatabase("model.inp", {}), /\.cdb path/i);
    assert.throws(() => new CdbDatabase("model.cdb", {}), /version/);
    assert.throws(
      () => new CdbDatabase("model.cdb", { version: "2026", exists: () => false }),
      /not installed/,
    );
  });
});

describe("database shutdown boundaries", () => {
  it("finishes shutdown when opening never responds", async () => {
    let rejectOpen;
    const bridge = {
      request: () =>
        new Promise((_, reject) => {
          rejectOpen = reject;
        }),
      dispose: mock.fn(() => rejectOpen(new Error("Stopped"))),
    };
    const db = openDatabase("model.cdb", {
      version: "2026",
      exists: () => true,
      bridgeFactory: () => bridge,
      shutdownTimeoutMs: 10,
    });
    const read = db.read("nodes");
    const rejection = assert.rejects(read);
    await db.dispose();
    await rejection;
    assert.equal(bridge.dispose.mock.callCount(), 1);
  });
  it("does not issue a record query after disposal starts during opening", async () => {
    let resolveOpen;
    const operations = [];
    const bridge = {
      request(operation) {
        operations.push(operation);
        return operation === "open"
          ? new Promise((resolve) => {
              resolveOpen = resolve;
            })
          : Promise.resolve();
      },
      dispose() {},
    };
    const db = openDatabase("model.cdb", {
      version: "2026",
      exists: () => true,
      bridgeFactory: () => bridge,
    });
    const read = db.read("nodes");
    const dispose = db.dispose();
    resolveOpen(1);
    await assert.rejects(read, /closed/);
    await dispose;
    assert.deepEqual(operations, ["open", "close"]);
  });
  it("rejects an unknown decoding policy before opening native state", async () => {
    const { database, factoryCalls } = fixture();
    await assert.rejects(database.read("nodes", undefined, { decodePolicy: "guess" }), /policy/);
    assert.equal(factoryCalls(), 0);
    await database.dispose();
  });
});
