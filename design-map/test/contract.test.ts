import test from "node:test";
import assert from "node:assert/strict";
import { mkdtemp, readFile } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { runMap } from "../scripts/design-map.js";
import { validateAgainstSchema } from "../scripts/lib/schema-validator.js";

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);

const fixturesDir = path.resolve(__dirname, "fixtures");

test("generated design-map manifest validates against schema", async () => {
  const outDir = await mkdtemp(path.join(os.tmpdir(), "design-map-contract-"));
  const inspectManifestPath = path.resolve(fixturesDir, "inspect.manifest.valid.json");
  const componentManifestPath = path.resolve(fixturesDir, "component-manifest.json");
  const docsMachinePath = path.resolve(fixturesDir, "docs-machine.json");

  const result = await runMap(
    [
      "map",
      inspectManifestPath,
      "--out",
      outDir,
      "--format",
      "json",
      "--component-manifest",
      componentManifestPath,
      "--docs-machine",
      docsMachinePath,
      "--cache",
      path.resolve(outDir, ".cache.json")
    ],
    {
      advisor: null,
      now: () => new Date("2026-03-07T00:00:00.000Z")
    }
  );

  assert.equal(result.exitCode, 0, JSON.stringify(result.envelope.warnings));

  const artifactPath = result.envelope.artifacts.find((artifact) =>
    artifact.endsWith("design-map.resolved.v1.json")
  );
  assert.ok(artifactPath, "resolved artifact path missing");

  const output = JSON.parse(await readFile(artifactPath, "utf8")) as unknown;

  const schemaPath = path.resolve(__dirname, "..", "references", "resolved-schema.v1.json");
  const schema = JSON.parse(await readFile(schemaPath, "utf8")) as unknown;
  const validation = validateAgainstSchema(schema, output);

  assert.equal(validation.valid, true, validation.errors.join("; "));
});
