const { describe, it } = require("node:test");
const assert = require("node:assert/strict");
const { CdbRecordReader } = require("../../lib/record-reader");

// The fields shared by BEAM_FOR/FTR and FOC/FTC in the SOFiSTiK CDB headers.
// The help makes UX..MT3 conditional on results calculated with STAR2 or ASE;
// a force-only record ends immediately after MT2.
const FORCE_FIELDS = ["x", "n", "vy", "vz", "mt", "my", "mz", "mb", "mt2"];
const DEFORMATION_FIELDS = ["ux", "uy", "uz", "phix", "phiy", "phiz", "phiw", "mt3"];
const BEDDING_FIELDS = ["pa", "pt", "pty", "ptz"];
const EAS_FIELDS = [
  "alph_x",
  "beta_x",
  "beta_y",
  "beta_z",
  "beta_w",
  "alph2_x",
  "beta2_x",
  "beta2_y",
  "beta2_z",
  "beta2_w",
];

function form(name, envelope) {
  const names = [
    envelope ? "id" : "nr",
    ...FORCE_FIELDS,
    ...DEFORMATION_FIELDS,
    ...BEDDING_FIELDS,
    ...(envelope ? [] : EAS_FIELDS),
  ];
  return {
    name,
    size: names.length * 4,
    fields: names.map((name, index) => ({
      name,
      offset: index * 4,
      kind: index === 0 ? "i32" : "f32",
      size: 4,
      count: 1,
      ...(name === "x" ? { unit: 1001 } : {}),
      ...(name === "ux" ? { unit: 1003 } : {}),
    })),
  };
}

function readerOf(name, records) {
  const withoutPlate = name === "beamForcesWithoutPlate";
  const forms = [
    form(withoutPlate ? "CDB_BEAM_FTC" : "CDB_BEAM_FOC", true),
    form(withoutPlate ? "CDB_BEAM_FTR" : "CDB_BEAM_FOR", false),
  ];
  const data = Buffer.alloc(records.reduce((total, record) => total + record.length, 0));
  let offset = 0;
  for (const { length, number, x, n, ux = 0 } of records) {
    data.writeInt32LE(number, offset);
    data.writeFloatLE(x, offset + 4);
    data.writeFloatLE(n, offset + 8);
    if (length >= 44) data.writeFloatLE(ux, offset + 40);
    offset += length;
  }
  const layouts = {
    has: (name) => forms.some((form) => form.name === name),
    layout: (name) => forms.find((form) => form.name === name),
    key: () => ({ primary: withoutPlate ? 112 : 102, variants: forms.map(({ name }) => name) }),
  };
  return new CdbRecordReader(
    {
      read: () => ({ data, lengths: Int32Array.from(records.map(({ length }) => length)) }),
    },
    { layouts, siblings: [], version: "2026" },
  );
}

describe("beam force forms", () => {
  for (const name of ["beamForces", "beamForcesWithoutPlate"]) {
    it(`reads force-only envelopes and stations for ${name}`, () => {
      const reader = readerOf(name, [
        { length: 40, number: 0, x: 2, n: 8.5 },
        { length: 40, number: 0, x: 0, n: -15.5 },
        { length: 40, number: 110001, x: 0, n: -5 },
        { length: 40, number: 0, x: 2, n: -5 },
      ]);
      const read = reader.read({ name, secondary: 302 });
      assert.equal(read.count, 2);
      assert.deepEqual(Array.from(read.columns.element), [110001, 110001]);
      assert.deepEqual(Array.from(read.columns.n), [-5, -5]);
      assert.equal(read.columns.ux, undefined);
      assert.equal(read.envelope.max.n, 8.5);
      assert.equal(read.envelope.min.n, -15.5);
      assert.equal(read.envelope.max.ux, undefined);
      assert.equal(read.provenance[0].mode, "variable-tail");
      assert.deepEqual(read.partial.dropped, [
        ...DEFORMATION_FIELDS,
        ...BEDDING_FIELDS,
        ...EAS_FIELDS,
      ]);
      assert.equal(read.partial.assumed, undefined);
      assert.equal(read.fields.find(({ name }) => name === "x").unit, 1001);
    });
  }

  it("preserves missing-deformation provenance across force-only and complete records", () => {
    const reader = readerOf("beamForces", [
      { length: 40, number: 110001, x: 0, n: -5 },
      { length: 128, number: 110002, x: 1, n: -6, ux: 2.5 },
      { length: 72, number: 0, x: 2, n: -6, ux: 3.5 },
    ]);
    const read = reader.read({ name: "beamForces", secondary: 302 });
    assert.deepEqual(Array.from(read.columns.element), [110001, 110002, 110002]);
    assert.deepEqual(Array.from(read.recordLengths), [40, 128, 72]);
    assert.deepEqual(Array.from(read.columns.ux), [0, 2.5, 3.5]);
    assert.ok(read.provenance.find(({ length }) => length === 40).partial.dropped.includes("ux"));
    assert.equal(read.fields.find(({ name }) => name === "ux").unit, 1003);
  });

  for (const length of [36, 44, 64, 68]) {
    it(`refuses the undocumented ${length}-byte form`, () => {
      const reader = readerOf("beamForces", [{ length, number: 110001, x: 0, n: -5 }]);
      assert.throws(
        () => reader.read({ name: "beamForces", secondary: 302 }),
        new RegExp(`${length} bytes`),
      );
    });
  }

  it("reads only documented forces from 64-byte key-112 records and exposes the undecoded tail", () => {
    const reader = readerOf("beamForcesWithoutPlate", [
      { length: 64, number: 0, x: 2, n: 15, ux: 999 },
      { length: 64, number: 0, x: 0, n: -25, ux: -999 },
      { length: 64, number: -110001, x: 1, n: -5, ux: 123 },
      { length: 64, number: 110001, x: 1, n: -6, ux: 456 },
      { length: 40, number: 0, x: 2, n: -6 },
    ]);
    const read = reader.read({ name: "beamForcesWithoutPlate", secondary: 99882 });
    assert.deepEqual(Array.from(read.columns.nr), [-110001, 110001, 0]);
    assert.deepEqual(Array.from(read.columns.element), [110001, 110001, 110001]);
    assert.deepEqual(Array.from(read.columns.n), [-5, -6, -6]);
    assert.deepEqual(Array.from(read.recordLengths), [64, 64, 40]);
    assert.equal(read.columns.ux, undefined);
    assert.equal(read.columns.phiz, undefined);
    assert.equal(read.envelope.max.n, 15);
    assert.equal(read.envelope.min.n, -25);
    assert.equal(read.envelope.max.ux, undefined);
    const form = read.provenance.find(({ length }) => length === 64);
    assert.equal(form.mode, "documented-prefix");
    assert.equal(form.partial.decodedLength, 40);
    assert.equal(form.partial.omittedBytes, 24);
    assert.deepEqual(form.partial.dropped, [
      ...DEFORMATION_FIELDS,
      ...BEDDING_FIELDS,
      ...EAS_FIELDS,
    ]);
    assert.equal(form.partial.assumed, undefined);
  });

  it("does not accept arbitrary key-112 lengths or bypass the exact policy", () => {
    for (const length of [36, 44, 60, 68]) {
      const reader = readerOf("beamForcesWithoutPlate", [{ length, number: 1, x: 0, n: 2 }]);
      assert.throws(
        () => reader.read({ name: "beamForcesWithoutPlate", secondary: 1 }),
        new RegExp(`${length} bytes`),
      );
    }
    const reader = readerOf("beamForcesWithoutPlate", [{ length: 64, number: 1, x: 0, n: 2 }]);
    assert.throws(
      () => reader.read({ name: "beamForcesWithoutPlate", secondary: 1, decodePolicy: "exact" }),
      /64 bytes/,
    );
  });

  it("keeps force-only records subject to the explicitly selected exact policy", () => {
    const reader = readerOf("beamForces", [{ length: 40, number: 110001, x: 0, n: -5 }]);
    assert.throws(
      () => reader.read({ name: "beamForces", secondary: 302, decodePolicy: "exact" }),
      /40 bytes/,
    );
  });
});
