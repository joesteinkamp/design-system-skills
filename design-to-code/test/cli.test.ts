import test from "node:test";
import assert from "node:assert/strict";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { parseCliArgs, runBuild } from "../scripts/design-to-code.js";

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);
const fixturesDir = path.resolve(__dirname, "fixtures");

test("parseCliArgs parses required and optional flags", () => {
  const parsed = parseCliArgs(
    [
      "build",
      "--resolved-manifest",
      "./resolved.json",
      "--inspect-manifest",
      "./inspect.json",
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

  assert.equal(parsed.command, "build");
  assert.equal(parsed.target, "figma");
  assert.equal(parsed.format, "json");
  assert.equal(parsed.projectRoot, "/tmp/project");
  assert.equal(parsed.outDir, "/tmp/out");
  assert.ok(parsed.resolvedManifestPath.endsWith("/resolved.json"));
  assert.ok(parsed.inspectManifestPath.endsWith("/inspect.json"));
});

test("runBuild returns failure envelope when inspect manifest is invalid", async () => {
  const invalidInspectPath = path.resolve(fixturesDir, "inspect.manifest.invalid.json");
  const resolvedPath = path.resolve(fixturesDir, "resolved.manifest.valid.json");

  const result = await runBuild([
    "build",
    "--resolved-manifest",
    resolvedPath,
    "--inspect-manifest",
    invalidInspectPath,
    "--project-root",
    path.resolve(fixturesDir)
  ]);

  assert.equal(result.exitCode, 1);
  assert.equal(result.envelope.status, "failure");
  assert.equal(result.envelope.skill, "design-to-code");
  assert.equal(result.envelope.artifacts.length, 0);
  assert.ok(result.envelope.warnings.length > 0);
});
