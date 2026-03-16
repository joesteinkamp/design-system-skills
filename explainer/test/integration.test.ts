import test from "node:test";
import assert from "node:assert/strict";
import { mkdtemp, readFile, writeFile } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { runExplain } from "../scripts/explainer.js";

function makeMachineSpec() {
  return {
    schema_version: "docs.machine-spec.v1",
    source: { project_root: "/tmp/test", generated_at: "2026-03-07T00:00:00.000Z" },
    components: [
      {
        name: "Button",
        file_path: "src/components/Button.tsx",
        props: [
          { name: "label", type: "string", required: true },
          { name: "variant", type: "\"primary\" | \"secondary\"", required: false },
          { name: "size", type: "\"sm\" | \"md\" | \"lg\"", required: false }
        ],
        variants: [
          { name: "variant", values: ["primary", "secondary"] },
          { name: "size", values: ["sm", "md", "lg"] }
        ],
        status: "stable"
      }
    ]
  };
}

function makeManifest() {
  return [
    { name: "Button", aliases: ["Btn"], status: "stable" }
  ];
}

async function setupFixtures(): Promise<{ tmpDir: string; specPath: string; manifestPath: string }> {
  const tmpDir = await mkdtemp(path.join(os.tmpdir(), "explainer-int-"));
  const specPath = path.join(tmpDir, "machine-spec.json");
  const manifestPath = path.join(tmpDir, "manifest.json");

  await writeFile(specPath, JSON.stringify(makeMachineSpec()), "utf8");
  await writeFile(manifestPath, JSON.stringify(makeManifest()), "utf8");

  return { tmpDir, specPath, manifestPath };
}

test("explains an existing component with found=true", async () => {
  const { tmpDir, specPath, manifestPath } = await setupFixtures();
  const outDir = path.join(tmpDir, "out");

  const result = await runExplain(
    [
      "explain",
      "--query",
      "component Button",
      "--docs-machine",
      specPath,
      "--component-manifest",
      manifestPath,
      "--out",
      outDir,
      "--format",
      "both"
    ],
    { now: () => new Date("2026-03-07T00:00:00.000Z") }
  );

  assert.equal(result.exitCode, 0, JSON.stringify(result.envelope.warnings));
  assert.equal(result.envelope.status, "success");
  assert.equal(result.envelope.skill, "explainer");

  const jsonArtifact = result.envelope.artifacts.find((a) =>
    a.endsWith("explainer.result.v1.json")
  );
  assert.ok(jsonArtifact, "JSON artifact missing");

  const payload = JSON.parse(await readFile(jsonArtifact, "utf8")) as {
    result: { found: boolean; explanation: string };
  };

  assert.equal(payload.result.found, true);
  assert.ok(payload.result.explanation.includes("Button"));
});

test("returns found=false for non-existent component", async () => {
  const { tmpDir, specPath, manifestPath } = await setupFixtures();
  const outDir = path.join(tmpDir, "out-missing");

  const result = await runExplain(
    [
      "explain",
      "--query",
      "component NonExistent",
      "--docs-machine",
      specPath,
      "--component-manifest",
      manifestPath,
      "--out",
      outDir,
      "--format",
      "json"
    ],
    { now: () => new Date("2026-03-07T00:00:00.000Z") }
  );

  assert.equal(result.exitCode, 0);

  const jsonArtifact = result.envelope.artifacts.find((a) =>
    a.endsWith("explainer.result.v1.json")
  );
  assert.ok(jsonArtifact);

  const payload = JSON.parse(await readFile(jsonArtifact, "utf8")) as {
    result: { found: boolean; explanation: string };
  };

  assert.equal(payload.result.found, false);
  assert.ok(payload.result.explanation.includes("NonExistent"));
});

test("explains a convention with built-in knowledge", async () => {
  const { tmpDir } = await setupFixtures();
  const outDir = path.join(tmpDir, "out-convention");

  const result = await runExplain(
    [
      "explain",
      "--query",
      "convention token-tiers",
      "--out",
      outDir,
      "--format",
      "json"
    ],
    { now: () => new Date("2026-03-07T00:00:00.000Z") }
  );

  assert.equal(result.exitCode, 0);

  const jsonArtifact = result.envelope.artifacts.find((a) =>
    a.endsWith("explainer.result.v1.json")
  );
  assert.ok(jsonArtifact);

  const payload = JSON.parse(await readFile(jsonArtifact, "utf8")) as {
    result: { found: boolean; explanation: string; conventions?: string[] };
  };

  assert.equal(payload.result.found, true);
  assert.ok(payload.result.explanation.toLowerCase().includes("tier"));
  assert.ok(Array.isArray(payload.result.conventions));
  assert.ok(payload.result.conventions!.length > 0);
});

test("writes both json and md artifacts", async () => {
  const { tmpDir, specPath, manifestPath } = await setupFixtures();
  const outDir = path.join(tmpDir, "out-both");

  const result = await runExplain(
    [
      "explain",
      "--query",
      "component Button",
      "--docs-machine",
      specPath,
      "--component-manifest",
      manifestPath,
      "--out",
      outDir,
      "--format",
      "both"
    ],
    { now: () => new Date("2026-03-07T00:00:00.000Z") }
  );

  assert.equal(result.exitCode, 0);
  assert.equal(result.envelope.artifacts.length, 2);

  const jsonArtifact = result.envelope.artifacts.find((a) =>
    a.endsWith("explainer.result.v1.json")
  );
  const mdArtifact = result.envelope.artifacts.find((a) =>
    a.endsWith("explainer.summary.md")
  );

  assert.ok(jsonArtifact, "JSON artifact missing");
  assert.ok(mdArtifact, "MD artifact missing");

  const jsonContent = await readFile(jsonArtifact, "utf8");
  assert.ok(jsonContent.length > 0);

  const mdContent = await readFile(mdArtifact, "utf8");
  assert.ok(mdContent.includes("explainer summary"));
});

test("runExplain explains dark-mode convention", async () => {
  const outDir = await mkdtemp(path.join(os.tmpdir(), "explainer-darkmode-"));
  const result = await runExplain([
    "explain", "--query", "convention dark-mode", "--out", outDir, "--format", "json"
  ]);

  assert.equal(result.exitCode, 0);
  assert.equal(result.envelope.status, "success");
  const artifactPath = result.envelope.artifacts.find(a => a.endsWith(".json"));
  assert.ok(artifactPath);
  const manifest = JSON.parse(await readFile(artifactPath, "utf8"));
  assert.equal(manifest.result.found, true);
  assert.ok(manifest.result.explanation.includes("dark"));
});

test("general query lists components", async () => {
  const { tmpDir, specPath } = await setupFixtures();
  const outDir = path.join(tmpDir, "out-general");

  const result = await runExplain(
    [
      "explain",
      "--query",
      "general list",
      "--docs-machine",
      specPath,
      "--out",
      outDir,
      "--format",
      "json"
    ],
    { now: () => new Date("2026-03-07T00:00:00.000Z") }
  );

  assert.equal(result.exitCode, 0);

  const jsonArtifact = result.envelope.artifacts.find((a) =>
    a.endsWith("explainer.result.v1.json")
  );
  assert.ok(jsonArtifact);

  const payload = JSON.parse(await readFile(jsonArtifact, "utf8")) as {
    result: { found: boolean; explanation: string };
  };

  assert.equal(payload.result.found, true);
  assert.ok(payload.result.explanation.includes("Button"));
});
