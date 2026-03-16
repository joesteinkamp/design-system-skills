import test from "node:test";
import assert from "node:assert/strict";
import { parseCliArgs } from "../scripts/explainer.js";

test("parseCliArgs parses --query and optional flags", () => {
  const parsed = parseCliArgs(
    [
      "explain",
      "--query",
      "component Button",
      "--docs-machine",
      "./machine-spec.json",
      "--component-manifest",
      "./manifest.json",
      "--out",
      "/tmp/out",
      "--format",
      "json"
    ],
    process.cwd()
  );

  assert.equal(parsed.command, "explain");
  assert.equal(parsed.query, "component Button");
  assert.equal(parsed.format, "json");
  assert.equal(parsed.outDir, "/tmp/out");
  assert.ok(parsed.docsMachinePath?.endsWith("/machine-spec.json"));
  assert.ok(parsed.componentManifestPath?.endsWith("/manifest.json"));
});

test("parseCliArgs uses defaults for optional flags", () => {
  const parsed = parseCliArgs(
    ["explain", "--query", "convention cva"],
    "/tmp/work"
  );

  assert.equal(parsed.command, "explain");
  assert.equal(parsed.query, "convention cva");
  assert.equal(parsed.format, "both");
  assert.equal(parsed.outDir, "/tmp/work");
  assert.equal(parsed.docsMachinePath, undefined);
  assert.equal(parsed.componentManifestPath, undefined);
});

test("parseCliArgs throws on missing --query", () => {
  assert.throws(
    () => parseCliArgs(["explain"], process.cwd()),
    /Missing required flag: --query/
  );
});

test("parseCliArgs throws on unsupported command", () => {
  assert.throws(
    () => parseCliArgs(["build", "--query", "component Button"], process.cwd()),
    /Unsupported command: build/
  );
});

test("parseCliArgs throws on unknown flag", () => {
  assert.throws(
    () => parseCliArgs(["explain", "--query", "component Button", "--unknown", "val"], process.cwd()),
    /Unknown flag: --unknown/
  );
});
