import test from "node:test";
import assert from "node:assert/strict";
import { mkdtemp, readFile } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { runToken } from "../scripts/design-token.js";
import { validateAgainstSchema } from "../scripts/lib/schema-validator.js";

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);

test("create produces a manifest that validates against schema", async () => {
  const outDir = await mkdtemp(path.join(os.tmpdir(), "design-token-contract-out-"));
  const projectRoot = await mkdtemp(path.join(os.tmpdir(), "design-token-contract-project-"));

  const result = await runToken(
    [
      "create",
      "--project-root",
      projectRoot,
      "--tier",
      "primitive",
      "--token-name",
      "color.blue.500",
      "--value",
      "oklch(0.6 0.15 250)",
      "--category",
      "color",
      "--description",
      "Blue 500",
      "--out",
      outDir,
      "--format",
      "json"
    ],
    { now: () => new Date("2026-03-15T00:00:00.000Z") }
  );

  assert.equal(result.exitCode, 0, JSON.stringify(result.envelope.warnings));
  assert.equal(result.envelope.status, "success");
  assert.equal(result.envelope.skill, "design-token");

  const artifactPath = result.envelope.artifacts.find((a) =>
    a.endsWith("design-token.manifest.v1.json")
  );
  assert.ok(artifactPath, "manifest artifact missing");

  const output = JSON.parse(await readFile(artifactPath, "utf8")) as unknown;
  const schemaPath = path.resolve(__dirname, "..", "references", "manifest-schema.v1.json");
  const schema = JSON.parse(await readFile(schemaPath, "utf8")) as unknown;
  const validation = validateAgainstSchema(schema, output);

  assert.equal(validation.valid, true, validation.errors.join("; "));
});
