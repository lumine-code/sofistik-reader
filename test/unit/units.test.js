const { describe, it } = require("node:test");
const assert = require("node:assert/strict");
const { fieldFactor, isKnownUnit, siFactor, storedUnit } = require("../../lib");

describe("units", () => {
  it("keeps material Poisson ratios dimensionless with the 2027 scalar quantity", () => {
    assert.equal(storedUnit(1299), "-");
    for (const name of ["mue", "mue90"]) {
      assert.equal(fieldFactor({ fields: [{ name, unit: 1299 }] }, name), 1);
      assert.equal(fieldFactor({ fields: [{ name }] }, name), 1);
    }
  });

  it("uses storage units rather than display defaults for long distances and crack widths", () => {
    // DATEN's implicit-unit table has distinct CDBASE and Default columns:
    // code1000 stores metres but prints kilometres;1026 stores metres but
    // prints millimetres. Display preferences must not rescale stored values.
    assert.equal(storedUnit(1000), "m");
    assert.equal(siFactor(1000), 1);
    assert.equal(storedUnit(1026), "m");
    assert.equal(siFactor(1026), 1);
  });

  it("converts explicit stiffness units while retaining curvature per metre", () => {
    assert.equal(storedUnit(17), "1/m");
    assert.equal(siFactor(17), 1);
    assert.equal(storedUnit(62), "kN");
    assert.equal(siFactor(62), 1000);
    assert.equal(storedUnit(83), "kNm2");
    assert.equal(siFactor(83), 1000);
  });
  it("converts shear flow from quantity 1153 to newtons per metre", () => {
    assert.equal(storedUnit(1153), "kN/m");
    assert.equal(siFactor(1153), 1000);
  });
  it("passes through what a CDB already stores in SI", () => {
    // The help's own table: lengths, deformations and rotations are stored in
    // metres and radians whatever they are printed in.
    assert.equal(siFactor(1001), 1);
    assert.equal(siFactor(1003), 1);
    assert.equal(siFactor(1004), 1);
    assert.equal(storedUnit(1003), "m");
    assert.equal(storedUnit(1004), "rad");
  });

  it("scales what it does not — a CDB keeps its forces in kilonewtons", () => {
    // This is the whole reason conversion exists. A modulus of 2.1e8 in a CDB
    // is 210 GPa, which is steel, and 2.1e8 N/m2 would be 210 MPa, which is not.
    assert.equal(siFactor(1101), 1000);
    assert.equal(siFactor(1151), 1000);
    assert.equal(siFactor(1152), 1000);
    assert.equal(siFactor(1090), 1000);
    assert.equal(siFactor(1092), 1000);
    assert.equal(siFactor(1095), 1000);
    assert.equal(siFactor(1098), 1000);
    assert.equal(storedUnit(1101), "kN");
    assert.equal(storedUnit(1095), "kN/m");
    assert.equal(storedUnit(1098), "kNm/rad");
    assert.equal(2.1e8 * siFactor(1090), 2.1e11);
  });

  it("says what it does not know rather than guessing a factor", () => {
    assert.equal(isKnownUnit(1003), true);
    assert.equal(isKnownUnit(1189), false);
    assert.throws(() => siFactor(1189), /quantity 1189/);
    assert.throws(
      () => fieldFactor({ fields: [{ name: "value", unit: 1189 }] }, "value"),
      /quantity 1189/,
    );
    assert.equal(storedUnit(1189), null);
    assert.equal(siFactor(undefined), 1);
  });

  it("takes a field's quantity from the read it came in, not from its name", () => {
    // `x` is a length on one record and a station on another, `n` is a normal
    // force. Only the code the layout states can tell them apart.
    const read = {
      fields: [
        { name: "ux", kind: "f32", count: 1, unit: 1003 },
        { name: "n", kind: "f32", count: 1, unit: 1101 },
        { name: "nr", kind: "i32", count: 1 },
      ],
    };
    assert.equal(fieldFactor(read, "ux"), 1);
    assert.equal(fieldFactor(read, "n"), 1000);
    // A field that names no quantity, and a field that is not there at all.
    assert.equal(fieldFactor(read, "nr"), 1);
    assert.equal(fieldFactor(read, "missing"), 1);
    assert.equal(fieldFactor(null, "ux"), 1);
  });
});
