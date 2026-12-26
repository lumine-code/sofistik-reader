const { describe, it } = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");

const root = path.resolve(__dirname, "../..");
const manifest = JSON.parse(fs.readFileSync(path.join(root, "package.json"), "utf8"));
const readme = fs.readFileSync(path.join(root, "README.md"), "utf8");

describe("sofistik-reader library conventions", () => {
  it("is a Node library without editor or viewer dependencies", () => {
    assert.equal(firstProseLine(readme), manifest.description);
    assert.equal(readme.split(/\r?\n/)[0], `# ${manifest.name.replace("@lumine-code/", "")}`);
    assert.equal(manifest.engines.lumine, undefined);
    assert.equal(manifest.engines.node, ">=24");
    assert.equal(manifest.main, "./lib/index");
    // A library is found through the npm registry, which weighs keywords
    // independently of the name, so unlike an editor package it may echo its own
    // name here.
    assert.ok(manifest.keywords.length >= 3);
    assert.ok(manifest.keywords.length <= 8);
    assert.equal(
      manifest.keywords.every((keyword) => /^[a-z0-9]+(?:-[a-z0-9]+)*$/.test(keyword)),
      true,
    );

    const runtime = fs
      .readdirSync(path.join(root, "lib"))
      .filter((name) => name.endsWith(".js"))
      .map((name) => fs.readFileSync(path.join(root, "lib", name), "utf8"))
      .join("\n");
    assert.doesNotMatch(
      runtime,
      /require\(["'](?:@lumine-code\/)?(?:graviss|lumine)(?:\/[^"']*)?["']\)/i,
    );
  });

  it("ships native build metadata and cross-platform checks", () => {
    assert.equal(fs.existsSync(path.join(root, "binding.gyp")), true);
    assert.equal(fs.existsSync(path.join(root, "src", "cdb-reader.cc")), true);
    const workflows = path.join(root, ".github", "workflows");
    const ci = fs.readFileSync(path.join(workflows, "ci.yml"), "utf8");
    assert.match(ci, /ubuntu-latest/);
    assert.match(ci, /macos-latest/);
    assert.match(ci, /windows-latest/);
    assert.match(ci, /npm pack --dry-run/);
    assert.match(ci, /workflow_call:/);
    const release = fs.readFileSync(path.join(workflows, "publish.yml"), "utf8");
    assert.match(release, /name: Validate release/);
    assert.match(release, /uses: \.\/\.github\/workflows\/ci\.yml/);
    assert.match(release, /contents: read/);
    assert.doesNotMatch(release, /\b(?:npm|lpm)\s+publish\b|registry-url:|id-token:\s*write/);
  });
});

function firstProseLine(markdown) {
  return markdown
    .split(/\r?\n/)
    .slice(1)
    .find((line) => line.trim());
}
