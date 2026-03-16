#!/usr/bin/env node

import { mkdtemp, readFile } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { spawn } from "node:child_process";
import { buildEnvelope, writeArtifacts } from "./lib/artifact-writer.mjs";
import { validateAgainstSchema } from "./lib/schema-validator.mjs";

const DEFAULT_SPACING_SCALE = [0, 2, 4, 8, 12, 16, 20, 24, 32, 40, 48, 64];
const DEFAULT_TYPE_SCALE = [10, 12, 14, 16, 18, 20, 24, 28, 32, 40, 48];

export async function runLint(argv, deps = {}) {
  try {
    const parsed = parseCliArgs(argv, deps.cwd ?? process.cwd());
    const nowIso = (deps.now ?? (() => new Date()))().toISOString();
    const envelopeWarnings = [];

    const manifestResult = await resolveManifest(parsed, envelopeWarnings);
    if (!manifestResult.ok) {
      return {
        envelope: buildEnvelope({
          status: "failure",
          warnings: [{ severity: "error", message: manifestResult.error }],
          artifacts: []
        }),
        exitCode: 1
      };
    }

    const { manifest, target, sourceMeta } = manifestResult;

    if (target === "pen") {
      return {
        envelope: buildEnvelope({
          status: "failure",
          warnings: [{ severity: "error", message: "Target `pen` is not implemented in design-lint v1." }],
          artifacts: []
        }),
        exitCode: 1
      };
    }

    const checkViolations = [];
    const checks = [];

    const spacingViolations = checkSpacingScale(manifest, parsed.spacingScale);
    checkViolations.push(...spacingViolations);
    checks.push(buildCheckSummary("spacing-scale", spacingViolations));

    const typographyViolations = checkTypographyScale(manifest, parsed.typeScale);
    checkViolations.push(...typographyViolations);
    checks.push(buildCheckSummary("typography-scale", typographyViolations));

    const contrastViolations = checkContrast(manifest, parsed.contrastMin);
    checkViolations.push(...contrastViolations);
    checks.push(buildCheckSummary("contrast", contrastViolations));

    const responsiveViolations = checkResponsiveCoverage(manifest);
    checkViolations.push(...responsiveViolations);
    checks.push(buildCheckSummary("responsive-coverage", responsiveViolations));

    const figmaViolations = checkFigmaSpecific(manifest, sourceMeta.fileKey);
    checkViolations.push(...figmaViolations);
    checks.push(buildCheckSummary("figma-specific", figmaViolations));

    const driftViolations = await checkTokenDrift(manifest, parsed.docsMachinePath);
    checkViolations.push(...driftViolations);
    checks.push(buildCheckSummary("token-drift", driftViolations));

    const counts = countBySeverity(checkViolations);
    const warningLimitExceeded = Number.isFinite(parsed.maxWarnings) && counts.warning > parsed.maxWarnings;
    if (warningLimitExceeded) {
      envelopeWarnings.push({
        severity: "error",
        message: `Warning threshold exceeded: ${counts.warning} > ${parsed.maxWarnings}.`
      });
    }

    const report = {
      schema_version: "design-lint.report.v1",
      source: {
        target,
        ...(parsed.source ? { input: parsed.source } : {}),
        ...(parsed.inspectManifestPath ? { inspect_manifest_path: parsed.inspectManifestPath } : {}),
        ...(sourceMeta.fileKey ? { file_key: sourceMeta.fileKey } : {}),
        ...(sourceMeta.nodeId ? { node_id: sourceMeta.nodeId } : {}),
        linted_at: nowIso
      },
      summary: {
        nodes_checked: Array.isArray(manifest.nodes) ? manifest.nodes.length : 0,
        checks_run: checks.length,
        errors: counts.error,
        warnings: counts.warning,
        suggestions: counts.suggestion,
        pass: counts.error === 0 && !warningLimitExceeded
      },
      checks,
      violations: checkViolations
    };

    const reportSchema = await readBundledReference("report-schema.v1.json");
    const reportValidation = validateAgainstSchema(reportSchema, report);
    if (!reportValidation.valid) {
      return {
        envelope: buildEnvelope({
          status: "failure",
          warnings: reportValidation.errors.map((error) => ({
            severity: "error",
            message: `Invalid design-lint output: ${error}`
          })),
          artifacts: []
        }),
        exitCode: 1
      };
    }

    const writes = await writeArtifacts({
      outDir: parsed.outDir,
      format: parsed.format,
      report,
      warnings: envelopeWarnings
    });

    const status = report.summary.pass ? "success" : "failure";
    return {
      envelope: buildEnvelope({ status, warnings: envelopeWarnings, artifacts: writes.artifacts }),
      exitCode: status === "success" ? 0 : 1
    };
  } catch (error) {
    return {
      envelope: buildEnvelope({
        status: "failure",
        warnings: [{ severity: "error", message: formatError(error) }],
        artifacts: []
      }),
      exitCode: 1
    };
  }
}

export function parseCliArgs(argv, cwd = process.cwd()) {
  if (argv.length < 1) {
    throw new Error(
      "Usage: design-lint lint [<source>] [--inspect-manifest <path>] [--target auto|figma|pen] [--out <dir>] [--format json|md|both]"
    );
  }

  const command = argv[0];
  if (command !== "lint") {
    throw new Error(`Unsupported command: ${command}`);
  }

  const parsed = {
    command: "lint",
    source: undefined,
    inspectManifestPath: undefined,
    target: "auto",
    outDir: cwd,
    format: "both",
    spacingScale: DEFAULT_SPACING_SCALE,
    typeScale: DEFAULT_TYPE_SCALE,
    contrastMin: 4.5,
    maxWarnings: Number.POSITIVE_INFINITY,
    docsMachinePath: undefined
  };

  let i = 1;
  if (argv[i] && !argv[i].startsWith("--")) {
    parsed.source = argv[i];
    i += 1;
  }

  for (; i < argv.length; i += 1) {
    const arg = argv[i];
    if (!arg?.startsWith("--")) {
      throw new Error(`Unexpected argument: ${arg}`);
    }

    const value = argv[i + 1];
    if (!value || value.startsWith("--")) {
      throw new Error(`Missing value for flag: ${arg}`);
    }

    switch (arg) {
      case "--inspect-manifest":
        parsed.inspectManifestPath = path.resolve(value);
        break;
      case "--target":
        if (!["auto", "figma", "pen"].includes(value)) {
          throw new Error(`Invalid --target value: ${value}`);
        }
        parsed.target = value;
        break;
      case "--out":
        parsed.outDir = path.resolve(value);
        break;
      case "--format":
        if (!["json", "md", "both"].includes(value)) {
          throw new Error(`Invalid --format value: ${value}`);
        }
        parsed.format = value;
        break;
      case "--spacing-scale":
        parsed.spacingScale = parseNumberCsv(value, "--spacing-scale");
        break;
      case "--type-scale":
        parsed.typeScale = parseNumberCsv(value, "--type-scale");
        break;
      case "--contrast-min": {
        const next = Number(value);
        if (!Number.isFinite(next) || next <= 0) {
          throw new Error(`Invalid --contrast-min value: ${value}`);
        }
        parsed.contrastMin = next;
        break;
      }
      case "--max-warnings": {
        const next = Number(value);
        if (!Number.isFinite(next) || next < 0) {
          throw new Error(`Invalid --max-warnings value: ${value}`);
        }
        parsed.maxWarnings = next;
        break;
      }
      case "--docs-machine":
        parsed.docsMachinePath = path.resolve(value);
        break;
      default:
        throw new Error(`Unknown flag: ${arg}`);
    }

    i += 1;
  }

  if (!parsed.source && !parsed.inspectManifestPath) {
    throw new Error("Provide either a source argument or --inspect-manifest.");
  }

  return parsed;
}

function parseNumberCsv(raw, flagName) {
  const values = raw
    .split(",")
    .map((entry) => Number(entry.trim()))
    .filter((entry) => Number.isFinite(entry));
  if (values.length === 0) {
    throw new Error(`Invalid ${flagName} value: ${raw}`);
  }
  return values;
}

async function resolveManifest(parsed, warnings) {
  const sourceMeta = { fileKey: undefined, nodeId: undefined };

  if (parsed.inspectManifestPath) {
    const manifest = await readJsonFile(parsed.inspectManifestPath);
    const inspectSchema = await readBundledReference("inspect-manifest-schema.v1.json");
    const validation = validateAgainstSchema(inspectSchema, manifest);
    if (!validation.valid) {
      return {
        ok: false,
        error: `Invalid inspect manifest: ${validation.errors.join("; ")}`
      };
    }

    const inferredTarget = manifest?.source?.target === "figma" ? "figma" : undefined;
    const target = resolveTarget(parsed.target, parsed.source, inferredTarget);
    sourceMeta.fileKey = manifest?.source?.file_key;
    sourceMeta.nodeId = manifest?.source?.node_id;

    return { ok: true, manifest, target, sourceMeta };
  }

  const target = resolveTarget(parsed.target, parsed.source, undefined);
  if (target === "pen") {
    return { ok: true, manifest: { nodes: [], tokens: [], layout: { spacing: [] }, unresolved: [] }, target, sourceMeta };
  }

  const inspectManifestPath = await runDesignInspect(parsed.source, warnings);
  const manifest = await readJsonFile(inspectManifestPath);
  const inspectSchema = await readBundledReference("inspect-manifest-schema.v1.json");
  const validation = validateAgainstSchema(inspectSchema, manifest);
  if (!validation.valid) {
    return {
      ok: false,
      error: `Generated inspect manifest is invalid: ${validation.errors.join("; ")}`
    };
  }

  sourceMeta.fileKey = manifest?.source?.file_key;
  sourceMeta.nodeId = manifest?.source?.node_id;

  return { ok: true, manifest, target, sourceMeta };
}

function resolveTarget(configuredTarget, source, inferredTarget) {
  if (configuredTarget !== "auto") {
    return configuredTarget;
  }
  if (inferredTarget) {
    return inferredTarget;
  }
  if (typeof source === "string") {
    const lowered = source.toLowerCase();
    if (lowered.includes("figma.com/design/") || lowered.includes("figma.com/make/")) {
      return "figma";
    }
    if (lowered.endsWith(".pen")) {
      return "pen";
    }
  }
  throw new Error("Unable to auto-detect target. Use --target.");
}

async function runDesignInspect(source, warnings) {
  const tmpDir = await mkdtemp(path.join(os.tmpdir(), "design-lint-inspect-"));
  const scriptPath = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..", "..", "design-inspect", "scripts", "design-inspect.ts");

  const command = [
    "node",
    "--import",
    "tsx",
    scriptPath,
    "inspect",
    source,
    "--target",
    "figma",
    "--out",
    tmpDir,
    "--format",
    "json",
    "--learn",
    "off"
  ];

  const result = await runProcess(command, path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..", "..", "design-inspect"));
  if (result.exitCode !== 0) {
    return Promise.reject(
      new Error(`design-inspect invocation failed: ${result.output || "unknown error"}`)
    );
  }

  if (result.output.trim()) {
    warnings.push({
      severity: "suggestion",
      message: "design-inspect was executed to produce an inspect manifest for linting."
    });
  }

  return path.resolve(tmpDir, "design-inspect.manifest.v1.json");
}

function buildCheckSummary(id, violations) {
  const counts = countBySeverity(violations);
  const status = counts.error > 0 ? "fail" : counts.warning > 0 ? "warn" : "pass";
  return {
    id,
    status,
    detail: `errors=${counts.error}, warnings=${counts.warning}, suggestions=${counts.suggestion}`
  };
}

function countBySeverity(violations) {
  const counts = { error: 0, warning: 0, suggestion: 0 };
  for (const violation of violations) {
    counts[violation.severity] += 1;
  }
  return counts;
}

function checkSpacingScale(manifest, spacingScale) {
  const violations = [];
  const allowed = new Set(spacingScale);
  const spacing = manifest?.layout?.spacing;
  if (!Array.isArray(spacing)) {
    return violations;
  }

  for (const entry of spacing) {
    const gap = entry?.gap;
    if (typeof gap !== "number") {
      continue;
    }
    if (!allowed.has(gap)) {
      violations.push({
        rule_id: "spacing/scale",
        severity: "warning",
        message: `Gap value ${gap} is not on the approved spacing scale.`,
        node_id: typeof entry?.node_id === "string" ? entry.node_id : undefined,
        suggestion: `Use one of: ${spacingScale.join(", ")}`
      });
    }
  }

  return violations;
}

function checkTypographyScale(manifest, typeScale) {
  const violations = [];
  const allowed = new Set(typeScale);
  const tokens = Array.isArray(manifest?.tokens) ? manifest.tokens : [];

  for (const token of tokens) {
    const category = String(token?.category ?? "").toLowerCase();
    const name = String(token?.token ?? "").toLowerCase();
    if (!/(typography|font|text)/.test(category) && !/(font|text|type)/.test(name)) {
      continue;
    }

    const rawValue = String(token?.value ?? "");
    const match = rawValue.match(/\d+(?:\.\d+)?/);
    if (!match) {
      continue;
    }
    const size = Number(match[0]);
    if (!Number.isFinite(size) || allowed.has(size)) {
      continue;
    }

    violations.push({
      rule_id: "typography/scale",
      severity: "warning",
      message: `Typography value ${rawValue} is outside the approved type scale.`,
      node_id: typeof token?.node_id === "string" ? token.node_id : undefined,
      suggestion: `Use one of: ${typeScale.join(", ")}`
    });
  }

  return violations;
}

function checkContrast(manifest, contrastMin) {
  const violations = [];
  const tokens = Array.isArray(manifest?.tokens) ? manifest.tokens : [];
  const byNode = new Map();

  for (const token of tokens) {
    const nodeId = typeof token?.node_id === "string" ? token.node_id : undefined;
    if (!nodeId) {
      continue;
    }
    const current = byNode.get(nodeId) ?? [];
    current.push(token);
    byNode.set(nodeId, current);
  }

  for (const [nodeId, nodeTokens] of byNode.entries()) {
    const textCandidate = nodeTokens.find((entry) => {
      const tokenName = String(entry?.token ?? "").toLowerCase();
      const category = String(entry?.category ?? "").toLowerCase();
      return /(text|foreground|font)/.test(tokenName) || /(text|font)/.test(category);
    });

    const bgCandidate = nodeTokens.find((entry) => {
      const tokenName = String(entry?.token ?? "").toLowerCase();
      const category = String(entry?.category ?? "").toLowerCase();
      return /(background|surface|fill|bg)/.test(tokenName) || /(background|surface|fill)/.test(category);
    });

    if (!textCandidate || !bgCandidate) {
      continue;
    }

    const textRgb = parseHexColor(textCandidate.value);
    const bgRgb = parseHexColor(bgCandidate.value);
    if (!textRgb || !bgRgb) {
      continue;
    }

    const ratio = contrastRatio(textRgb, bgRgb);
    if (ratio < contrastMin) {
      violations.push({
        rule_id: "a11y/contrast",
        severity: "warning",
        message: `Contrast ratio ${ratio.toFixed(2)} is below ${contrastMin.toFixed(2)}.`,
        node_id: nodeId,
        suggestion: "Use token pairs that satisfy WCAG contrast targets."
      });
    }
  }

  return violations;
}

function checkResponsiveCoverage(manifest) {
  const violations = [];
  const nodes = Array.isArray(manifest?.nodes) ? manifest.nodes : [];
  const labels = new Set();

  for (const node of nodes) {
    const name = String(node?.name ?? "").toLowerCase();
    if (/\bmobile\b|\bsm\b/.test(name)) {
      labels.add("mobile");
    }
    if (/\btablet\b|\bmd\b/.test(name)) {
      labels.add("tablet");
    }
    if (/\bdesktop\b|\blg\b/.test(name)) {
      labels.add("desktop");
    }
  }

  if (labels.size === 0) {
    violations.push({
      rule_id: "responsive/coverage",
      severity: "suggestion",
      message: "No explicit responsive breakpoint variants were detected.",
      suggestion: "Provide mobile/tablet/desktop variants or annotate breakpoint behavior."
    });
  }

  return violations;
}

function checkFigmaSpecific(manifest, fileKey) {
  const violations = [];
  const unresolved = Array.isArray(manifest?.unresolved) ? manifest.unresolved : [];

  for (const item of unresolved) {
    const reason = String(item?.reason ?? "");
    const reasonCode = String(item?.reason_code ?? "");
    const nodeId = typeof item?.node_id === "string" ? item.node_id : undefined;

    if (/(detached|override|local)/i.test(reason) || /(detached|override|local)/i.test(reasonCode)) {
      violations.push({
        rule_id: "figma/detached-or-override",
        severity: "warning",
        message: reason || "Detached instance or local override detected.",
        node_id: nodeId,
        ...(nodeId && fileKey ? { node_link: toFigmaNodeLink(fileKey, nodeId) } : {}),
        suggestion: "Rebind to library components or remove unsafe local overrides."
      });
      continue;
    }

    if (item?.kind === "token") {
      violations.push({
        rule_id: "figma/unresolved-token",
        severity: "warning",
        message: reason || "Token could not be mapped to DS token catalog.",
        node_id: nodeId,
        ...(nodeId && fileKey ? { node_link: toFigmaNodeLink(fileKey, nodeId) } : {}),
        suggestion: "Apply published DS variables/styles instead of local values."
      });
    }
  }

  return violations;
}

async function checkTokenDrift(manifest, docsMachinePath) {
  const violations = [];
  if (!docsMachinePath) {
    return violations;
  }

  try {
    const docsMachine = await readJsonFile(docsMachinePath);
    const tokenNames = new Set(
      (Array.isArray(docsMachine?.tokens) ? docsMachine.tokens : [])
        .map((entry) => String(entry?.name ?? ""))
        .filter(Boolean)
    );

    const tokens = Array.isArray(manifest?.tokens) ? manifest.tokens : [];
    for (const token of tokens) {
      const tokenName = String(token?.token ?? "");
      if (!tokenName || tokenNames.has(tokenName)) {
        continue;
      }
      violations.push({
        rule_id: "tokens/drift",
        severity: "warning",
        message: `Token \`${tokenName}\` is not present in docs-machine catalog.`,
        node_id: typeof token?.node_id === "string" ? token.node_id : undefined,
        suggestion: "Sync token catalogs or replace with a published DS token name."
      });
    }
  } catch {
    violations.push({
      rule_id: "tokens/drift",
      severity: "warning",
      message: "Unable to read docs-machine catalog for token drift checks.",
      suggestion: "Verify --docs-machine path or run without drift checks."
    });
  }

  return violations;
}

function toFigmaNodeLink(fileKey, nodeId) {
  return `https://www.figma.com/design/${fileKey}/lint-target?node-id=${nodeId.replace(/:/g, "-")}`;
}

function parseHexColor(input) {
  const value = String(input ?? "").trim();
  const match = value.match(/^#([A-Fa-f0-9]{3}|[A-Fa-f0-9]{6})$/);
  if (!match) {
    return undefined;
  }

  const hex = match[1];
  if (hex.length === 3) {
    return {
      r: Number.parseInt(hex[0] + hex[0], 16),
      g: Number.parseInt(hex[1] + hex[1], 16),
      b: Number.parseInt(hex[2] + hex[2], 16)
    };
  }

  return {
    r: Number.parseInt(hex.slice(0, 2), 16),
    g: Number.parseInt(hex.slice(2, 4), 16),
    b: Number.parseInt(hex.slice(4, 6), 16)
  };
}

function srgbChannelToLinear(channel) {
  const normalized = channel / 255;
  if (normalized <= 0.04045) {
    return normalized / 12.92;
  }
  return ((normalized + 0.055) / 1.055) ** 2.4;
}

function luminance(rgb) {
  const r = srgbChannelToLinear(rgb.r);
  const g = srgbChannelToLinear(rgb.g);
  const b = srgbChannelToLinear(rgb.b);
  return 0.2126 * r + 0.7152 * g + 0.0722 * b;
}

function contrastRatio(a, b) {
  const la = luminance(a);
  const lb = luminance(b);
  const lighter = Math.max(la, lb);
  const darker = Math.min(la, lb);
  return (lighter + 0.05) / (darker + 0.05);
}

async function runProcess(commandParts, cwd) {
  return await new Promise((resolve) => {
    const [cmd, ...args] = commandParts;
    const child = spawn(cmd, args, {
      cwd,
      stdio: ["ignore", "pipe", "pipe"]
    });

    let output = "";
    child.stdout.on("data", (chunk) => {
      output += String(chunk);
    });
    child.stderr.on("data", (chunk) => {
      output += String(chunk);
    });

    child.on("close", (code) => {
      resolve({
        exitCode: typeof code === "number" ? code : 1,
        output: output.trim()
      });
    });

    child.on("error", (error) => {
      resolve({
        exitCode: 1,
        output: String(error)
      });
    });
  });
}

async function readJsonFile(filePath) {
  const raw = await readFile(filePath, "utf8");
  return JSON.parse(raw);
}

async function readBundledReference(fileName) {
  const __filename = fileURLToPath(import.meta.url);
  const __dirname = path.dirname(__filename);
  const refPath = path.resolve(__dirname, "..", "references", fileName);
  return await readJsonFile(refPath);
}

function formatError(error) {
  if (error instanceof Error) {
    return error.message;
  }
  return String(error);
}

if (import.meta.url === `file://${process.argv[1]}`) {
  const args = process.argv.slice(2);
  runLint(args)
    .then((result) => {
      process.stdout.write(`${JSON.stringify(result.envelope, null, 2)}\n`);
      process.exit(result.exitCode);
    })
    .catch((error) => {
      const envelope = buildEnvelope({
        status: "failure",
        warnings: [{ severity: "error", message: formatError(error) }],
        artifacts: []
      });
      process.stdout.write(`${JSON.stringify(envelope, null, 2)}\n`);
      process.exit(1);
    });
}
