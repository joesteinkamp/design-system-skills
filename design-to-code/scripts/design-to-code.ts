#!/usr/bin/env node

import { mkdir, readFile, writeFile } from "node:fs/promises";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { spawn } from "node:child_process";
import {
  buildEnvelope,
  writeArtifacts,
  type OutputFormat
} from "./lib/artifact-writer.js";
import { buildRenderOutput } from "./lib/generator.js";
import {
  buildDesignSystemComponentLookup,
  deriveDefaultEntryPath,
  deriveScreenName,
  normalizeComponentCatalog,
  normalizeTokenCatalog,
  pickTokenSelections
} from "./lib/resolvers.js";
import { validateAgainstSchema } from "./lib/schema-validator.js";
import type {
  DesignInspectManifest,
  DesignMapManifest,
  DesignToCodeResult,
  LintResult,
  OutputEnvelope,
  SkillWarning
} from "./lib/types.js";

type Target = "auto" | "figma" | "pen";

interface ParsedCliArgs {
  command: "build";
  resolvedManifestPath: string;
  inspectManifestPath: string;
  projectRoot: string;
  target: Target;
  outDir: string;
  format: OutputFormat;
  componentManifestPath?: string;
  docsMachinePath?: string;
  screenName?: string;
  entryPath?: string;
  dsPackage: string;
  codeLintCmd?: string;
  designLintCmd?: string;
}

interface RunResult {
  envelope: OutputEnvelope;
  exitCode: number;
}

interface RunDependencies {
  now?: () => Date;
  cwd?: string;
  runCommand?: (command: string, cwd: string) => Promise<{ exitCode: number; output: string }>;
}

export async function runBuild(argv: string[], deps?: RunDependencies): Promise<RunResult> {
  try {
    const parsed = parseCliArgs(argv, deps?.cwd ?? process.cwd());
    const warnings: SkillWarning[] = [];

    const inspectSchema = await readBundledReference("inspect-manifest-schema.v1.json");
    const resolvedSchema = await readBundledReference("resolved-schema.v1.json");
    const resultSchema = await readBundledReference("result-schema.v1.json");

    const inspectValue = await readJsonFile(parsed.inspectManifestPath);
    const inspectValidation = validateAgainstSchema(inspectSchema, inspectValue);
    if (!inspectValidation.valid) {
      return {
        envelope: buildEnvelope({
          status: "failure",
          warnings: inspectValidation.errors.map((error) => ({
            severity: "error",
            message: `Invalid inspect manifest: ${error}`
          })),
          artifacts: []
        }),
        exitCode: 1
      };
    }

    const resolvedValue = await readJsonFile(parsed.resolvedManifestPath);
    const resolvedValidation = validateAgainstSchema(resolvedSchema, resolvedValue);
    if (!resolvedValidation.valid) {
      return {
        envelope: buildEnvelope({
          status: "failure",
          warnings: resolvedValidation.errors.map((error) => ({
            severity: "error",
            message: `Invalid resolved manifest: ${error}`
          })),
          artifacts: []
        }),
        exitCode: 1
      };
    }

    const inspectManifest = inspectValue as DesignInspectManifest;
    const resolvedManifest = resolvedValue as DesignMapManifest;

    const target = resolveTarget(parsed.target, inspectManifest.source.target);
    if (target === "pen") {
      return {
        envelope: buildEnvelope({
          status: "failure",
          warnings: [
            {
              severity: "error",
              message: "Target `pen` is not implemented in design-to-code v1."
            }
          ],
          artifacts: []
        }),
        exitCode: 1
      };
    }

    const componentCatalogRaw = await readCatalog(
      parsed.componentManifestPath,
      "component-manifest",
      warnings,
      "components"
    );
    const docsMachineRaw = await readCatalog(
      parsed.docsMachinePath,
      "docs-machine",
      warnings,
      "tokens"
    );

    const componentCatalog = normalizeComponentCatalog(componentCatalogRaw);
    const tokenCatalog = normalizeTokenCatalog(docsMachineRaw);
    const dsLookup = buildDesignSystemComponentLookup(componentCatalog);
    const tokenSelections = pickTokenSelections(tokenCatalog);

    const rootNode =
      inspectManifest.nodes.find((node) => node.id === inspectManifest.source.node_id) ??
      inspectManifest.nodes[0];
    const screenName = deriveScreenName(parsed.screenName, rootNode);
    const entryPath = parsed.entryPath ?? deriveDefaultEntryPath(screenName);

    if (path.isAbsolute(entryPath)) {
      throw new Error("--entry-path must be relative to --project-root.");
    }

    const entryAbsolutePath = path.resolve(parsed.projectRoot, entryPath);
    ensureWithinProjectRoot(parsed.projectRoot, entryAbsolutePath);

    const renderOutput = buildRenderOutput({
      inspectManifest,
      resolvedManifest,
      dsLookup,
      dsPackage: parsed.dsPackage,
      tokens: tokenCatalog,
      tokenSelections,
      screenName
    });

    for (const event of renderOutput.fallbackEvents) {
      warnings.push({
        severity: event.kind === "token-fallback" ? "suggestion" : "warning",
        message: `[${event.kind}] node ${event.node_id}: ${event.detail}`
      });
    }

    await mkdir(path.dirname(entryAbsolutePath), { recursive: true });
    await writeFile(entryAbsolutePath, renderOutput.code, "utf8");

    const runner = deps?.runCommand ?? runShellCommand;
    const defaultLintCommands = buildDefaultLintCommands({
      projectRoot: parsed.projectRoot,
      entryPath,
      inspectManifestPath: parsed.inspectManifestPath,
      target
    });
    const codeLintCommand = parsed.codeLintCmd ?? defaultLintCommands.code;
    const designLintCommand = parsed.designLintCmd ?? defaultLintCommands.design;

    const codeLint = await runLintValidation({
      command: codeLintCommand,
      cwd: parsed.projectRoot,
      generatedFilePath: entryAbsolutePath,
      runner,
      warnings,
      label: "code-lint"
    });

    const designLint = await runLintValidation({
      command: designLintCommand,
      cwd: parsed.projectRoot,
      generatedFilePath: entryAbsolutePath,
      runner,
      warnings,
      label: "design-lint"
    });

    const result: DesignToCodeResult = {
      schema_version: "design-to-code.result.v1",
      source: {
        inspect_manifest_path: parsed.inspectManifestPath,
        resolved_manifest_path: parsed.resolvedManifestPath,
        generated_at: (deps?.now ?? (() => new Date()))().toISOString(),
        target: "figma",
        project_root: parsed.projectRoot,
        entry_path: entryPath
      },
      generation: {
        screen_name: screenName,
        framework: "react-tsx",
        design_system: parsed.dsPackage,
        design_system_package: parsed.dsPackage,
        fallback_library: "@mui/material",
        nodes_total: inspectManifest.nodes.length,
        decisions_total: resolvedManifest.decisions.length
      },
      touched_files: [
        {
          path: entryAbsolutePath,
          kind: "screen"
        }
      ],
      mapping_events: renderOutput.mappingEvents,
      fallback_events: renderOutput.fallbackEvents,
      lint: {
        code: codeLint,
        design: designLint
      }
    };

    const resultValidation = validateAgainstSchema(resultSchema, result);
    if (!resultValidation.valid) {
      return {
        envelope: buildEnvelope({
          status: "failure",
          warnings: resultValidation.errors.map((error) => ({
            severity: "error",
            message: `Invalid design-to-code output: ${error}`
          })),
          artifacts: []
        }),
        exitCode: 1
      };
    }

    const writes = await writeArtifacts({
      outDir: parsed.outDir,
      format: parsed.format,
      result,
      warnings
    });

    const lintPassed = result.lint.code.passed && result.lint.design.passed;
    const status = lintPassed ? "success" : "failure";

    if (!lintPassed) {
      warnings.push({
        severity: "error",
        message: "Lint checks failed after deterministic auto-fix retry."
      });
    }

    return {
      envelope: buildEnvelope({
        status,
        warnings,
        artifacts: writes.artifacts
      }),
      exitCode: lintPassed ? 0 : 1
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

export function parseCliArgs(argv: string[], cwd: string): ParsedCliArgs {
  if (argv.length < 1) {
    throw new Error(
      "Usage: design-to-code build --resolved-manifest <path> --inspect-manifest <path> --project-root <path> [--target auto|figma|pen] [--out <dir>] [--format json|md|both]"
    );
  }

  const command = argv[0];
  if (command !== "build") {
    throw new Error(`Unsupported command: ${command}`);
  }

  const parsed: ParsedCliArgs = {
    command: "build",
    target: "auto",
    outDir: cwd,
    format: "both",
    resolvedManifestPath: "",
    inspectManifestPath: "",
    projectRoot: "",
    dsPackage: "design-system"
  };

  for (let i = 1; i < argv.length; i += 1) {
    const arg = argv[i];
    if (!arg?.startsWith("--")) {
      throw new Error(`Unexpected argument: ${arg}`);
    }

    const value = argv[i + 1];
    if (!value || value.startsWith("--")) {
      throw new Error(`Missing value for flag: ${arg}`);
    }

    switch (arg) {
      case "--resolved-manifest":
        parsed.resolvedManifestPath = path.resolve(value);
        break;
      case "--inspect-manifest":
        parsed.inspectManifestPath = path.resolve(value);
        break;
      case "--project-root":
        parsed.projectRoot = path.resolve(value);
        break;
      case "--target":
        if (value !== "auto" && value !== "figma" && value !== "pen") {
          throw new Error(`Invalid --target value: ${value}`);
        }
        parsed.target = value;
        break;
      case "--out":
        parsed.outDir = path.resolve(value);
        break;
      case "--format":
        if (value !== "json" && value !== "md" && value !== "both") {
          throw new Error(`Invalid --format value: ${value}`);
        }
        parsed.format = value;
        break;
      case "--component-manifest":
        parsed.componentManifestPath = path.resolve(value);
        break;
      case "--docs-machine":
        parsed.docsMachinePath = path.resolve(value);
        break;
      case "--screen-name":
        parsed.screenName = value;
        break;
      case "--entry-path":
        parsed.entryPath = value;
        break;
      case "--code-lint-cmd":
        parsed.codeLintCmd = value;
        break;
      case "--design-lint-cmd":
        parsed.designLintCmd = value;
        break;
      case "--ds-package":
        parsed.dsPackage = value;
        break;
      default:
        throw new Error(`Unknown flag: ${arg}`);
    }

    i += 1;
  }

  if (!parsed.resolvedManifestPath) {
    throw new Error("Missing required flag: --resolved-manifest");
  }
  if (!parsed.inspectManifestPath) {
    throw new Error("Missing required flag: --inspect-manifest");
  }
  if (!parsed.projectRoot) {
    throw new Error("Missing required flag: --project-root");
  }

  return parsed;
}

function resolveTarget(target: Target, inspectTarget: string): Exclude<Target, "auto"> {
  if (target !== "auto") {
    return target;
  }

  if (inspectTarget === "figma") {
    return "figma";
  }

  throw new Error(`Could not auto-detect target from inspect source: ${inspectTarget}`);
}

async function readCatalog(
  maybePath: string | undefined,
  label: string,
  warnings: SkillWarning[],
  expectedShape: "components" | "tokens"
): Promise<unknown> {
  if (!maybePath) {
    warnings.push({
      severity: "suggestion",
      message: `No --${label} path provided. ${expectedShape} mapping coverage may be limited.`
    });
    return {};
  }

  try {
    const raw = await readFile(maybePath, "utf8");
    return JSON.parse(raw);
  } catch (error) {
    warnings.push({
      severity: "warning",
      message: `Failed to read ${label} file at ${maybePath}: ${formatError(error)}`
    });
    return {};
  }
}

function buildDefaultLintCommands(input: {
  projectRoot: string;
  entryPath: string;
  inspectManifestPath: string;
  target: Exclude<Target, "auto">;
}): { code: string; design: string } {
  const __filename = fileURLToPath(import.meta.url);
  const __dirname = path.dirname(__filename);
  const skillsRoot = path.resolve(__dirname, "..", "..");

  const lintArtifactsRoot = path.resolve(input.projectRoot, ".design-system-lint");
  const codeLintOut = path.resolve(lintArtifactsRoot, "code");
  const designLintOut = path.resolve(lintArtifactsRoot, "design");

  const codeLintScript = path.resolve(
    skillsRoot,
    "code-lint",
    "scripts",
    "code-lint.mjs"
  );
  const designLintScript = path.resolve(
    skillsRoot,
    "design-lint",
    "scripts",
    "design-lint.mjs"
  );

  const code = [
    "node",
    shellQuote(codeLintScript),
    "lint",
    "--project-root",
    shellQuote(input.projectRoot),
    "--entry-path",
    shellQuote(input.entryPath),
    "--out",
    shellQuote(codeLintOut),
    "--format",
    "json"
  ].join(" ");

  const design = [
    "node",
    shellQuote(designLintScript),
    "lint",
    "--inspect-manifest",
    shellQuote(input.inspectManifestPath),
    "--target",
    shellQuote(input.target),
    "--out",
    shellQuote(designLintOut),
    "--format",
    "json"
  ].join(" ");

  return { code, design };
}

function shellQuote(value: string): string {
  return JSON.stringify(value);
}

function ensureWithinProjectRoot(projectRoot: string, absolutePath: string): void {
  const root = path.resolve(projectRoot);
  const normalized = path.resolve(absolutePath);
  if (normalized === root) {
    return;
  }
  if (!normalized.startsWith(`${root}${path.sep}`)) {
    throw new Error("Resolved entry path escapes --project-root.");
  }
}

async function runLintValidation(input: {
  command: string | undefined;
  cwd: string;
  generatedFilePath: string;
  runner: (command: string, cwd: string) => Promise<{ exitCode: number; output: string }>;
  warnings: SkillWarning[];
  label: "code-lint" | "design-lint";
}): Promise<LintResult> {
  if (!input.command) {
    return {
      configured: false,
      attempted: false,
      passed: true,
      auto_fix_attempted: false
    };
  }

  const firstRun = await input.runner(input.command, input.cwd);
  if (firstRun.exitCode === 0) {
    return {
      configured: true,
      attempted: true,
      passed: true,
      auto_fix_attempted: false,
      command: input.command,
      exit_code: firstRun.exitCode,
      output: firstRun.output
    };
  }

  const fixed = await applyDeterministicAutoFix(input.generatedFilePath);
  if (!fixed) {
    input.warnings.push({
      severity: "warning",
      message: `${input.label} failed and no deterministic auto-fix was applicable.`
    });
    return {
      configured: true,
      attempted: true,
      passed: false,
      auto_fix_attempted: false,
      command: input.command,
      exit_code: firstRun.exitCode,
      output: firstRun.output
    };
  }

  const secondRun = await input.runner(input.command, input.cwd);
  if (secondRun.exitCode !== 0) {
    input.warnings.push({
      severity: "warning",
      message: `${input.label} still failing after deterministic auto-fix.`
    });
  }

  return {
    configured: true,
    attempted: true,
    passed: secondRun.exitCode === 0,
    auto_fix_attempted: true,
    command: input.command,
    exit_code: secondRun.exitCode,
    output: `${firstRun.output}\n--- auto-fix retry ---\n${secondRun.output}`
  };
}

async function applyDeterministicAutoFix(filePath: string): Promise<boolean> {
  const current = await readFile(filePath, "utf8");

  let next = current
    .replace(/\/\*\s*AUTO_FIX_REQUIRED\s*\*\//g, "")
    .replace(/\n{3,}/g, "\n\n")
    .replace(/\s+$/gm, "");

  if (!next.includes("lint-fix-pass")) {
    // Marker used by validation scripts to confirm one deterministic retry happened.
    next = `${next.trimEnd()}\n\n// lint-fix-pass\n`;
  }

  if (!next.endsWith("\n")) {
    next = `${next}\n`;
  }

  if (next === current) {
    return false;
  }

  await writeFile(filePath, next, "utf8");
  return true;
}

async function runShellCommand(
  command: string,
  cwd: string
): Promise<{ exitCode: number; output: string }> {
  return await new Promise((resolve) => {
    const child = spawn(command, {
      cwd,
      shell: true,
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

async function readJsonFile(filePath: string): Promise<unknown> {
  const raw = await readFile(filePath, "utf8");
  return JSON.parse(raw) as unknown;
}

async function readBundledReference(fileName: string): Promise<unknown> {
  const __filename = fileURLToPath(import.meta.url);
  const __dirname = path.dirname(__filename);
  const refPath = path.resolve(__dirname, "..", "references", fileName);
  return await readJsonFile(refPath);
}

function formatError(error: unknown): string {
  if (error instanceof Error) {
    return error.message;
  }
  return String(error);
}

if (import.meta.url === `file://${process.argv[1]}`) {
  const args = process.argv.slice(2);
  runBuild(args)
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
