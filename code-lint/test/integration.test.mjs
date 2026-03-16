import test from "node:test";
import assert from "node:assert/strict";
import { mkdtemp, cp, readFile } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { runLint } from "../scripts/code-lint.mjs";

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);
const fixtureProject = path.resolve(__dirname, "fixtures", "project");

test("runLint publishes report and fails when errors are present", async () => {
  const projectRoot = await mkdtemp(path.join(os.tmpdir(), "code-lint-project-"));
  const outDir = await mkdtemp(path.join(os.tmpdir(), "code-lint-out-"));
  await cp(fixtureProject, projectRoot, { recursive: true });

  const result = await runLint([
    "lint",
    "--project-root",
    projectRoot,
    "--entry-path",
    "src/Button.tsx",
    "--format",
    "both",
    "--out",
    outDir
  ]);

  assert.equal(result.exitCode, 1);
  assert.equal(result.envelope.status, "failure");

  const reportArtifact = result.envelope.artifacts.find((artifact) =>
    artifact.endsWith("code-lint.report.v1.json")
  );
  assert.ok(reportArtifact, "json artifact missing");

  const report = JSON.parse(await readFile(reportArtifact, "utf8"));
  assert.ok(report.summary.errors >= 1);
  assert.ok(report.violations.some((v) => v.rule_id === "a11y/img-alt-required"));
});

test("runLint can enforce max warning threshold", async () => {
  const projectRoot = await mkdtemp(path.join(os.tmpdir(), "code-lint-project-"));
  await cp(fixtureProject, projectRoot, { recursive: true });

  const result = await runLint([
    "lint",
    "--project-root",
    projectRoot,
    "--entry-path",
    "src/Button.tsx",
    "--format",
    "json",
    "--max-warnings",
    "0"
  ]);

  assert.equal(result.exitCode, 1);
  assert.equal(result.envelope.status, "failure");
});
