import test from "node:test";
import assert from "node:assert/strict";
import { parseCliArgs } from "../scripts/add-component.js";

test("parseCliArgs parses required and optional flags", () => {
  const parsed = parseCliArgs(
    [
      "scaffold",
      "--name",
      "AlertDialog",
      "--project-root",
      "/tmp/project",
      "--category",
      "feedback",
      "--variants",
      JSON.stringify([{ name: "size", values: ["sm", "md", "lg"] }]),
      "--out",
      "/tmp/out",
      "--format",
      "json"
    ],
    process.cwd()
  );

  assert.equal(parsed.command, "scaffold");
  assert.equal(parsed.name, "AlertDialog");
  assert.equal(parsed.category, "feedback");
  assert.equal(parsed.projectRoot, "/tmp/project");
  assert.equal(parsed.outDir, "/tmp/out");
  assert.equal(parsed.format, "json");
  assert.equal(parsed.variants.length, 1);
  assert.equal(parsed.variants[0].name, "size");
  assert.deepEqual(parsed.variants[0].values, ["sm", "md", "lg"]);
});

test("parseCliArgs defaults category to primitive and format to both", () => {
  const parsed = parseCliArgs(
    [
      "scaffold",
      "--name",
      "Button",
      "--project-root",
      "/tmp/project"
    ],
    "/working"
  );

  assert.equal(parsed.category, "primitive");
  assert.equal(parsed.format, "both");
  assert.equal(parsed.outDir, "/working");
  assert.deepEqual(parsed.variants, []);
});

test("parseCliArgs throws on missing --name", () => {
  assert.throws(
    () =>
      parseCliArgs(
        ["scaffold", "--project-root", "/tmp/project"],
        process.cwd()
      ),
    { message: /Missing required flag: --name/ }
  );
});

test("parseCliArgs throws on missing --project-root", () => {
  assert.throws(
    () =>
      parseCliArgs(
        ["scaffold", "--name", "Button"],
        process.cwd()
      ),
    { message: /Missing required flag: --project-root/ }
  );
});

test("parseCliArgs throws on unsupported command", () => {
  assert.throws(
    () =>
      parseCliArgs(
        ["generate", "--name", "Button", "--project-root", "/tmp"],
        process.cwd()
      ),
    { message: /Unsupported command: generate/ }
  );
});

test("parseCliArgs throws on invalid --category", () => {
  assert.throws(
    () =>
      parseCliArgs(
        [
          "scaffold",
          "--name",
          "Button",
          "--project-root",
          "/tmp",
          "--category",
          "invalid"
        ],
        process.cwd()
      ),
    { message: /Invalid --category value/ }
  );
});
