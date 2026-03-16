import test from "node:test";
import assert from "node:assert/strict";
import { mkdtemp, mkdir, writeFile, readFile } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { runSync } from "../scripts/design-sync.js";
import { validateAgainstSchema } from "../scripts/lib/schema-validator.js";

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);

test("generated design-sync report validates against schema", async () => {
  const outDir = await mkdtemp(path.join(os.tmpdir(), "design-sync-contract-"));
  const projectRoot = await mkdtemp(path.join(os.tmpdir(), "design-sync-project-"));

  const tokensDir = path.resolve(projectRoot, "tokens");
  await mkdir(tokensDir, { recursive: true });
  await writeFile(
    path.resolve(tokensDir, "colors.json"),
    JSON.stringify({
      "color-primary": "#FF0000",
      "color-secondary": "#00FF00",
      "spacing-sm": "8px"
    }),
    "utf8"
  );

  const variablesPath = path.resolve(projectRoot, "design-variables.json");
  await writeFile(
    variablesPath,
    JSON.stringify({
      "color-primary": "#FF0000",
      "color-accent": "#0000FF",
      "spacing-sm": "8px"
    }),
    "utf8"
  );

  const result = await runSync(
    [
      "report",
      "--project-root",
      projectRoot,
      "--variables-path",
      variablesPath,
      "--out",
      outDir,
      "--format",
      "json"
    ],
    { now: () => new Date("2026-03-15T00:00:00.000Z") }
  );

  assert.equal(result.exitCode, 0, JSON.stringify(result.envelope.warnings));

  const artifactPath = result.envelope.artifacts.find((artifact) =>
    artifact.endsWith("design-sync.report.v1.json")
  );
  assert.ok(artifactPath, "report artifact missing");

  const output = JSON.parse(await readFile(artifactPath, "utf8")) as unknown;
  const schemaPath = path.resolve(__dirname, "..", "references", "report-schema.v1.json");
  const schema = JSON.parse(await readFile(schemaPath, "utf8")) as unknown;
  const validation = validateAgainstSchema(schema, output);

  assert.equal(validation.valid, true, validation.errors.join("; "));
});
