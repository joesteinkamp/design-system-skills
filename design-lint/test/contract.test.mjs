import test from "node:test";
import assert from "node:assert/strict";
import { mkdtemp, readFile } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { runLint } from "../scripts/design-lint.mjs";
import { validateAgainstSchema } from "../scripts/lib/schema-validator.mjs";

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);
const fixturesDir = path.resolve(__dirname, "fixtures");

test("generated design-lint report validates against schema", async () => {
  const outDir = await mkdtemp(path.join(os.tmpdir(), "design-lint-out-"));
  const inspectPath = path.resolve(fixturesDir, "inspect.manifest.valid.json");

  const result = await runLint(
    [
      "lint",
      "--inspect-manifest",
      inspectPath,
      "--target",
      "figma",
      "--out",
      outDir,
      "--format",
      "json"
    ],
    { now: () => new Date("2026-03-08T00:00:00.000Z") }
  );

  const artifactPath = result.envelope.artifacts.find((artifact) =>
    artifact.endsWith("design-lint.report.v1.json")
  );
  assert.ok(artifactPath, "report artifact missing");

  const output = JSON.parse(await readFile(artifactPath, "utf8"));
  const schemaPath = path.resolve(__dirname, "..", "references", "report-schema.v1.json");
  const schema = JSON.parse(await readFile(schemaPath, "utf8"));
  const validation = validateAgainstSchema(schema, output);

  assert.equal(validation.valid, true, validation.errors.join("; "));
});
