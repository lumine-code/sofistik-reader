const { describe, it, mock } = require("node:test");
const assert = require("node:assert/strict");
const { CdbDatabase, fieldFactor } = require("../../lib");
const { recordLayoutsFor } = require("../../lib/record-layouts");
const { CdbRecordReader } = require("../../lib/record-reader");
const { installedFixture } = require("../support/native-test-fixture");

describe("native member result records", () => {
  it("reads dimensionless Poisson ratios from the selected release's material records", async (t) => {
    const fixture = installedFixture(t);
    if (!fixture) return;
    const database = new CdbDatabase(fixture.databasePath, fixture.options);
    try {
      const { steel } = await database.read("material", 1);
      assert.ok(Math.abs(steel.columns.mue[0] * fieldFactor(steel, "mue") - 0.3) < 0.5 * 10 ** -6);
      assert.equal(fieldFactor(steel, "mue90"), 1);
    } finally {
      await database.dispose();
    }
  });

  it("decodes real short stress and key-112 records while omitting incompatible hinge summaries", async (t) => {
    const fixture = installedFixture(t);
    if (!fixture) return;
    const database = new CdbDatabase(fixture.databasePath, fixture.options);
    try {
      const stress = await database.read("beamStresses", 151, { includeEnvelope: false });
      assert.ok(stress.count > 1000);
      assert.ok(stress.omittedEnvelope.count > 2);
      assert.ok(stress.columns.element[0] > 0);
      assert.equal(
        stress.provenance.some(({ length, mode }) => length === 36 && mode === "variable-tail"),
        true,
      );
      const forces = await database.read("beamForcesWithoutPlate", 99882, {
        includeEnvelope: false,
      });
      assert.equal(forces.count, 2);
      assert.deepEqual(Array.from(forces.columns.element), [720092, 720092]);
      const short = forces.provenance.find(({ length }) => length === 64);
      assert.equal(short.mode, "documented-prefix");
      assert.ok(short.partial.dropped.includes("ux"));
      assert.equal(short.partial.omittedBytes, 24);
      const hinges = await database.read("beamHingeReactions", 151, { includeEnvelope: false });
      assert.equal(hinges.count, 0);
      assert.deepEqual(hinges.omittedEnvelope, { count: 2, lengths: [92, 92] });
    } finally {
      await database.dispose();
    }
  });

  it("reads stiffness and hinge fields at the installed official header offsets", (t) => {
    const fixture = installedFixture(t);
    if (!fixture) return;
    const layouts = recordLayoutsFor(fixture.runtime.installRoot);
    for (const sample of [
      {
        name: "beamStiffness",
        record: "CDB_BEAM_STI",
        primary: 103,
        values: { nr: 17, x: 1.5, ea: 1234, eiy: 5678, ccw: 0.25 },
      },
      {
        name: "beamHingeReactions",
        record: "CDB_BEAM_HRC",
        primary: 111,
        values: { nr: 17, typ: 15, mtyp: 1, x: 1.5, reac: -12.5, stv: [0.25, 0.5, 0.75] },
      },
    ]) {
      const layout = layouts.layout(sample.record);
      const data = Buffer.alloc(layout.size);
      for (const [name, value] of Object.entries(sample.values)) {
        const field = layout.fields.find((field) => field.name === name);
        (Array.isArray(value) ? value : [value]).forEach((number, index) => {
          data[field.kind === "i32" ? "writeInt32LE" : "writeFloatLE"](
            number,
            field.offset + index * field.size,
          );
        });
      }
      const native = {
        read: mock.fn(() => ({ data, lengths: Int32Array.of(layout.size) })),
      };
      const reader = new CdbRecordReader(native, {
        layouts,
        siblings: [],
        version: fixture.runtime.version,
      });
      const read = reader.read({ name: sample.name, secondary: 1 });
      assert.deepEqual(
        native.read.mock.calls.map((call) => call.arguments),
        [[sample.primary, 1, layout.size]],
      );
      assert.equal(read.count, 1);
      for (const [name, value] of Object.entries(sample.values)) {
        const expected = Array.isArray(value) ? value : [value];
        assert.deepEqual(Array.from(read.columns[name]).slice(0, expected.length), expected);
      }
    }
  });
});
