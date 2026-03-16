import test from "node:test";
import assert from "node:assert/strict";
import { parseCliArgs } from "../scripts/docs.js";

test("parseCliArgs parses required and optional flags", () => {
  const parsed = parseCliArgs(
    [
      "generate",
      "--project-root",
      "/tmp/project",
      "--out",
      "/tmp/out",
      "--format",
      "json",
      "--target",
      "machine",
      "--component",
      "Button"
    ],
    process.cwd()
  );

  assert.equal(parsed.command, "generate");
  assert.equal(parsed.target, "machine");
  assert.equal(parsed.format, "json");
  assert.equal(parsed.projectRoot, "/tmp/project");
  assert.equal(parsed.outDir, "/tmp/out");
  assert.equal(parsed.component, "Button");
});

test("parseCliArgs uses defaults when optional flags omitted", () => {
  const parsed = parseCliArgs(
    [
      "generate",
      "--project-root",
      "/tmp/project"
    ],
    "/working/dir"
  );

  assert.equal(parsed.command, "generate");
  assert.equal(parsed.target, "both");
  assert.equal(parsed.format, "both");
  assert.equal(parsed.outDir, "/working/dir");
  assert.equal(parsed.component, undefined);
});

test("parseCliArgs throws on missing --project-root", () => {
  assert.throws(
    () => parseCliArgs(["generate"], process.cwd()),
    { message: "Missing required flag: --project-root" }
  );
});

test("parseCliArgs throws on unsupported command", () => {
  assert.throws(
    () => parseCliArgs(["build"], process.cwd()),
    { message: "Unsupported command: build" }
  );
});

test("parseCliArgs throws on invalid --target", () => {
  assert.throws(
    () =>
      parseCliArgs(
        ["generate", "--project-root", "/tmp", "--target", "invalid"],
        process.cwd()
      ),
    { message: "Invalid --target value: invalid" }
  );
});

test("parseCliArgs throws on invalid --format", () => {
  assert.throws(
    () =>
      parseCliArgs(
        ["generate", "--project-root", "/tmp", "--format", "xml"],
        process.cwd()
      ),
    { message: "Invalid --format value: xml" }
  );
});

test("parseCliArgs throws on unknown flag", () => {
  assert.throws(
    () =>
      parseCliArgs(
        ["generate", "--project-root", "/tmp", "--unknown", "value"],
        process.cwd()
      ),
    { message: "Unknown flag: --unknown" }
  );
});
