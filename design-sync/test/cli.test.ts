import test from "node:test";
import assert from "node:assert/strict";
import { parseCliArgs } from "../scripts/design-sync.js";

test("parseCliArgs parses report command with required and optional flags", () => {
  const parsed = parseCliArgs(
    [
      "report",
      "--project-root",
      "/tmp/project",
      "--out",
      "/tmp/out",
      "--format",
      "json",
      "--target",
      "figma"
    ],
    process.cwd()
  );

  assert.equal(parsed.command, "report");
  assert.equal(parsed.target, "figma");
  assert.equal(parsed.format, "json");
  assert.equal(parsed.projectRoot, "/tmp/project");
  assert.equal(parsed.outDir, "/tmp/out");
});

test("parseCliArgs parses push command", () => {
  const parsed = parseCliArgs(
    [
      "push",
      "--project-root",
      "/tmp/project",
      "--target",
      "pen",
      "--variables-path",
      "/tmp/vars.json"
    ],
    process.cwd()
  );

  assert.equal(parsed.command, "push");
  assert.equal(parsed.target, "pen");
  assert.ok(parsed.variablesPath?.endsWith("vars.json"));
});

test("parseCliArgs parses pull command with token-source", () => {
  const parsed = parseCliArgs(
    [
      "pull",
      "--project-root",
      "/tmp/project",
      "--token-source",
      "/tmp/tokens"
    ],
    process.cwd()
  );

  assert.equal(parsed.command, "pull");
  assert.equal(parsed.tokenSource, "/tmp/tokens");
});

test("parseCliArgs throws on missing project-root", () => {
  assert.throws(() => {
    parseCliArgs(["report"], process.cwd());
  }, /Missing required flag: --project-root/);
});

test("parseCliArgs throws on unsupported command", () => {
  assert.throws(() => {
    parseCliArgs(["deploy", "--project-root", "/tmp"], process.cwd());
  }, /Unsupported command: deploy/);
});

test("parseCliArgs throws on invalid target", () => {
  assert.throws(() => {
    parseCliArgs(
      ["report", "--project-root", "/tmp", "--target", "sketch"],
      process.cwd()
    );
  }, /Invalid --target value: sketch/);
});

test("parseCliArgs throws on invalid format", () => {
  assert.throws(() => {
    parseCliArgs(
      ["report", "--project-root", "/tmp", "--format", "xml"],
      process.cwd()
    );
  }, /Invalid --format value: xml/);
});

test("parseCliArgs defaults target to auto and format to both", () => {
  const parsed = parseCliArgs(
    ["report", "--project-root", "/tmp/project"],
    process.cwd()
  );

  assert.equal(parsed.target, "auto");
  assert.equal(parsed.format, "both");
});
