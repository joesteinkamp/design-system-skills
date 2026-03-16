import test from "node:test";
import assert from "node:assert/strict";
import { mkdtemp, readFile } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { runBuild } from "../scripts/design-to-code.js";
import { validateAgainstSchema } from "../scripts/lib/schema-validator.js";

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);
const fixturesDir = path.resolve(__dirname, "fixtures");

test("generated design-to-code artifact validates against schema", async () => {
  const outDir = await mkdtemp(path.join(os.tmpdir(), "design-to-code-contract-"));
  const projectRoot = await mkdtemp(path.join(os.tmpdir(), "design-to-code-project-"));

  const inspectPath = path.resolve(fixturesDir, "inspect.manifest.valid.json");
  const resolvedPath = path.resolve(fixturesDir, "resolved.manifest.valid.json");
  const componentPath = path.resolve(fixturesDir, "component-manifest.json");
  const docsPath = path.resolve(fixturesDir, "docs-machine.json");

  const result = await runBuild(
    [
      "build",
      "--resolved-manifest",
      resolvedPath,
      "--inspect-manifest",
      inspectPath,
      "--project-root",
      projectRoot,
      "--out",
      outDir,
      "--format",
      "json",
      "--component-manifest",
      componentPath,
      "--docs-machine",
      docsPath
    ],
    {
      now: () => new Date("2026-03-07T00:00:00.000Z")
    }
  );

  assert.equal(result.exitCode, 0, JSON.stringify(result.envelope.warnings));

  const artifactPath = result.envelope.artifacts.find((artifact) =>
    artifact.endsWith("design-to-code.result.v1.json")
  );
  assert.ok(artifactPath, "result artifact missing");

  const output = JSON.parse(await readFile(artifactPath, "utf8")) as unknown;
  const schemaPath = path.resolve(__dirname, "..", "references", "result-schema.v1.json");
  const schema = JSON.parse(await readFile(schemaPath, "utf8")) as unknown;
  const validation = validateAgainstSchema(schema, output);

  assert.equal(validation.valid, true, validation.errors.join("; "));
});
