import test from "node:test";
import assert from "node:assert/strict";
import { parseCliArgs } from "../scripts/design-token.js";

test("parseCliArgs parses create command with all flags", () => {
  const parsed = parseCliArgs(
    [
      "create",
      "--project-root",
      "/tmp/project",
      "--tier",
      "primitive",
      "--token-name",
      "color.primary.500",
      "--value",
      "oklch(0.7 0.15 200)",
      "--category",
      "color",
      "--description",
      "Primary brand color",
      "--references",
      "color.base.blue",
      "--contrast-against",
      "color.neutral.white",
      "--out",
      "/tmp/out",
      "--format",
      "json"
    ],
    process.cwd()
  );

  assert.equal(parsed.command, "create");
  assert.equal(parsed.projectRoot, "/tmp/project");
  assert.equal(parsed.tier, "primitive");
  assert.equal(parsed.tokenName, "color.primary.500");
  assert.equal(parsed.value, "oklch(0.7 0.15 200)");
  assert.equal(parsed.category, "color");
  assert.equal(parsed.description, "Primary brand color");
  assert.equal(parsed.references, "color.base.blue");
  assert.equal(parsed.contrastAgainst, "color.neutral.white");
  assert.equal(parsed.outDir, "/tmp/out");
  assert.equal(parsed.format, "json");
});

test("parseCliArgs parses modify command with required flags", () => {
  const parsed = parseCliArgs(
    [
      "modify",
      "--project-root",
      "/tmp/project",
      "--tier",
      "semantic",
      "--token-name",
      "color.action.primary",
      "--value",
      "oklch(0.65 0.2 250)",
      "--category",
      "color"
    ],
    process.cwd()
  );

  assert.equal(parsed.command, "modify");
  assert.equal(parsed.tier, "semantic");
  assert.equal(parsed.tokenName, "color.action.primary");
  assert.equal(parsed.value, "oklch(0.65 0.2 250)");
  assert.equal(parsed.category, "color");
});

test("parseCliArgs parses list command with minimal flags", () => {
  const parsed = parseCliArgs(
    [
      "list",
      "--project-root",
      "/tmp/project"
    ],
    process.cwd()
  );

  assert.equal(parsed.command, "list");
  assert.equal(parsed.projectRoot, "/tmp/project");
  assert.equal(parsed.format, "both");
});

test("parseCliArgs throws on unsupported command", () => {
  assert.throws(
    () => parseCliArgs(["destroy", "--project-root", "/tmp"], process.cwd()),
    { message: /Unsupported command/ }
  );
});

test("parseCliArgs throws on invalid tier", () => {
  assert.throws(
    () =>
      parseCliArgs(
        ["create", "--project-root", "/tmp", "--tier", "global"],
        process.cwd()
      ),
    { message: /Invalid --tier/ }
  );
});

test("parseCliArgs throws on invalid category", () => {
  assert.throws(
    () =>
      parseCliArgs(
        ["create", "--project-root", "/tmp", "--category", "animation"],
        process.cwd()
      ),
    { message: /Invalid --category/ }
  );
});

test("parseCliArgs throws on missing project-root", () => {
  assert.throws(
    () => parseCliArgs(["create"], process.cwd()),
    { message: /Missing required flag: --project-root/ }
  );
});

test("parseCliArgs throws on unknown flag", () => {
  assert.throws(
    () =>
      parseCliArgs(
        ["create", "--project-root", "/tmp", "--unknown", "val"],
        process.cwd()
      ),
    { message: /Unknown flag/ }
  );
});
