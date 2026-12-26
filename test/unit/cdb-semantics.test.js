const { describe, it } = require("node:test");
const assert = require("node:assert/strict");
const { couplingGroupOf } = require("../../lib");

describe("kinematic constraint group encoding", () => {
  it("reads the group independently of the constraint type and depth", () => {
    assert.equal(couplingGroupOf(550020), 55);
    assert.equal(couplingGroupOf(559920), 55);
    assert.equal(couplingGroupOf(600021), 60);
    assert.equal(couplingGroupOf(9999992), 999);
  });

  it("retains group zero for ungrouped constraints", () => {
    assert.equal(couplingGroupOf(0), 0);
    assert.equal(couplingGroupOf(9920), 0);
  });

  it("rejects invalid packed constraint numbers", () => {
    for (const value of [-1, 550020.5, Infinity, NaN, Number.MAX_SAFE_INTEGER + 1, null, "550020"])
      assert.equal(couplingGroupOf(value), null);
  });
});
