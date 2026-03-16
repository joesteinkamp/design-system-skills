import test from "node:test";
import assert from "node:assert/strict";
import { mkdtemp, mkdir, writeFile, readFile } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { runSync } from "../scripts/design-sync.js";

test("report identifies coverage gaps between code and design", async () => {
  const outDir = await mkdtemp(path.join(os.tmpdir(), "design-sync-int-gaps-"));
  const projectRoot = await mkdtemp(path.join(os.tmpdir(), "design-sync-proj-gaps-"));

  const tokensDir = path.resolve(projectRoot, "tokens");
  await mkdir(tokensDir, { recursive: true });
  await writeFile(
    path.resolve(tokensDir, "colors.json"),
    JSON.stringify({
      "color-primary": "#FF0000",
      "color-secondary": "#00FF00"
    }),
    "utf8"
  );

  const variablesPath = path.resolve(projectRoot, "design-variables.json");
  await writeFile(
    variablesPath,
    JSON.stringify({
      "color-primary": "#FF0000",
      "color-accent": "#0000FF"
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
  assert.equal(result.envelope.status, "success");
  assert.equal(result.envelope.skill, "design-sync");

  const artifactPath = result.envelope.artifacts.find((a) =>
    a.endsWith("design-sync.report.v1.json")
  );
  assert.ok(artifactPath);

  const report = JSON.parse(await readFile(artifactPath, "utf8")) as {
    coverage_gaps: Array<{ token_name: string; present_in_code: boolean; present_in_design: boolean }>;
    summary: { total_tokens: number; code_only: number; design_only: number; synced: number };
  };

  assert.equal(report.summary.total_tokens, 3);
  assert.equal(report.summary.code_only, 1);
  assert.equal(report.summary.design_only, 1);
  assert.equal(report.summary.synced, 1);

  const codeOnlyGap = report.coverage_gaps.find((g) => g.token_name === "color-secondary");
  assert.ok(codeOnlyGap);
  assert.equal(codeOnlyGap.present_in_code, true);
  assert.equal(codeOnlyGap.present_in_design, false);

  const designOnlyGap = report.coverage_gaps.find((g) => g.token_name === "color-accent");
  assert.ok(designOnlyGap);
  assert.equal(designOnlyGap.present_in_code, false);
  assert.equal(designOnlyGap.present_in_design, true);
});

test("push returns guarded not-implemented failure", async () => {
  const outDir = await mkdtemp(path.join(os.tmpdir(), "design-sync-int-push-"));
  const projectRoot = await mkdtemp(path.join(os.tmpdir(), "design-sync-proj-push-"));

  const tokensDir = path.resolve(projectRoot, "tokens");
  await mkdir(tokensDir, { recursive: true });
  await writeFile(
    path.resolve(tokensDir, "colors.json"),
    JSON.stringify({ "color-primary": "#FF0000" }),
    "utf8"
  );

  const result = await runSync(
    [
      "push",
      "--project-root",
      projectRoot,
      "--target",
      "figma",
      "--out",
      outDir,
      "--format",
      "json"
    ],
    { now: () => new Date("2026-03-15T00:00:00.000Z") }
  );

  assert.equal(result.exitCode, 1);
  assert.equal(result.envelope.status, "failure");
  assert.ok(
    result.envelope.warnings.some((w) =>
      w.message.includes("not implemented")
    ),
    "expected not-implemented warning"
  );

  // push should still produce report artifacts
  assert.ok(
    result.envelope.artifacts.some((a) =>
      a.endsWith("design-sync.report.v1.json")
    ),
    "expected report artifact even on push failure"
  );
});

test("runSync report reads nested Style Dictionary format tokens", async () => {
  const tmpDir = await mkdtemp(path.join(os.tmpdir(), "design-sync-nested-"));
  const tokensDir = path.resolve(tmpDir, "tokens");
  await mkdir(tokensDir, { recursive: true });

  // Style Dictionary nested format
  await writeFile(path.resolve(tokensDir, "component.json"), JSON.stringify({
    button: {
      background: { value: "#FF0000", type: "color" },
      padding: { value: "8px", type: "spacing" }
    }
  }), "utf8");

  const designVarsPath = path.resolve(tmpDir, "design-vars.json");
  await writeFile(designVarsPath, JSON.stringify({
    "button.background": "#FF0000",
    "button.padding": "8px"
  }), "utf8");

  const outDir = await mkdtemp(path.join(os.tmpdir(), "design-sync-nested-out-"));
  const result = await runSync(
    [
      "report", "--project-root", tmpDir, "--variables-path", designVarsPath, "--out", outDir, "--format", "json"
    ],
    { now: () => new Date("2026-03-15T00:00:00.000Z") }
  );

  assert.equal(result.exitCode, 0);
  assert.equal(result.envelope.status, "success");
  // Should find zero gaps since nested tokens match flat design vars
  const artifactPath = result.envelope.artifacts.find((a) =>
    a.endsWith("design-sync.report.v1.json")
  );
  assert.ok(artifactPath);
  const report = JSON.parse(await readFile(artifactPath, "utf8")) as {
    coverage_gaps: unknown[];
  };
  assert.equal(report.coverage_gaps.length, 0);
});

test("runSync report validates OKLCH color values", async () => {
  const tmpDir = await mkdtemp(path.join(os.tmpdir(), "design-sync-oklch-"));
  const tokensDir = path.resolve(tmpDir, "tokens");
  await mkdir(tokensDir, { recursive: true });

  await writeFile(path.resolve(tokensDir, "colors.json"), JSON.stringify({
    primary: "oklch(0.5 0.1 200)",
    secondary: "oklch(0.7 0.15 300)"
  }), "utf8");

  const designVarsPath = path.resolve(tmpDir, "design-vars.json");
  await writeFile(designVarsPath, JSON.stringify({
    primary: "oklch(0.5 0.1 200)",
    secondary: "oklch(0.7 0.15 310)"  // slightly different hue
  }), "utf8");

  const outDir = await mkdtemp(path.join(os.tmpdir(), "design-sync-oklch-out-"));
  const result = await runSync(
    [
      "report", "--project-root", tmpDir, "--variables-path", designVarsPath, "--out", outDir, "--format", "json"
    ],
    { now: () => new Date("2026-03-15T00:00:00.000Z") }
  );

  assert.equal(result.exitCode, 0);
  const artifactPath = result.envelope.artifacts.find((a) =>
    a.endsWith("design-sync.report.v1.json")
  );
  assert.ok(artifactPath);
  const report = JSON.parse(await readFile(artifactPath, "utf8")) as {
    color_checks: Array<{ token_name: string; match: boolean }>;
  };
  // primary matches exactly, secondary differs
  assert.ok(report.color_checks.length >= 1);
  const primaryCheck = report.color_checks.find((c) => c.token_name === "primary");
  assert.ok(primaryCheck);
  assert.equal(primaryCheck.match, true);
  const secondaryCheck = report.color_checks.find((c) => c.token_name === "secondary");
  assert.ok(secondaryCheck);
  assert.equal(secondaryCheck.match, false);
});

test("report with matching tokens shows zero gaps", async () => {
  const outDir = await mkdtemp(path.join(os.tmpdir(), "design-sync-int-match-"));
  const projectRoot = await mkdtemp(path.join(os.tmpdir(), "design-sync-proj-match-"));

  const tokensDir = path.resolve(projectRoot, "tokens");
  await mkdir(tokensDir, { recursive: true });
  await writeFile(
    path.resolve(tokensDir, "colors.json"),
    JSON.stringify({
      "color-primary": "#FF0000",
      "color-secondary": "#00FF00"
    }),
    "utf8"
  );

  const variablesPath = path.resolve(projectRoot, "design-variables.json");
  await writeFile(
    variablesPath,
    JSON.stringify({
      "color-primary": "#FF0000",
      "color-secondary": "#00FF00"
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

  const artifactPath = result.envelope.artifacts.find((a) =>
    a.endsWith("design-sync.report.v1.json")
  );
  assert.ok(artifactPath);

  const report = JSON.parse(await readFile(artifactPath, "utf8")) as {
    coverage_gaps: unknown[];
    color_checks: Array<{ match: boolean }>;
    summary: { total_tokens: number; code_only: number; design_only: number; synced: number; color_mismatches: number };
  };

  assert.equal(report.coverage_gaps.length, 0);
  assert.equal(report.summary.total_tokens, 2);
  assert.equal(report.summary.code_only, 0);
  assert.equal(report.summary.design_only, 0);
  assert.equal(report.summary.synced, 2);
  assert.equal(report.summary.color_mismatches, 0);
  assert.ok(report.color_checks.every((c) => c.match === true));
});
