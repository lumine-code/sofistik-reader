const { describe, it, beforeEach, afterEach, mock } = require("node:test");
const assert = require("node:assert/strict");
const path = require("node:path");
const { EventEmitter } = require("node:events");
const { CdbBridgeClient } = require("../../lib/bridge-client");

function fakeBridge() {
  const child = new EventEmitter();
  child.send = mock.fn();
  child.kill = mock.fn(() => {
    child.emit("exit", 0);
  });
  return {
    child,
    bridge: new CdbBridgeClient({ fork: () => child, requestTimeoutMs: 50, shutdownTimeoutMs: 50 }),
  };
}

describe("CdbBridgeClient lifecycle", () => {
  it("rejects all work and future requests when the worker exits", async () => {
    const { child, bridge } = fakeBridge();
    const first = bridge.request("records");
    const second = bridge.request("keys");
    child.emit("exit", 23);
    await assert.rejects(first, /23/);
    await assert.rejects(second, /23/);
    await assert.rejects(bridge.request("keys"), /23/);
    assert.equal(bridge.pending.size, 0);
    await bridge.dispose();
  });

  it("terminates a stuck native request at its deadline", async () => {
    const { child, bridge } = fakeBridge();
    await assert.rejects(bridge.request("records", { timeoutMs: 10 }), /exceeded/);
    assert.ok(child.kill.mock.callCount() > 0);
    assert.equal(bridge.pending.size, 0);
    await assert.rejects(bridge.request("keys"), /exceeded/);
    await bridge.dispose();
  });

  it("cancels by terminating the process that owns synchronous native state", async () => {
    const { child, bridge } = fakeBridge();
    const controller = new AbortController();
    const result = bridge.request("records", { signal: controller.signal });
    controller.abort(new Error("Cancelled read"));
    await assert.rejects(result, { message: "Cancelled read" });
    assert.ok(child.kill.mock.callCount() > 0);
    assert.equal(bridge.pending.size, 0);
    await bridge.dispose();
  });

  it("cleans up a synchronous send failure", async () => {
    const { child, bridge } = fakeBridge();
    child.send.mock.mockImplementation(() => {
      throw new Error("IPC closed");
    });
    await assert.rejects(bridge.request("records"), { message: "IPC closed" });
    assert.equal(bridge.pending.size, 0);
    await bridge.dispose();
  });
});

describe("real CDB worker IPC", () => {
  let bridge;
  beforeEach(() => {
    bridge = new CdbBridgeClient({
      workerPath: path.join(__dirname, "../fixtures", "worker.js"),
      requestTimeoutMs: 2000,
    });
  });
  afterEach(async () => {
    await bridge.dispose();
  });

  it("clones columns and keys, preserves errors, and closes readers independently", async () => {
    const first = await bridge.request("open");
    const second = await bridge.request("open");
    const read = await bridge.request("records", { readerId: first, payload: { name: "nodes" } });
    assert.deepEqual(Array.from(read.columns.xyz), [1, 2, 3]);
    assert.equal(read.columns.nr instanceof Int32Array, true);
    assert.deepEqual(
      Array.from(await bridge.request("keys", { readerId: second, payload: { name: "loadCase" } })),
      [101, 102],
    );
    const failure = await bridge
      .request("records", { readerId: first, payload: { name: "invalid" } })
      .catch((error) => error);
    assert.equal(failure instanceof RangeError, true);
    assert.equal(failure.code, "ERR_CDB_RECORD_UNAVAILABLE");
    await bridge.request("close", { readerId: first });
    await assert.rejects(
      bridge.request("keys", { readerId: first, payload: { name: "loadCase" } }),
      /closed/,
    );
    assert.equal(
      (await bridge.request("records", { readerId: second, payload: { name: "nodes" } })).count,
      1,
    );
  });

  it("rejects on a worker crash and remains terminal", async () => {
    const readerId = await bridge.request("open");
    await assert.rejects(bridge.request("records", { readerId, payload: { name: "crash" } }));
    await assert.rejects(bridge.request("open"));
  });

  it("kills a blocked native call and completes disposal", async () => {
    const readerId = await bridge.request("open");
    await assert.rejects(
      bridge.request("records", { readerId, payload: { name: "block" }, timeoutMs: 20 }),
      /exceeded/,
    );
    await bridge.dispose();
    assert.equal(bridge.pending.size, 0);
  });
});
