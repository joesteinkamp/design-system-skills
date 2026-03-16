import test from "node:test";
import assert from "node:assert/strict";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { parseCliArgs, runLint } from "../scripts/design-lint.mjs";

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);
const fixturesDir = path.resolve(__dirname, "fixtures");

test("parseCliArgs parses source and optional flags", () => {
  const parsed = parseCliArgs([
    "lint",
    "https://www.figma.com/design/abc/Example?node-id=1-2",
    "--target",
    "auto",
    "--format",
    "json",
    "--max-warnings",
    "3"
  ]);

  assert.equal(parsed.source, "https://www.figma.com/design/abc/Example?node-id=1-2");
  assert.equal(parsed.target, "auto");
  assert.equal(parsed.format, "json");
  assert.equal(parsed.maxWarnings, 3);
});

test("runLint fails on invalid inspect manifest", async () => {
  const invalidPath = path.resolve(fixturesDir, "inspect.manifest.invalid.json");
  const result = await runLint([
    "lint",
    "--inspect-manifest",
    invalidPath,
    "--target",
    "figma"
  ]);

  assert.equal(result.exitCode, 1);
  assert.equal(result.envelope.status, "failure");
  assert.equal(result.envelope.skill, "design-lint");
});
