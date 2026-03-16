import test from "node:test";
import assert from "node:assert/strict";
import { access, mkdtemp, readFile } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { runMap } from "../scripts/design-map.js";
import { createFixtureAdvisor } from "../scripts/lib/decider.js";

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);

const fixturesDir = path.resolve(__dirname, "fixtures");

test("runMap resolves manifest and writes both artifacts", async () => {
  const outDir = await mkdtemp(path.join(os.tmpdir(), "design-map-int-"));

  const inspectManifestPath = path.resolve(fixturesDir, "inspect.manifest.valid.json");
  const componentManifestPath = path.resolve(fixturesDir, "component-manifest.json");
  const docsMachinePath = path.resolve(fixturesDir, "docs-machine.json");
  const fixturePath = path.resolve(fixturesDir, "hybrid-overrides.json");
  const advisor = await createFixtureAdvisor(fixturePath);

  const result = await runMap(
    [
      "map",
      inspectManifestPath,
      "--out",
      outDir,
      "--format",
      "both",
      "--component-manifest",
      componentManifestPath,
      "--docs-machine",
      docsMachinePath,
      "--cache",
      path.resolve(outDir, ".cache.json"),
      "--learn",
      "off"
    ],
    {
      advisor,
      now: () => new Date("2026-03-07T00:00:00.000Z")
    }
  );

  assert.equal(result.exitCode, 0, JSON.stringify(result.envelope.warnings));
  assert.equal(result.envelope.status, "success");
  assert.equal(result.envelope.artifacts.length, 2);

  const resolvedArtifact = result.envelope.artifacts.find((artifact) =>
    artifact.endsWith("design-map.resolved.v1.json")
  );
  assert.ok(resolvedArtifact, "expected resolved artifact path");

  const resolved = JSON.parse(await readFile(resolvedArtifact, "utf8")) as {
    decisions: Array<{ unresolved_ref: { node_id: string }; confidence: number }>;
  };
  assert.equal(resolved.decisions.length, 3);

  const componentDecision = resolved.decisions.find(
    (entry) => entry.unresolved_ref.node_id === "1:2"
  );
  assert.equal(componentDecision?.confidence, 0.9);
});

test("runMap applies detached component decision logic from inspect reason_code", async () => {
  const outDir = await mkdtemp(path.join(os.tmpdir(), "design-map-detached-"));
  const inspectManifestPath = path.resolve(
    fixturesDir,
    "inspect.manifest.detached.json"
  );
  const componentManifestPath = path.resolve(fixturesDir, "component-manifest.json");
  const docsMachinePath = path.resolve(fixturesDir, "docs-machine.json");

  const result = await runMap(
    [
      "map",
      inspectManifestPath,
      "--out",
      outDir,
      "--format",
      "both",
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
  const resolvedArtifact = result.envelope.artifacts.find((artifact) =>
    artifact.endsWith("design-map.resolved.v1.json")
  );
  const summaryArtifact = result.envelope.artifacts.find((artifact) =>
    artifact.endsWith("design-map.summary.md")
  );
  assert.ok(resolvedArtifact, "expected resolved artifact path");
  assert.ok(summaryArtifact, "expected summary artifact path");

  const resolved = JSON.parse(await readFile(resolvedArtifact, "utf8")) as {
    decisions: Array<{ path: string; rationale: string }>;
  };
  assert.equal(resolved.decisions.length, 1);
  assert.equal(resolved.decisions[0]?.path, "extend-existing");
  assert.match(resolved.decisions[0]?.rationale ?? "", /Detached frame name/i);

  const summary = await readFile(summaryArtifact, "utf8");
  assert.match(summary, /Detached frame name/i);
});

test("runMap applies fingerprint evidence for unnamed frames", async () => {
  const outDir = await mkdtemp(path.join(os.tmpdir(), "design-map-fingerprint-"));
  const inspectManifestPath = path.resolve(
    fixturesDir,
    "inspect.manifest.fingerprint.json"
  );
  const componentManifestPath = path.resolve(fixturesDir, "component-manifest.json");
  const docsMachinePath = path.resolve(fixturesDir, "docs-machine.json");

  const result = await runMap(
    [
      "map",
      inspectManifestPath,
      "--out",
      outDir,
      "--format",
      "both",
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
  const resolvedArtifact = result.envelope.artifacts.find((artifact) =>
    artifact.endsWith("design-map.resolved.v1.json")
  );
  assert.ok(resolvedArtifact, "expected resolved artifact path");

  const resolved = JSON.parse(await readFile(resolvedArtifact, "utf8")) as {
    decisions: Array<{ path: string; rationale: string; recommended_component?: { name: string } }>;
  };

  assert.equal(resolved.decisions.length, 1);
  assert.equal(resolved.decisions[0]?.path, "extend-existing");
  assert.equal(resolved.decisions[0]?.recommended_component?.name, "Button");
  assert.match(resolved.decisions[0]?.rationale ?? "", /Fingerprint evidence moderately supports/i);
});

test("runMap supports --learn on/off and reports learned artifact only when written", async () => {
  const outDir = await mkdtemp(path.join(os.tmpdir(), "design-map-learn-"));
  const inspectManifestPath = path.resolve(fixturesDir, "inspect.manifest.valid.json");
  const componentManifestPath = path.resolve(fixturesDir, "component-manifest.json");
  const docsMachinePath = path.resolve(fixturesDir, "docs-machine.json");
  const learnOnPath = path.resolve(outDir, "learned-on.json");
  const learnOffPath = path.resolve(outDir, "learned-off.json");

  const learnOnResult = await runMap(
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
      path.resolve(outDir, ".cache-on.json"),
      "--learn",
      "on",
      "--learn-catalog",
      learnOnPath
    ],
    {
      advisor: null,
      now: () => new Date("2026-03-07T00:00:00.000Z")
    }
  );

  assert.equal(learnOnResult.exitCode, 0, JSON.stringify(learnOnResult.envelope.warnings));
  assert.ok(
    learnOnResult.envelope.artifacts.includes(learnOnPath),
    "expected learned catalog artifact when learning is enabled"
  );
  await access(learnOnPath);

  const learnOffResult = await runMap(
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
      path.resolve(outDir, ".cache-off.json"),
      "--learn",
      "off",
      "--learn-catalog",
      learnOffPath
    ],
    {
      advisor: null,
      now: () => new Date("2026-03-07T00:00:00.000Z")
    }
  );

  assert.equal(learnOffResult.exitCode, 0, JSON.stringify(learnOffResult.envelope.warnings));
  assert.equal(learnOffResult.envelope.artifacts.includes(learnOffPath), false);
  await assert.rejects(async () => access(learnOffPath));
});


test("runMap fails with no artifacts for invalid input", async () => {
  const invalidManifestPath = path.resolve(fixturesDir, "inspect.manifest.invalid.json");

  const result = await runMap(["map", invalidManifestPath], {
    advisor: null
  });

  assert.equal(result.exitCode, 1);
  assert.equal(result.envelope.status, "failure");
  assert.equal(result.envelope.artifacts.length, 0);
});
