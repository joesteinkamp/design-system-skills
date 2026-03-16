import test from "node:test";
import assert from "node:assert/strict";
import { mkdtemp, readFile, stat } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { runScaffold } from "../scripts/add-component.js";

test("runScaffold generates all component files", async () => {
  const outDir = await mkdtemp(path.join(os.tmpdir(), "add-component-out-"));
  const projectRoot = await mkdtemp(path.join(os.tmpdir(), "add-component-project-"));

  const result = await runScaffold(
    [
      "scaffold",
      "--name",
      "AlertDialog",
      "--project-root",
      projectRoot,
      "--category",
      "feedback",
      "--variants",
      JSON.stringify([{ name: "size", values: ["sm", "md", "lg"] }]),
      "--out",
      outDir,
      "--format",
      "both"
    ],
    { now: () => new Date("2026-03-07T00:00:00.000Z") }
  );

  assert.equal(result.exitCode, 0, JSON.stringify(result.envelope.warnings));
  assert.equal(result.envelope.status, "success");
  assert.equal(result.envelope.skill, "add-component");

  const componentDir = path.resolve(projectRoot, "src", "components", "AlertDialog");

  const componentFile = await stat(path.resolve(componentDir, "AlertDialog.tsx"));
  assert.ok(componentFile.isFile());

  const testFile = await stat(path.resolve(componentDir, "AlertDialog.test.tsx"));
  assert.ok(testFile.isFile());

  const storyFile = await stat(path.resolve(componentDir, "AlertDialog.stories.tsx"));
  assert.ok(storyFile.isFile());

  const figmaFile = await stat(path.resolve(componentDir, "AlertDialog.figma.tsx"));
  assert.ok(figmaFile.isFile());

  const tokensFile = await stat(
    path.resolve(componentDir, "tokens", "AlertDialog.tokens.json")
  );
  assert.ok(tokensFile.isFile());
});

test("runScaffold manifest lists all generated files", async () => {
  const outDir = await mkdtemp(path.join(os.tmpdir(), "add-component-manifest-"));
  const projectRoot = await mkdtemp(path.join(os.tmpdir(), "add-component-project-"));

  const result = await runScaffold(
    [
      "scaffold",
      "--name",
      "NavBar",
      "--project-root",
      projectRoot,
      "--category",
      "navigation",
      "--out",
      outDir,
      "--format",
      "json"
    ],
    { now: () => new Date("2026-03-07T00:00:00.000Z") }
  );

  assert.equal(result.exitCode, 0, JSON.stringify(result.envelope.warnings));

  const artifactPath = result.envelope.artifacts.find((a) =>
    a.endsWith("add-component.manifest.v1.json")
  );
  assert.ok(artifactPath);

  const manifest = JSON.parse(await readFile(artifactPath, "utf8")) as {
    generated_files: Array<{ path: string; kind: string }>;
    component: { name: string; category: string };
  };

  assert.equal(manifest.component.name, "NavBar");
  assert.equal(manifest.component.category, "navigation");

  const kinds = manifest.generated_files.map((f) => f.kind);
  assert.ok(kinds.includes("component"), "missing component file");
  assert.ok(kinds.includes("test"), "missing test file");
  assert.ok(kinds.includes("story"), "missing story file");
  assert.ok(kinds.includes("figma-binding"), "missing figma-binding file");
  assert.ok(kinds.includes("tokens"), "missing tokens file");

  assert.ok(manifest.generated_files.length >= 5);
});

test("runScaffold writes both json and md artifacts", async () => {
  const outDir = await mkdtemp(path.join(os.tmpdir(), "add-component-both-"));
  const projectRoot = await mkdtemp(path.join(os.tmpdir(), "add-component-project-"));

  const result = await runScaffold(
    [
      "scaffold",
      "--name",
      "SidePanel",
      "--project-root",
      projectRoot,
      "--out",
      outDir,
      "--format",
      "both"
    ],
    { now: () => new Date("2026-03-07T00:00:00.000Z") }
  );

  assert.equal(result.exitCode, 0, JSON.stringify(result.envelope.warnings));
  assert.equal(result.envelope.artifacts.length, 2);

  const jsonArtifact = result.envelope.artifacts.find((a) =>
    a.endsWith("add-component.manifest.v1.json")
  );
  assert.ok(jsonArtifact);

  const mdArtifact = result.envelope.artifacts.find((a) =>
    a.endsWith("add-component.summary.md")
  );
  assert.ok(mdArtifact);

  const summaryContent = await readFile(mdArtifact, "utf8");
  assert.match(summaryContent, /add-component summary/);
  assert.match(summaryContent, /SidePanel/);
});

test("runScaffold with --dry-run does not write component files", async () => {
  const projectRoot = await mkdtemp(path.join(os.tmpdir(), "add-component-dryrun-"));
  const outDir = await mkdtemp(path.join(os.tmpdir(), "add-component-dryrun-out-"));

  const result = await runScaffold(
    [
      "scaffold",
      "--name",
      "DryButton",
      "--project-root",
      projectRoot,
      "--out",
      outDir,
      "--format",
      "json",
      "--dry-run"
    ],
    { now: () => new Date("2026-03-07T00:00:00.000Z") }
  );

  assert.equal(result.exitCode, 0);
  assert.equal(result.envelope.status, "success");
  // Artifacts should still list what would be written
  assert.ok(result.envelope.artifacts.length > 0);
  // But the component file should NOT exist
  const componentDir = path.resolve(projectRoot, "src", "components", "DryButton");
  try {
    await stat(componentDir);
    assert.fail("Component directory should not exist in dry-run mode");
  } catch {
    // expected
  }
  // Should have dry-run warning
  assert.ok(result.envelope.warnings.some((w) => w.message.includes("Dry run")));
});

test("runScaffold rejects non-PascalCase names", async () => {
  const outDir = await mkdtemp(path.join(os.tmpdir(), "add-component-invalid-"));
  const projectRoot = await mkdtemp(path.join(os.tmpdir(), "add-component-project-"));

  const result = await runScaffold(
    [
      "scaffold",
      "--name",
      "alert-dialog",
      "--project-root",
      projectRoot,
      "--out",
      outDir,
      "--format",
      "json"
    ],
    { now: () => new Date("2026-03-07T00:00:00.000Z") }
  );

  assert.equal(result.exitCode, 1);
  assert.equal(result.envelope.status, "failure");
  assert.ok(
    result.envelope.warnings.some((w) => w.message.includes("PascalCase"))
  );
});
