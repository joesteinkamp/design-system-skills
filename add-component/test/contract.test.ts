import test from "node:test";
import assert from "node:assert/strict";
import { mkdtemp, readFile } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { runScaffold } from "../scripts/add-component.js";
import { validateAgainstSchema } from "../scripts/lib/schema-validator.js";

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);

test("generated add-component artifact validates against schema", async () => {
  const outDir = await mkdtemp(path.join(os.tmpdir(), "add-component-contract-"));
  const projectRoot = await mkdtemp(path.join(os.tmpdir(), "add-component-project-"));

  const result = await runScaffold(
    [
      "scaffold",
      "--name",
      "TestButton",
      "--project-root",
      projectRoot,
      "--out",
      outDir,
      "--format",
      "json"
    ],
    {
      now: () => new Date("2026-03-07T00:00:00.000Z")
    }
  );

  assert.equal(result.exitCode, 0, JSON.stringify(result.envelope.warnings));

  const artifactPath = result.envelope.artifacts.find((artifact) =>
    artifact.endsWith("add-component.manifest.v1.json")
  );
  assert.ok(artifactPath, "manifest artifact missing");

  const output = JSON.parse(await readFile(artifactPath, "utf8")) as unknown;
  const schemaPath = path.resolve(__dirname, "..", "references", "manifest-schema.v1.json");
  const schema = JSON.parse(await readFile(schemaPath, "utf8")) as unknown;
  const validation = validateAgainstSchema(schema, output);

  assert.equal(validation.valid, true, validation.errors.join("; "));
});
