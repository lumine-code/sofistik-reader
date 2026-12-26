const { describe, it } = require("node:test");
const assert = require("node:assert/strict");
const {
  MATERIAL_KINDS,
  envelopeOf,
  mapResult,
  materialKeyOf,
  packedName,
  packedNames,
  packedText,
  secondaryGroupSelection,
} = require("../../lib/results");

function kindOf(mnr) {
  return MATERIAL_KINDS[materialKeyOf(mnr).kind];
}

function packed(text) {
  let value = 0;
  for (let index = 0; index < text.length; index += 1) {
    value |= text.charCodeAt(index) << (index * 8);
  }
  return value >>> 0;
}

function packedUnicode(text, codes) {
  const value = new Uint32Array(codes);
  for (let index = 0; index < text.length; index += 2) {
    const high = index + 1 < text.length ? text.charCodeAt(index + 1) : 0;
    value[index >> 1] = text.charCodeAt(index) | (high << 16);
  }
  return value;
}

describe("packedNames", () => {
  it("reads a run of packs as the one name it is", () => {
    // A load case names itself over seven ints, four ANSI characters to each.
    // Reading only the first is reading four characters of a name.
    const run = ["ASE2", "026-", "4.0.", "709"].map(packed);
    assert.equal(packedNames(run), "ASE2026-4.0.709");
    assert.equal(packedName(run[0]), "ASE2");
  });

  it("ends at the first zero byte, wherever in the run it falls", () => {
    assert.equal(packedNames([packed("AB"), packed("CD")]), "AB");
    assert.equal(packedNames([packed("ABCD"), packed("EF")]), "ABCDEF");
    assert.equal(packedNames([]), "");
    assert.equal(packedNames([0]), "");
  });

  it("keeps a space inside a name and drops the padding around it", () => {
    // The trim is of the whole name, not of each pack, or a space landing on a
    // pack boundary would vanish from the middle of it.
    assert.equal(packedNames([packed("Load"), packed(" cas"), packed("e 1 ")]), "Load case 1");
  });

  it("is what one pack means too", () => {
    assert.equal(packedNames([packed("SO")]), packedName(packed("SO")));
  });
});

describe("packedText", () => {
  it("reads two code units to the int, low half first", () => {
    // "Steel" as SOFiSTiK stores it, taken from a material title in a real
    // database: 0x00740053 is "St", and the zero half of the third int ends it.
    assert.equal(packedText(Uint32Array.of(0x00740053, 0x00650065, 0x0000006c, 0, 0)), "Steel");
    assert.equal(packedText(packedUnicode("Steel", 17)), "Steel");
  });

  it("keeps a code unit that no byte would hold", () => {
    for (const text of ["Brücke Süd", "Przemostienie", "Träger 30°", "мост", "橋梁"]) {
      assert.equal(packedText(packedUnicode(text, 17)), text);
    }
  });

  it("reads a string that fills its field to the last code", () => {
    // Nothing terminates it, so the field width is what says where it ends.
    // sof_lib_ps2cs returns nothing at all for this one.
    const full = "A".repeat(34);
    assert.equal(packedText(packedUnicode(full, 17)), full);
    assert.equal(packedText(packedUnicode("B".repeat(33), 17)), "B".repeat(33));
  });

  it("ends at the first zero half and drops the padding behind it", () => {
    assert.equal(packedText(Uint32Array.of(0)), "");
    assert.equal(packedText(new Uint32Array(0)), "");
    assert.equal(packedText(packedUnicode("Deck  ", 17)), "Deck");
    // A zero low half ends the string even when the int carries a high half.
    assert.equal(packedText(Uint32Array.of(0x00420041, 0x00430000, 0)), "AB");
  });
});

describe("materialKeyOf", () => {
  it("bands a beam result the way the help documents it", () => {
    // 105/LC: negative is a tendon, below 1024 admissible stresses, then the
    // maxima for the solid material, for tendons and for reinforcements.
    assert.equal(kindOf(-7), "tendon");
    assert.equal(materialKeyOf(-7).number, 7);
    assert.equal(kindOf(3), "admissible");
    assert.deepEqual(materialKeyOf(1024 + 5), { kind: 2, number: 5, name: null });
    assert.equal(kindOf(1024 + 5), "material");
    assert.equal(materialKeyOf(2048 + 2).number, 2);
    assert.equal(kindOf(2048 + 2), "tendonMaximum");
    assert.equal(materialKeyOf(3072 + 9).number, 9);
    assert.equal(kindOf(3072 + 9), "reinforcement");
  });

  it("reads the four characters a stress point or a shear cut is named with", () => {
    assert.equal(packedName(packed("SO")), "SO");
    assert.deepEqual(materialKeyOf(packed("SO")), { kind: 5, number: 0, name: "SO" });
    assert.equal(kindOf(packed("SO")), "stressPoint");
    // A shear cut is written with a bar in the first position.
    assert.deepEqual(materialKeyOf(packed("|A1")), { kind: 6, number: 0, name: "A1" });
    assert.equal(kindOf(packed("|A1")), "shearCut");
  });
});

describe("mapResult", () => {
  function decoded(columns, count) {
    return {
      count,
      fields: Object.keys(columns).map((name) => ({ name, kind: "f32", count: 1 })),
      columns,
    };
  }

  it("resolves the element a continued record belongs to", () => {
    // A record numbered 0 continues the element before it: the two banks of a
    // discontinuity share one station.
    const result = decoded({ nr: Int32Array.from([11, 0, 0, 12, 0, 13]) }, 6);
    mapResult({ continuation: true }, result);
    assert.deepEqual(Array.from(result.columns.element), [11, 11, 11, 12, 12, 13]);
    assert.deepEqual(result.fields.at(-1), { name: "element", kind: "i32", count: 1 });
  });

  it("resolves negative left-bank records as their own beam before continuing", () => {
    const result = decoded({ nr: Int32Array.from([-11, 0, 11, 7, -12, 0, 12]) }, 7);
    mapResult({ continuation: true }, result);
    assert.deepEqual(Array.from(result.columns.element), [11, 11, 11, 7, 12, 12, 12]);
    assert.deepEqual(Array.from(result.columns.nr), [-11, 0, 11, 7, -12, 0, 12]);
  });

  it("splits a beam result by what its material number means", () => {
    const result = decoded({ mnr: Int32Array.from([1024 + 3, -4, packed("|A1")]) }, 3);
    mapResult({ materialKey: "mnr" }, result);
    assert.deepEqual(Array.from(result.columns.materialKind), [2, 0, 6]);
    assert.deepEqual(Array.from(result.columns.material), [3, 4, 0]);
    assert.deepEqual(result.columns.materialName, [null, null, "A1"]);
  });

  it("marks the nodes that carry a support reaction", () => {
    // Reactions share the node record and are stored only where a node is
    // supported, so an unsupported node reads as zero throughout.
    const result = decoded(
      {
        px: Float32Array.from([0, 12.5, 0]),
        py: Float32Array.from([0, 0, 0]),
        mz: Float32Array.from([0, 0, -3]),
      },
      3,
    );
    mapResult({ supports: true }, result);
    assert.deepEqual(Array.from(result.columns.supported), [0, 1, 1]);
  });
});

describe("envelopeOf", () => {
  it("returns the leading maximum and minimum as records, not as columns", () => {
    const envelope = envelopeOf({
      record: "CDB_BEAM_FOC",
      count: 2,
      fields: [
        { name: "n", kind: "f32", count: 1 },
        { name: "xyz", kind: "f32", count: 2 },
      ],
      columns: { n: Float32Array.from([9, -4]), xyz: Float32Array.from([1, 2, 3, 4]) },
    });
    assert.deepEqual(envelope, {
      max: { n: 9, xyz: [1, 2] },
      min: { n: -4, xyz: [3, 4] },
      record: "CDB_BEAM_FOC",
    });
    assert.equal(envelopeOf(null), null);
    assert.equal(envelopeOf({ count: 0 }), null);
  });
});

describe("secondaryGroupSelection", () => {
  it("reads a run of individuals and ranges", () => {
    // "21,-23 selects the range (21:23)", and a positive number with nothing
    // negative behind it is one element.
    assert.deepEqual(secondaryGroupSelection([21, -23, 30, 41, -44]), {
      ranges: [
        [21, 23],
        [30, 30],
        [41, 44],
      ],
      references: [],
    });
  });

  it("reads the lead-in forms as references rather than numbers", () => {
    // Which elements a group or a structural line holds is a question only the
    // rest of the database answers, so these cannot be flattened into numbers.
    assert.deepEqual(secondaryGroupSelection([0, 7]).references, [{ kind: "group", number: 7 }]);
    assert.deepEqual(secondaryGroupSelection([0, -1]).references, [{ kind: "all" }]);
    assert.deepEqual(secondaryGroupSelection([0, -31, 12]).references, [
      { kind: "line", number: 12 },
    ]);
    assert.deepEqual(secondaryGroupSelection([0, -30, 1]).references, [
      { kind: "point", number: 1 },
    ]);
    assert.deepEqual(secondaryGroupSelection([0, -32, 5]).references, [
      { kind: "area", number: 5 },
    ]);
    assert.deepEqual(secondaryGroupSelection([0, -33, 9]).references, [
      { kind: "volume", number: 9 },
    ]);
    assert.deepEqual(secondaryGroupSelection([0, -7]).references, [{ kind: "pattern", number: 7 }]);
  });

  it("takes both forms in one list, in the order they were written", () => {
    assert.deepEqual(secondaryGroupSelection([100, -120, 0, 7, 200]), {
      ranges: [
        [100, 120],
        [200, 200],
      ],
      references: [{ kind: "group", number: 7 }],
    });
  });

  it("stops at the padding rather than selecting group zero", () => {
    // The array is 255 long however few numbers were written into it, so a zero
    // followed by a zero is where the writing stopped.
    assert.deepEqual(secondaryGroupSelection([21, -23, 0, 0, 0, 0]), {
      ranges: [[21, 23]],
      references: [],
    });
    assert.deepEqual(secondaryGroupSelection([]), { ranges: [], references: [] });
    assert.deepEqual(secondaryGroupSelection(Int32Array.of(5)), {
      ranges: [[5, 5]],
      references: [],
    });
  });
});
