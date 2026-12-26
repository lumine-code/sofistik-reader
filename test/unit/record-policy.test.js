const { describe, it } = require("node:test");
const assert = require("node:assert/strict");
const { decodeKind } = require("../../lib/record-policy");

function layout(size = 12, offset = 4) {
  return {
    name: "TEST",
    size,
    fields: [
      { name: "nr", kind: "i32", offset: 0, size: 4, count: 1 },
      { name: "values", kind: "f32", offset, size: 4, count: (size - offset) / 4 },
    ],
  };
}
function read(lengths) {
  const data = Buffer.alloc(lengths.reduce((sum, value) => sum + value, 0));
  let offset = 0;
  lengths.forEach((length, index) => {
    data.writeInt32LE(index + 1, offset);
    for (let at = 4; at < length; at += 4) data.writeFloatLE(index * 10 + at, offset + at);
    offset += length;
  });
  return { data, lengths: Int32Array.from(lengths) };
}
function context(siblings = []) {
  return { version: "2026", layouts: { layout: () => layout() }, siblings: () => siblings };
}
function sibling(version, form) {
  return { version, layouts: { has: () => true, layout: () => form } };
}

describe("CDB decode policies", () => {
  it("uses a described sibling form before a variable tail or assumed prefix", () => {
    const earlier = layout(16, 8);
    const decoded = decodeKind(context([sibling("2024", earlier)]), layout(), read([16]), {
      decodePolicy: "assumed-prefix",
    });
    assert.deepEqual(Array.from(decoded.columns.values), [8, 12]);
    assert.deepEqual(decoded.provenance, [
      { length: 16, count: 1, mode: "exact", version: "2024" },
    ]);
  });

  it("merges every described form in original order without losing larger records", () => {
    const decoded = decodeKind(
      context([sibling("2024", layout(16))]),
      layout(),
      read([8, 12, 16]),
      { variableTail: { before: "values", step: 4 } },
    );
    assert.equal(decoded.count, 3);
    assert.deepEqual(Array.from(decoded.columns.nr), [1, 2, 3]);
    assert.deepEqual(Array.from(decoded.recordLengths), [8, 12, 16]);
    assert.deepEqual(Array.from(decoded.columns.values), [4, 0, 0, 14, 18, 0, 24, 28, 32]);
    assert.deepEqual(decoded.skipped, []);
    assert.deepEqual(
      decoded.provenance.map(({ mode }) => mode),
      ["variable-tail", "exact", "exact"],
    );
  });

  it("refuses an unknown larger record even when other records decode", () => {
    assert.throws(
      () =>
        decodeKind(context(), layout(), read([8, 12, 16]), {
          variableTail: { before: "values", step: 4 },
        }),
      /16 bytes/,
    );
  });

  it("allows only catalogued variable tails", () => {
    assert.throws(() => decodeKind(context(), layout(), read([8])), /8 bytes/);
    const known = decodeKind(context(), layout(), read([8]), {
      variableTail: { before: "values", step: 4 },
    });
    assert.equal(known.provenance[0].mode, "variable-tail");
    assert.equal(known.partial.assumed, undefined);
  });

  it("refuses known short forms under the exact policy", () => {
    assert.throws(
      () =>
        decodeKind(context(), layout(), read([8]), {
          decodePolicy: "exact",
          variableTail: { before: "values" },
        }),
      /8 bytes/,
    );
  });

  it("marks an explicitly requested guessed prefix", () => {
    const decoded = decodeKind(context(), layout(), read([8]), { decodePolicy: "assumed-prefix" });
    assert.equal(decoded.partial.assumed, true);
    assert.equal(decoded.provenance[0].mode, "assumed-prefix");
  });

  it("reports an unclassified optional part instead of discarding it", () => {
    const decoded = decodeKind(context(), layout(), read([16]), {
      isolated: true,
      allowUnclassified: true,
    });
    assert.equal(decoded.count, 0);
    assert.deepEqual(decoded.skipped, [{ length: 16, count: 1 }]);
    assert.deepEqual(decoded.provenance, [
      { length: 16, count: 1, mode: "unclassified", version: "2026" },
    ]);
    assert.throws(
      () =>
        decodeKind(context(), layout(), read([16]), {
          isolated: true,
          allowUnclassified: true,
          decodePolicy: "exact",
        }),
      /16 bytes/,
    );
  });

  it("keeps other union kinds out of this kind's columns", () => {
    const decoded = decodeKind(context(), layout(), read([12, 8]), {
      claims: new Map([[8, ["OTHER"]]]),
    });
    assert.equal(decoded.count, 1);
    assert.deepEqual(decoded.skipped, [{ length: 8, count: 1 }]);
  });

  it("refuses ambiguous placement rather than selecting a release arbitrarily", () => {
    assert.throws(
      () =>
        decodeKind(
          context([sibling("2024", layout(16, 4)), sibling("2025", layout(16, 8))]),
          layout(),
          read([16]),
        ),
      /ambiguous/,
    );
  });

  it("decodes an unaligned double through the portable reader", () => {
    const { decodeRecords } = require("../../lib/record-decoder");
    const data = Buffer.alloc(28);
    data.writeDoubleLE(2.5, 8);
    data.writeDoubleLE(3.5, 20);
    const form = {
      name: "DOUBLE",
      size: 12,
      fields: [{ name: "value", kind: "f64", offset: 4, count: 1, size: 8 }],
    };
    const decoded = decodeRecords(form, {
      data: data.subarray(4),
      lengths: Int32Array.from([12, 12]),
    });
    assert.deepEqual(Array.from(decoded.columns.value), [2.5, 3.5]);
  });
});
