import test from "node:test";
import assert from "node:assert/strict";
import { mkdtemp, mkdir, readFile, writeFile } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { runBuild } from "../scripts/design-to-code.js";

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);
const fixturesDir = path.resolve(__dirname, "fixtures");

test("runBuild writes generated screen and both artifacts", async () => {
  const outDir = await mkdtemp(path.join(os.tmpdir(), "design-to-code-out-"));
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
      "both",
      "--component-manifest",
      componentPath,
      "--docs-machine",
      docsPath
    ],
    { now: () => new Date("2026-03-07T00:00:00.000Z") }
  );

  assert.equal(result.exitCode, 0, JSON.stringify(result.envelope.warnings));
  assert.equal(result.envelope.artifacts.length, 2);

  const jsonArtifact = result.envelope.artifacts.find((artifact) =>
    artifact.endsWith("design-to-code.result.v1.json")
  );
  assert.ok(jsonArtifact);

  const payload = JSON.parse(await readFile(jsonArtifact, "utf8")) as {
    touched_files: Array<{ path: string }>;
  };
  const generatedPath = payload.touched_files[0]?.path;
  assert.ok(generatedPath, "generated file path missing");

  const generatedCode = await readFile(generatedPath, "utf8");
  assert.match(generatedCode, /from "design-system"/);
  assert.match(generatedCode, /from "@mui\/material"/);
});

test("runBuild retries lint once after deterministic auto-fix", async () => {
  const outDir = await mkdtemp(path.join(os.tmpdir(), "design-to-code-out-lint-"));
  const projectRoot = await mkdtemp(path.join(os.tmpdir(), "design-to-code-project-lint-"));
  const lintDir = path.resolve(projectRoot, "scripts");
  await mkdir(lintDir, { recursive: true });

  const lintScript = path.resolve(lintDir, "code-lint.js");
  await writeFile(
    lintScript,
    [
      "const fs = require('fs');",
      "const content = fs.readFileSync('src/generated/checkout-panel-screen.tsx', 'utf8');",
      "if (content.includes('lint-fix-pass')) { process.exit(0); }",
      "process.exit(1);"
    ].join("\n"),
    "utf8"
  );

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
      docsPath,
      "--code-lint-cmd",
      "node scripts/code-lint.js"
    ],
    { now: () => new Date("2026-03-07T00:00:00.000Z") }
  );

  assert.equal(result.exitCode, 0, JSON.stringify(result.envelope.warnings));

  const artifactPath = result.envelope.artifacts.find((artifact) =>
    artifact.endsWith("design-to-code.result.v1.json")
  );
  assert.ok(artifactPath);

  const payload = JSON.parse(await readFile(artifactPath, "utf8")) as {
    lint: { code: { auto_fix_attempted: boolean; passed: boolean } };
  };

  assert.equal(payload.lint.code.auto_fix_attempted, true);
  assert.equal(payload.lint.code.passed, true);
});

test("runBuild returns failure when lint still fails after retry", async () => {
  const outDir = await mkdtemp(path.join(os.tmpdir(), "design-to-code-out-lint-fail-"));
  const projectRoot = await mkdtemp(path.join(os.tmpdir(), "design-to-code-project-lint-fail-"));
  const lintDir = path.resolve(projectRoot, "scripts");
  await mkdir(lintDir, { recursive: true });

  const lintScript = path.resolve(lintDir, "design-lint.js");
  await writeFile(lintScript, "process.exit(1);\n", "utf8");

  const inspectPath = path.resolve(fixturesDir, "inspect.manifest.valid.json");
  const resolvedPath = path.resolve(fixturesDir, "resolved.manifest.valid.json");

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
      "--design-lint-cmd",
      "node scripts/design-lint.js"
    ],
    { now: () => new Date("2026-03-07T00:00:00.000Z") }
  );

  assert.equal(result.exitCode, 1);
  assert.equal(result.envelope.status, "failure");
  assert.ok(
    result.envelope.artifacts.some((artifact) =>
      artifact.endsWith("design-to-code.result.v1.json")
    ),
    "expected failure to still publish result artifact"
  );
});
