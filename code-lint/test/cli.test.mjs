import test from "node:test";
import assert from "node:assert/strict";
import { parseCliArgs, runLint } from "../scripts/code-lint.mjs";

test("parseCliArgs parses required and optional flags", () => {
  const parsed = parseCliArgs([
    "lint",
    "--project-root",
    "/tmp/project",
    "--entry-path",
    "src/Button.tsx",
    "--out",
    "/tmp/out",
    "--format",
    "json",
    "--max-warnings",
    "3"
  ]);

  assert.equal(parsed.projectRoot, "/tmp/project");
  assert.equal(parsed.entryPath, "src/Button.tsx");
  assert.equal(parsed.outDir, "/tmp/out");
  assert.equal(parsed.format, "json");
  assert.equal(parsed.maxWarnings, 3);
});

test("runLint returns failure envelope on missing files", async () => {
  const result = await runLint(["lint", "--project-root", "/tmp/definitely-missing-project"]);
  assert.equal(result.exitCode, 1);
  assert.equal(result.envelope.status, "failure");
  assert.equal(result.envelope.skill, "code-lint");
  assert.ok(Array.isArray(result.envelope.warnings));
});
