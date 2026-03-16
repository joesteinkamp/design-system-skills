import test from "node:test";
import assert from "node:assert/strict";
import { mkdtemp, readFile } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { runLint } from "../scripts/design-lint.mjs";

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);
const fixturesDir = path.resolve(__dirname, "fixtures");

test("runLint emits violations from inspect manifest", async () => {
  const outDir = await mkdtemp(path.join(os.tmpdir(), "design-lint-out-"));
  const inspectPath = path.resolve(fixturesDir, "inspect.manifest.valid.json");

  const result = await runLint([
    "lint",
    "--inspect-manifest",
    inspectPath,
    "--target",
    "figma",
    "--out",
    outDir,
    "--format",
    "both"
  ]);

  assert.equal(result.exitCode, 0);
  assert.equal(result.envelope.status, "success");

  const artifactPath = result.envelope.artifacts.find((artifact) =>
    artifact.endsWith("design-lint.report.v1.json")
  );
  assert.ok(artifactPath, "report artifact missing");

  const report = JSON.parse(await readFile(artifactPath, "utf8"));
  assert.ok(report.violations.length > 0);
  assert.ok(report.violations.some((entry) => entry.rule_id === "spacing/scale"));
});

test("runLint fails when warning threshold is exceeded", async () => {
  const inspectPath = path.resolve(fixturesDir, "inspect.manifest.valid.json");
  const result = await runLint([
    "lint",
    "--inspect-manifest",
    inspectPath,
    "--target",
    "figma",
    "--format",
    "json",
    "--max-warnings",
    "0"
  ]);

  assert.equal(result.exitCode, 1);
  assert.equal(result.envelope.status, "failure");
});
