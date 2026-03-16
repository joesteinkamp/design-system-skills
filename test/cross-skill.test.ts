import test from "node:test";
import assert from "node:assert/strict";
import { mkdtemp, mkdir, writeFile, readFile } from "node:fs/promises";
import os from "node:os";
import path from "node:path";

// Import run functions from each skill
import { runScaffold } from "../add-component/scripts/add-component.js";
import { runToken } from "../design-token/scripts/design-token.js";
import { runSync } from "../design-sync/scripts/design-sync.js";
import { runDocs } from "../docs/scripts/docs.js";
import { runExplain } from "../explainer/scripts/explainer.js";

test("pipeline: design-token create -> design-sync report reads created tokens", async () => {
  const projectRoot = await mkdtemp(path.join(os.tmpdir(), "cross-token-sync-"));
  const tokenOut = await mkdtemp(path.join(os.tmpdir(), "cross-token-out-"));
  const syncOut = await mkdtemp(path.join(os.tmpdir(), "cross-sync-out-"));

  // Step 1: Create a token
  const tokenResult = await runToken([
    "create",
    "--project-root", projectRoot,
    "--tier", "primitive",
    "--token-name", "blue-500",
    "--value", "#3B82F6",
    "--category", "color",
    "--out", tokenOut,
    "--format", "json"
  ], { now: () => new Date("2026-03-15T00:00:00.000Z") });

  assert.equal(tokenResult.exitCode, 0, `Token create failed: ${JSON.stringify(tokenResult.envelope.warnings)}`);

  // Step 2: Create design variables that partially match
  const designVarsPath = path.resolve(projectRoot, "design-vars.json");
  await writeFile(designVarsPath, JSON.stringify({
    "blue-500": "#3B82F6",
    "red-500": "#EF4444"  // only in design, not in code
  }), "utf8");

  // Step 3: Run sync report
  const syncResult = await runSync([
    "report",
    "--project-root", projectRoot,
    "--variables-path", designVarsPath,
    "--out", syncOut,
    "--format", "json"
  ], { now: () => new Date("2026-03-15T00:00:00.000Z") });

  assert.equal(syncResult.exitCode, 0, `Sync report failed: ${JSON.stringify(syncResult.envelope.warnings)}`);

  // Verify: sync should find the token that design-token created
  const syncArtifact = syncResult.envelope.artifacts.find(a => a.endsWith(".json"));
  assert.ok(syncArtifact, "Sync report artifact missing");
  const report = JSON.parse(await readFile(syncArtifact, "utf8")) as {
    coverage_gaps: Array<{ token_name: string; present_in_code: boolean; present_in_design: boolean }>;
    summary: { code_only: number; design_only: number; synced: number };
  };

  // red-500 should be design-only gap
  const redGap = report.coverage_gaps.find(g => g.token_name === "red-500");
  assert.ok(redGap, "Expected design-only gap for red-500");
  assert.equal(redGap.present_in_design, true);
  assert.equal(redGap.present_in_code, false);
});

test("pipeline: add-component scaffold -> docs generate -> explainer explain", async () => {
  const projectRoot = await mkdtemp(path.join(os.tmpdir(), "cross-component-docs-"));
  const scaffoldOut = await mkdtemp(path.join(os.tmpdir(), "cross-scaffold-out-"));
  const docsOut = await mkdtemp(path.join(os.tmpdir(), "cross-docs-out-"));
  const explainerOut = await mkdtemp(path.join(os.tmpdir(), "cross-explainer-out-"));

  // Step 1: Scaffold a component
  const scaffoldResult = await runScaffold([
    "scaffold",
    "--name", "AlertBanner",
    "--category", "feedback",
    "--variants", JSON.stringify([{ name: "severity", values: ["info", "warning", "error"] }]),
    "--project-root", projectRoot,
    "--out", scaffoldOut,
    "--format", "json"
  ], { now: () => new Date("2026-03-15T00:00:00.000Z") });

  assert.equal(scaffoldResult.exitCode, 0, `Scaffold failed: ${JSON.stringify(scaffoldResult.envelope.warnings)}`);

  // Step 2: Run docs to extract the scaffolded component
  const docsResult = await runDocs([
    "generate",
    "--project-root", projectRoot,
    "--target", "machine",
    "--out", docsOut,
    "--format", "json"
  ], { now: () => new Date("2026-03-15T00:00:00.000Z") });

  assert.equal(docsResult.exitCode, 0, `Docs failed: ${JSON.stringify(docsResult.envelope.warnings)}`);

  // Find the machine spec artifact
  const machineSpecPath = docsResult.envelope.artifacts.find(a => a.endsWith("machine-spec.v1.json"));
  assert.ok(machineSpecPath, "Machine spec artifact missing");
  const machineSpec = JSON.parse(await readFile(machineSpecPath, "utf8")) as {
    components: Array<{ name: string; props: unknown[]; variants: unknown[] }>;
  };

  // Verify docs found the AlertBanner component
  const alertBanner = machineSpec.components.find(c => c.name === "AlertBanner");
  assert.ok(alertBanner, "AlertBanner component not found in machine spec");

  // Step 3: Run explainer using the machine spec
  const explainerResult = await runExplain([
    "explain",
    "--query", "component AlertBanner",
    "--docs-machine", machineSpecPath,
    "--out", explainerOut,
    "--format", "json"
  ], { now: () => new Date("2026-03-15T00:00:00.000Z") });

  assert.equal(explainerResult.exitCode, 0, `Explainer failed: ${JSON.stringify(explainerResult.envelope.warnings)}`);

  // Verify explainer found and explained the component
  const explainerArtifact = explainerResult.envelope.artifacts.find(a => a.endsWith(".json"));
  assert.ok(explainerArtifact, "Explainer artifact missing");
  const explanation = JSON.parse(await readFile(explainerArtifact, "utf8")) as {
    result: { found: boolean; explanation: string };
  };
  assert.equal(explanation.result.found, true);
  assert.ok(explanation.result.explanation.includes("AlertBanner"));
});

test("pipeline: docs generate --target machine output validates for explainer consumption", async () => {
  // Create a project with a component
  const projectRoot = await mkdtemp(path.join(os.tmpdir(), "cross-docs-explainer-"));
  const componentsDir = path.resolve(projectRoot, "src", "components");
  await mkdir(componentsDir, { recursive: true });

  await writeFile(path.resolve(componentsDir, "Chip.tsx"), `
import { cva } from "class-variance-authority";

export interface ChipProps {
  label: string;
  color?: "default" | "primary" | "success";
  size?: "sm" | "md";
  onDelete?: () => void;
}

const chipVariants = cva("chip", {
  variants: {
    color: { default: "chip-default", primary: "chip-primary", success: "chip-success" },
    size: { sm: "chip-sm", md: "chip-md" }
  }
});

export function Chip({ label, color = "default", size = "md", onDelete }: ChipProps) {
  return <span className={chipVariants({ color, size })}>{label}</span>;
}
`, "utf8");

  const docsOut = await mkdtemp(path.join(os.tmpdir(), "cross-docs-out-"));
  const docsResult = await runDocs([
    "generate", "--project-root", projectRoot, "--target", "machine", "--out", docsOut, "--format", "json"
  ], { now: () => new Date("2026-03-15T00:00:00.000Z") });

  assert.equal(docsResult.exitCode, 0);
  const machineSpecPath = docsResult.envelope.artifacts.find(a => a.endsWith("machine-spec.v1.json"));
  assert.ok(machineSpecPath);

  // Verify explainer can consume the output directly
  const explainerOut = await mkdtemp(path.join(os.tmpdir(), "cross-explainer-out-"));
  const explainerResult = await runExplain([
    "explain", "--query", "component Chip", "--docs-machine", machineSpecPath, "--out", explainerOut, "--format", "json"
  ], { now: () => new Date("2026-03-15T00:00:00.000Z") });

  assert.equal(explainerResult.exitCode, 0);
  const explainerArtifact = explainerResult.envelope.artifacts.find(a => a.endsWith(".json"));
  assert.ok(explainerArtifact);
  const result = JSON.parse(await readFile(explainerArtifact, "utf8")) as {
    result: { found: boolean; explanation: string };
  };
  assert.equal(result.result.found, true);
  assert.ok(result.result.explanation.includes("Chip"));
  // Explanation should mention the variants
  assert.ok(result.result.explanation.includes("color") || result.result.explanation.includes("size"));
});
