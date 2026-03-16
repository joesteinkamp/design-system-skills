import test from "node:test";
import assert from "node:assert/strict";
import { mkdtemp, mkdir, readFile, stat } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { runToken } from "../scripts/design-token.js";
import { writeTokenFile } from "../scripts/lib/style-dictionary.js";

test("create writes Style Dictionary JSON and produces valid envelope", async () => {
  const outDir = await mkdtemp(path.join(os.tmpdir(), "design-token-int-out-"));
  const projectRoot = await mkdtemp(path.join(os.tmpdir(), "design-token-int-project-"));

  const result = await runToken(
    [
      "create",
      "--project-root",
      projectRoot,
      "--tier",
      "primitive",
      "--token-name",
      "color.red.600",
      "--value",
      "oklch(0.5 0.2 30)",
      "--category",
      "color",
      "--out",
      outDir,
      "--format",
      "both"
    ],
    { now: () => new Date("2026-03-15T00:00:00.000Z") }
  );

  assert.equal(result.exitCode, 0, JSON.stringify(result.envelope.warnings));
  assert.equal(result.envelope.status, "success");
  assert.equal(result.envelope.artifacts.length, 2);

  // Verify Style Dictionary file was written
  const sdPath = path.resolve(projectRoot, "tokens", "primitive.json");
  const sdContent = JSON.parse(await readFile(sdPath, "utf8")) as Record<string, unknown>;
  const colorObj = sdContent.color as Record<string, unknown>;
  assert.ok(colorObj, "color key missing in Style Dictionary output");
  const redObj = colorObj.red as Record<string, unknown>;
  assert.ok(redObj, "red key missing");
  const entry = redObj["600"] as Record<string, unknown>;
  assert.ok(entry, "600 key missing");
  assert.equal(entry.value, "oklch(0.5 0.2 30)");
  assert.equal(entry.type, "color");
});

test("list reads from token dir and lists tokens", async () => {
  const outDir = await mkdtemp(path.join(os.tmpdir(), "design-token-list-out-"));
  const projectRoot = await mkdtemp(path.join(os.tmpdir(), "design-token-list-project-"));
  const tokenDir = path.resolve(projectRoot, "tokens");
  await mkdir(tokenDir, { recursive: true });

  // Write a primitive token file
  await writeTokenFile(path.resolve(tokenDir, "primitive.json"), {
    color: {
      blue: {
        "500": {
          value: "oklch(0.6 0.15 250)",
          type: "color",
          description: "Blue 500",
          $extensions: {
            tier: "primitive",
            category: "color"
          }
        }
      }
    },
    spacing: {
      sm: {
        value: "4px",
        type: "spacing",
        description: "Small spacing",
        $extensions: {
          tier: "primitive",
          category: "spacing"
        }
      }
    }
  });

  const result = await runToken(
    [
      "list",
      "--project-root",
      projectRoot,
      "--out",
      outDir,
      "--format",
      "json"
    ],
    { now: () => new Date("2026-03-15T00:00:00.000Z") }
  );

  assert.equal(result.exitCode, 0, JSON.stringify(result.envelope.warnings));
  assert.equal(result.envelope.status, "success");

  const artifactPath = result.envelope.artifacts.find((a) =>
    a.endsWith("design-token.manifest.v1.json")
  );
  assert.ok(artifactPath);

  const manifest = JSON.parse(await readFile(artifactPath, "utf8")) as {
    tokens: Array<{ name: string; tier: string; category: string }>;
  };

  assert.equal(manifest.tokens.length, 2);

  const blueToken = manifest.tokens.find((t) => t.name === "color.blue.500");
  assert.ok(blueToken, "blue token not found");
  assert.equal(blueToken.tier, "primitive");
  assert.equal(blueToken.category, "color");

  const spacingToken = manifest.tokens.find((t) => t.name === "spacing.sm");
  assert.ok(spacingToken, "spacing token not found");
  assert.equal(spacingToken.category, "spacing");
});

test("OKLCH validation catches invalid bounds and emits warnings", async () => {
  const outDir = await mkdtemp(path.join(os.tmpdir(), "design-token-oklch-out-"));
  const projectRoot = await mkdtemp(path.join(os.tmpdir(), "design-token-oklch-project-"));

  const result = await runToken(
    [
      "create",
      "--project-root",
      projectRoot,
      "--tier",
      "primitive",
      "--token-name",
      "color.bad.oob",
      "--value",
      "oklch(1.5 0.6 400)",
      "--category",
      "color",
      "--out",
      outDir,
      "--format",
      "json"
    ],
    { now: () => new Date("2026-03-15T00:00:00.000Z") }
  );

  // Should still succeed but with warnings about out-of-bounds values
  assert.equal(result.exitCode, 0);
  assert.equal(result.envelope.status, "success");

  const boundsWarnings = result.envelope.warnings.filter((w) =>
    w.message.includes("OKLCH bounds")
  );
  assert.ok(boundsWarnings.length >= 3, `Expected at least 3 bounds warnings, got ${boundsWarnings.length}`);

  // Check that specific bounds are flagged
  const messages = boundsWarnings.map((w) => w.message).join(" ");
  assert.ok(messages.includes("L value"), "Expected L value warning");
  assert.ok(messages.includes("C value"), "Expected C value warning");
  assert.ok(messages.includes("H value"), "Expected H value warning");
});

test("create with non-color category does not parse OKLCH", async () => {
  const outDir = await mkdtemp(path.join(os.tmpdir(), "design-token-spacing-out-"));
  const projectRoot = await mkdtemp(path.join(os.tmpdir(), "design-token-spacing-project-"));

  const result = await runToken(
    [
      "create",
      "--project-root",
      projectRoot,
      "--tier",
      "primitive",
      "--token-name",
      "spacing.md",
      "--value",
      "16px",
      "--category",
      "spacing",
      "--out",
      outDir,
      "--format",
      "json"
    ],
    { now: () => new Date("2026-03-15T00:00:00.000Z") }
  );

  assert.equal(result.exitCode, 0);
  assert.equal(result.envelope.status, "success");

  const artifactPath = result.envelope.artifacts.find((a) =>
    a.endsWith("design-token.manifest.v1.json")
  );
  assert.ok(artifactPath);

  const manifest = JSON.parse(await readFile(artifactPath, "utf8")) as {
    tokens: Array<{ value: { raw: string; oklch?: unknown } }>;
  };

  assert.equal(manifest.tokens[0]!.value.raw, "16px");
  assert.equal(manifest.tokens[0]!.value.oklch, undefined);
});

test("create with --dry-run does not write token files", async () => {
  const outDir = await mkdtemp(path.join(os.tmpdir(), "design-token-dryrun-out-"));
  const projectRoot = await mkdtemp(path.join(os.tmpdir(), "design-token-dryrun-project-"));

  const result = await runToken(
    [
      "create",
      "--project-root",
      projectRoot,
      "--tier",
      "primitive",
      "--token-name",
      "color.dry.100",
      "--value",
      "oklch(0.9 0.05 120)",
      "--category",
      "color",
      "--out",
      outDir,
      "--format",
      "json",
      "--dry-run"
    ],
    { now: () => new Date("2026-03-15T00:00:00.000Z") }
  );

  assert.equal(result.exitCode, 0);
  assert.equal(result.envelope.status, "success");
  // Artifacts should still be produced (manifest)
  assert.ok(result.envelope.artifacts.length > 0);
  // But the token file should NOT exist
  const tokenFile = path.resolve(projectRoot, "tokens", "primitive.json");
  try {
    await stat(tokenFile);
    assert.fail("Token file should not exist in dry-run mode");
  } catch {
    // expected
  }
  // Should have dry-run warning
  assert.ok(result.envelope.warnings.some((w) => w.message.includes("Dry run")));
});
