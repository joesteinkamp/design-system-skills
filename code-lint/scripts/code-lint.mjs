#!/usr/bin/env node

import { readdir, readFile } from "node:fs/promises";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { buildEnvelope, writeArtifacts } from "./lib/artifact-writer.mjs";
import { validateAgainstSchema } from "./lib/schema-validator.mjs";

const DEFAULT_SPACING_SCALE = new Set([0, 2, 4, 8, 12, 16, 20, 24, 32, 40, 48, 64]);
const DISALLOWED_VARIANTS = new Map([["error", "danger"]]);

export async function runLint(argv, deps = {}) {
  try {
    const parsed = parseCliArgs(argv, deps.cwd ?? process.cwd());
    const nowIso = (deps.now ?? (() => new Date()))().toISOString();
    const envelopeWarnings = [];

    const lintTargets = await discoverFiles(parsed.projectRoot, parsed.entryPath);
    if (lintTargets.length === 0) {
      return {
        envelope: buildEnvelope({
          status: "failure",
          warnings: [{ severity: "error", message: "No lintable source files found." }],
          artifacts: []
        }),
        exitCode: 1
      };
    }

    const violations = [];
    const checks = [];

    const tokenViolations = await checkTokenUsage(lintTargets, parsed.projectRoot);
    violations.push(...tokenViolations);
    checks.push(buildCheckSummary("token-usage", tokenViolations));

    const a11yViolations = await checkAccessibility(lintTargets, parsed.projectRoot);
    violations.push(...a11yViolations);
    checks.push(buildCheckSummary("accessibility", a11yViolations));

    const typingViolations = await checkRefAndTypes(lintTargets, parsed.projectRoot);
    violations.push(...typingViolations);
    checks.push(buildCheckSummary("ref-and-types", typingViolations));

    const namingViolations = await checkVariantNaming(lintTargets, parsed.projectRoot);
    violations.push(...namingViolations);
    checks.push(buildCheckSummary("variant-naming", namingViolations));

    const coverageViolations = await checkCoverage(parsed.projectRoot, parsed.entryPath);
    violations.push(...coverageViolations);
    checks.push(buildCheckSummary("coverage", coverageViolations));

    const sizeLimitViolations = await checkSizeLimit(parsed.projectRoot, parsed.entryPath, parsed.sizeLimitConfigPath);
    violations.push(...sizeLimitViolations);
    checks.push(buildCheckSummary("size-limit", sizeLimitViolations));

    const counts = countBySeverity(violations);
    const warningLimitExceeded = Number.isFinite(parsed.maxWarnings) && counts.warning > parsed.maxWarnings;
    if (warningLimitExceeded) {
      envelopeWarnings.push({
        severity: "error",
        message: `Warning threshold exceeded: ${counts.warning} > ${parsed.maxWarnings}.`
      });
    }

    const report = {
      schema_version: "code-lint.report.v1",
      source: {
        project_root: parsed.projectRoot,
        ...(parsed.entryPath ? { entry_path: parsed.entryPath } : {}),
        linted_at: nowIso
      },
      summary: {
        files_scanned: lintTargets.length,
        checks_run: checks.length,
        errors: counts.error,
        warnings: counts.warning,
        suggestions: counts.suggestion,
        pass: counts.error === 0 && !warningLimitExceeded
      },
      checks,
      violations
    };

    const schema = await readBundledReference("report-schema.v1.json");
    const schemaValidation = validateAgainstSchema(schema, report);
    if (!schemaValidation.valid) {
      return {
        envelope: buildEnvelope({
          status: "failure",
          warnings: schemaValidation.errors.map((error) => ({
            severity: "error",
            message: `Invalid code-lint output: ${error}`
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
      "Usage: code-lint lint --project-root <path> [--entry-path <relative-path>] [--out <dir>] [--format json|md|both] [--size-limit-config <path>] [--max-warnings <number>]"
    );
  }

  const command = argv[0];
  if (command !== "lint") {
    throw new Error(`Unsupported command: ${command}`);
  }

  const parsed = {
    command: "lint",
    projectRoot: "",
    entryPath: undefined,
    outDir: cwd,
    format: "both",
    maxWarnings: Number.POSITIVE_INFINITY,
    sizeLimitConfigPath: undefined
  };

  for (let i = 1; i < argv.length; i += 1) {
    const arg = argv[i];
    if (!arg || !arg.startsWith("--")) {
      throw new Error(`Unexpected argument: ${arg}`);
    }
    const value = argv[i + 1];
    if (!value || value.startsWith("--")) {
      throw new Error(`Missing value for flag: ${arg}`);
    }

    switch (arg) {
      case "--project-root":
        parsed.projectRoot = path.resolve(value);
        break;
      case "--entry-path":
        parsed.entryPath = value;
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
      case "--max-warnings": {
        const parsedNumber = Number(value);
        if (!Number.isFinite(parsedNumber) || parsedNumber < 0) {
          throw new Error(`Invalid --max-warnings value: ${value}`);
        }
        parsed.maxWarnings = parsedNumber;
        break;
      }
      case "--size-limit-config":
        parsed.sizeLimitConfigPath = path.resolve(value);
        break;
      case "--component-manifest":
      case "--docs-machine":
        break;
      default:
        throw new Error(`Unknown flag: ${arg}`);
    }

    i += 1;
  }

  if (!parsed.projectRoot) {
    throw new Error("Missing required flag: --project-root");
  }

  return parsed;
}

async function discoverFiles(projectRoot, entryPath) {
  if (entryPath) {
    const absolute = path.resolve(projectRoot, entryPath);
    ensureWithin(projectRoot, absolute);
    return [absolute];
  }

  const out = [];
  async function walk(dir) {
    const entries = await readdir(dir, { withFileTypes: true });
    for (const entry of entries) {
      const fullPath = path.resolve(dir, entry.name);
      if (entry.isDirectory()) {
        if (["node_modules", ".git", "dist", "build", "coverage"].includes(entry.name)) {
          continue;
        }
        await walk(fullPath);
        continue;
      }
      if (!entry.isFile()) {
        continue;
      }
      if (/(\.tsx?|\.jsx?)$/.test(entry.name) && !/(\.test\.|\.stories\.)/.test(entry.name)) {
        out.push(fullPath);
      }
    }
  }

  await walk(projectRoot);
  return out;
}

function ensureWithin(rootPath, targetPath) {
  const root = path.resolve(rootPath);
  const target = path.resolve(targetPath);
  if (target !== root && !target.startsWith(`${root}${path.sep}`)) {
    throw new Error("Path escapes project root.");
  }
}

function buildCheckSummary(id, violations) {
  const counts = countBySeverity(violations);
  const status = counts.error > 0 ? "fail" : counts.warning > 0 ? "warn" : "pass";
  const detail = `errors=${counts.error}, warnings=${counts.warning}, suggestions=${counts.suggestion}`;
  return { id, status, detail };
}

function countBySeverity(violations) {
  const counts = { error: 0, warning: 0, suggestion: 0 };
  for (const v of violations) {
    counts[v.severity] += 1;
  }
  return counts;
}

async function checkTokenUsage(files, projectRoot) {
  const violations = [];
  const hexPattern = /#(?:[A-Fa-f0-9]{3,4}|[A-Fa-f0-9]{6}|[A-Fa-f0-9]{8})\b/g;
  const pxPattern = /(^|[^\w])([1-9]\d*)px\b/g;

  for (const filePath of files) {
    const raw = await readFile(filePath, "utf8");
    const lines = raw.split(/\r?\n/);
    for (let i = 0; i < lines.length; i += 1) {
      const line = lines[i];
      if (!line) {
        continue;
      }
      if (hexPattern.test(line)) {
        violations.push({
          rule_id: "token-usage/no-hardcoded-color",
          severity: "warning",
          message: "Avoid hardcoded hex colors; use design tokens.",
          file: toRelative(projectRoot, filePath),
          line: i + 1,
          suggestion: "Replace with a semantic token variable."
        });
      }
      hexPattern.lastIndex = 0;

      const pxMatches = [...line.matchAll(pxPattern)].filter((match) => match[2] !== "0");
      if (pxMatches.length > 0 && !line.includes("var(--")) {
        violations.push({
          rule_id: "token-usage/no-hardcoded-spacing",
          severity: "warning",
          message: "Avoid hardcoded pixel spacing; use spacing tokens.",
          file: toRelative(projectRoot, filePath),
          line: i + 1,
          suggestion: "Use spacing scale tokens instead of px literals."
        });
      }
    }
  }

  return violations;
}

async function checkAccessibility(files, projectRoot) {
  const violations = [];

  for (const filePath of files) {
    const raw = await readFile(filePath, "utf8");
    const lines = raw.split(/\r?\n/);
    for (let i = 0; i < lines.length; i += 1) {
      const line = lines[i] ?? "";

      if (/<img\b/i.test(line) && !/\balt\s*=/.test(line)) {
        violations.push({
          rule_id: "a11y/img-alt-required",
          severity: "error",
          message: "Image elements must include an alt attribute.",
          file: toRelative(projectRoot, filePath),
          line: i + 1,
          suggestion: "Add an appropriate alt text or alt=\"\" for decorative images."
        });
      }

      if (/<div\b[^>]*\bonClick\s*=/.test(line)) {
        violations.push({
          rule_id: "a11y/clickable-div",
          severity: "warning",
          message: "Avoid clickable divs without button semantics.",
          file: toRelative(projectRoot, filePath),
          line: i + 1,
          suggestion: "Use <button> or add keyboard handlers with role semantics."
        });
      }

      if (/outline\s*:\s*none/.test(line) || /outline-none/.test(line)) {
        violations.push({
          rule_id: "a11y/focus-visible",
          severity: "warning",
          message: "Focus outline appears disabled.",
          file: toRelative(projectRoot, filePath),
          line: i + 1,
          suggestion: "Preserve or replace focus styles with an accessible visible indicator."
        });
      }
    }
  }

  return violations;
}

async function checkRefAndTypes(files, projectRoot) {
  const violations = [];

  for (const filePath of files) {
    if (!/\.tsx?$/.test(filePath)) {
      continue;
    }
    const raw = await readFile(filePath, "utf8");
    const isComponentLike = /export\s+(const|function)\s+[A-Z][A-Za-z0-9_]*/.test(raw);
    if (!isComponentLike) {
      continue;
    }

    if (!/forwardRef\s*\(/.test(raw) && !/React\.forwardRef\s*\(/.test(raw)) {
      violations.push({
        rule_id: "react/forward-ref",
        severity: "suggestion",
        message: "Component does not appear to use forwardRef.",
        file: toRelative(projectRoot, filePath),
        suggestion: "Prefer forwardRef for reusable DS components."
      });
    }

    if (!/(interface|type)\s+[A-Za-z0-9_]*Props\b/.test(raw)) {
      violations.push({
        rule_id: "typescript/props-typing",
        severity: "warning",
        message: "Component is missing an explicit *Props type/interface.",
        file: toRelative(projectRoot, filePath),
        suggestion: "Define and export a strongly typed props contract."
      });
    }
  }

  return violations;
}

async function checkVariantNaming(files, projectRoot) {
  const violations = [];

  for (const filePath of files) {
    const raw = await readFile(filePath, "utf8");
    for (const [badName, preferred] of DISALLOWED_VARIANTS.entries()) {
      const pattern = new RegExp(`(?:variant\\s*[:=]\\s*["'])${badName}(?:["'])`, "g");
      const matches = [...raw.matchAll(pattern)];
      for (const match of matches) {
        const line = lineFromIndex(raw, match.index ?? 0);
        violations.push({
          rule_id: "variants/naming",
          severity: "warning",
          message: `Variant \`${badName}\` should be renamed to \`${preferred}\` for DS consistency.`,
          file: toRelative(projectRoot, filePath),
          line,
          suggestion: `Rename variant \`${badName}\` to \`${preferred}\`.`
        });
      }
    }
  }

  return violations;
}

async function checkCoverage(projectRoot, entryPath) {
  const violations = [];
  if (!entryPath) {
    return violations;
  }

  const absoluteEntry = path.resolve(projectRoot, entryPath);
  ensureWithin(projectRoot, absoluteEntry);

  const ext = path.extname(absoluteEntry);
  const stem = absoluteEntry.slice(0, -ext.length);
  const testCandidates = [`${stem}.test.tsx`, `${stem}.test.ts`, `${stem}.spec.tsx`, `${stem}.spec.ts`];
  const storyCandidates = [`${stem}.stories.tsx`, `${stem}.stories.ts`];

  const hasTest = await firstExisting(testCandidates);
  const hasStory = await firstExisting(storyCandidates);

  if (!hasTest) {
    violations.push({
      rule_id: "coverage/test-file",
      severity: "warning",
      message: "Component entry is missing a colocated test file.",
      file: entryPath,
      suggestion: "Add a .test.tsx (or .spec.tsx) file covering primary variants and states."
    });
  }

  if (!hasStory) {
    violations.push({
      rule_id: "coverage/story-file",
      severity: "warning",
      message: "Component entry is missing a colocated story file.",
      file: entryPath,
      suggestion: "Add a .stories.tsx file for visual regression and docs coverage."
    });
  }

  return violations;
}

async function checkSizeLimit(projectRoot, entryPath, explicitPath) {
  const violations = [];
  const configPath = explicitPath ?? (await detectSizeLimitConfig(projectRoot));

  if (!configPath) {
    violations.push({
      rule_id: "size-limit/config",
      severity: "warning",
      message: "No size-limit configuration file was found.",
      suggestion: "Add .size-limit.json or package.json#size-limit and register this component."
    });
    return violations;
  }

  const raw = await readFile(configPath, "utf8");
  const serialized = raw.toLowerCase();

  if (entryPath) {
    const baseName = path.basename(entryPath).toLowerCase();
    if (!serialized.includes(baseName)) {
      violations.push({
        rule_id: "size-limit/entry-registration",
        severity: "suggestion",
        message: "Entry file was not found in size-limit configuration.",
        file: entryPath,
        suggestion: "Register the component output in size-limit config to enforce bundle budget."
      });
    }
  }

  return violations;
}

async function detectSizeLimitConfig(projectRoot) {
  const candidates = [
    path.resolve(projectRoot, ".size-limit.json"),
    path.resolve(projectRoot, "size-limit.json"),
    path.resolve(projectRoot, "package.json")
  ];

  for (const candidate of candidates) {
    try {
      const raw = await readFile(candidate, "utf8");
      if (candidate.endsWith("package.json")) {
        const parsed = JSON.parse(raw);
        if (parsed && typeof parsed === "object" && Object.prototype.hasOwnProperty.call(parsed, "size-limit")) {
          return candidate;
        }
      } else {
        return candidate;
      }
    } catch {
      // ignore
    }
  }

  return undefined;
}

async function firstExisting(candidates) {
  for (const candidate of candidates) {
    try {
      await readFile(candidate, "utf8");
      return candidate;
    } catch {
      // ignore
    }
  }
  return undefined;
}

function lineFromIndex(raw, index) {
  return raw.slice(0, index).split(/\r?\n/).length;
}

function toRelative(projectRoot, absolutePath) {
  return path.relative(projectRoot, absolutePath) || path.basename(absolutePath);
}

async function readBundledReference(fileName) {
  const __filename = fileURLToPath(import.meta.url);
  const __dirname = path.dirname(__filename);
  const refPath = path.resolve(__dirname, "..", "references", fileName);
  const raw = await readFile(refPath, "utf8");
  return JSON.parse(raw);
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
