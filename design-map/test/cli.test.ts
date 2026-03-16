import test from "node:test";
import assert from "node:assert/strict";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { parseCliArgs, runMap } from "../scripts/design-map.js";

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);

const fixturesDir = path.resolve(__dirname, "fixtures");

test("parseCliArgs parses required and optional flags", () => {
  const parsed = parseCliArgs(
    [
      "map",
      "./input.json",
      "--out",
      "/tmp/design-map-out",
      "--format",
      "json",
      "--cache",
      "/tmp/design-map-cache.json",
      "--learn",
      "off",
      "--learn-catalog",
      "/tmp/design-learned.json"
    ],
    process.cwd()
  );

  assert.equal(parsed.command, "map");
  assert.equal(parsed.format, "json");
  assert.ok(parsed.inspectManifestPath.endsWith("/input.json"));
  assert.equal(parsed.outDir, "/tmp/design-map-out");
  assert.equal(parsed.cachePath, "/tmp/design-map-cache.json");
  assert.equal(parsed.learn, false);
  assert.equal(parsed.learnCatalogPath, "/tmp/design-learned.json");
});

test("runMap returns failure envelope when inspect manifest is invalid", async () => {
  const invalidManifestPath = path.resolve(fixturesDir, "inspect.manifest.invalid.json");

  const result = await runMap(["map", invalidManifestPath], {
    advisor: null
  });

  assert.equal(result.exitCode, 1);
  assert.equal(result.envelope.status, "failure");
  assert.equal(result.envelope.skill, "design-map");
  assert.equal(result.envelope.artifacts.length, 0);
  assert.ok(result.envelope.warnings.length > 0);
});
