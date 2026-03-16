#!/usr/bin/env node

import { readFile } from "node:fs/promises";
import path from "node:path";
import { fileURLToPath } from "node:url";
import {
  buildEnvelope,
  writeArtifacts,
  type OutputFormat
} from "./lib/artifact-writer.js";
import {
  readCodeTokens,
  readDesignVariables,
  computeCoverageGaps,
  validateColorConversions,
  detectTarget
} from "./lib/sync-engine.js";
import { validateAgainstSchema } from "./lib/schema-validator.js";
import type {
  SyncCommand,
  SyncTarget,
  SyncReport,
  OutputEnvelope,
  SkillWarning
} from "./lib/types.js";

interface ParsedCliArgs {
  command: SyncCommand;
  projectRoot: string;
  target: SyncTarget;
  tokenSource?: string;
  variablesPath?: string;
  outDir: string;
  format: OutputFormat;
}

interface RunResult {
  envelope: OutputEnvelope;
  exitCode: number;
}

interface RunDependencies {
  now?: () => Date;
  cwd?: string;
}

export async function runSync(argv: string[], deps?: RunDependencies): Promise<RunResult> {
  try {
    const parsed = parseCliArgs(argv, deps?.cwd ?? process.cwd());
    const warnings: SkillWarning[] = [];

    const resolvedTarget =
      parsed.target === "auto"
        ? await detectTarget(parsed.projectRoot)
        : parsed.target;

    if (parsed.command === "push") {
      const codeTokens = await readCodeTokens(parsed.projectRoot, parsed.tokenSource);
      const designVars = await readDesignVariables(resolvedTarget, parsed.variablesPath);
      const gaps = computeCoverageGaps(codeTokens, designVars);
      const colorChecks = validateColorConversions(codeTokens, designVars);

      const report = buildReport({
        command: parsed.command,
        projectRoot: parsed.projectRoot,
        target: resolvedTarget,
        codeTokens,
        designVars,
        gaps,
        colorChecks,
        now: deps?.now
      });

      const reportSchema = await readBundledReference("report-schema.v1.json");
      const validation = validateAgainstSchema(reportSchema, report);
      if (!validation.valid) {
        return {
          envelope: buildEnvelope({
            status: "failure",
            warnings: validation.errors.map((error) => ({
              severity: "error",
              message: `Invalid report: ${error}`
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
        warnings
      });

      warnings.push({
        severity: "error",
        message: `Push to ${resolvedTarget} is not implemented in design-sync v1.`
      });

      return {
        envelope: buildEnvelope({
          status: "failure",
          warnings,
          artifacts: writes.artifacts
        }),
        exitCode: 1
      };
    }

    if (parsed.command === "pull") {
      const codeTokens = await readCodeTokens(parsed.projectRoot, parsed.tokenSource);
      const designVars = await readDesignVariables(resolvedTarget, parsed.variablesPath);
      const gaps = computeCoverageGaps(codeTokens, designVars);
      const colorChecks = validateColorConversions(codeTokens, designVars);

      const report = buildReport({
        command: parsed.command,
        projectRoot: parsed.projectRoot,
        target: resolvedTarget,
        codeTokens,
        designVars,
        gaps,
        colorChecks,
        now: deps?.now
      });

      const reportSchema = await readBundledReference("report-schema.v1.json");
      const validation = validateAgainstSchema(reportSchema, report);
      if (!validation.valid) {
        return {
          envelope: buildEnvelope({
            status: "failure",
            warnings: validation.errors.map((error) => ({
              severity: "error",
              message: `Invalid report: ${error}`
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
        warnings
      });

      warnings.push({
        severity: "error",
        message: `Pull from ${resolvedTarget} is not implemented in design-sync v1.`
      });

      return {
        envelope: buildEnvelope({
          status: "failure",
          warnings,
          artifacts: writes.artifacts
        }),
        exitCode: 1
      };
    }

    // report command
    const codeTokens = await readCodeTokens(parsed.projectRoot, parsed.tokenSource);
    const designVars = await readDesignVariables(resolvedTarget, parsed.variablesPath);
    const gaps = computeCoverageGaps(codeTokens, designVars);
    const colorChecks = validateColorConversions(codeTokens, designVars);

    const report = buildReport({
      command: parsed.command,
      projectRoot: parsed.projectRoot,
      target: resolvedTarget,
      codeTokens,
      designVars,
      gaps,
      colorChecks,
      now: deps?.now
    });

    const reportSchema = await readBundledReference("report-schema.v1.json");
    const validation = validateAgainstSchema(reportSchema, report);
    if (!validation.valid) {
      return {
        envelope: buildEnvelope({
          status: "failure",
          warnings: validation.errors.map((error) => ({
            severity: "error",
            message: `Invalid report: ${error}`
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
      warnings
    });

    return {
      envelope: buildEnvelope({
        status: "success",
        warnings,
        artifacts: writes.artifacts
      }),
      exitCode: 0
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
      "Usage: design-sync report|push|pull --project-root <path> [--target auto|pen|figma] [--token-source <path>] [--variables-path <path>] [--out <dir>] [--format json|md|both]"
    );
  }

  const command = argv[0];
  if (command !== "report" && command !== "push" && command !== "pull") {
    throw new Error(`Unsupported command: ${command}`);
  }

  const parsed: ParsedCliArgs = {
    command,
    projectRoot: "",
    target: "auto",
    outDir: cwd,
    format: "both"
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
      case "--project-root":
        parsed.projectRoot = path.resolve(value);
        break;
      case "--target":
        if (value !== "auto" && value !== "pen" && value !== "figma") {
          throw new Error(`Invalid --target value: ${value}`);
        }
        parsed.target = value;
        break;
      case "--token-source":
        parsed.tokenSource = path.resolve(value);
        break;
      case "--variables-path":
        parsed.variablesPath = path.resolve(value);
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

function buildReport(input: {
  command: SyncCommand;
  projectRoot: string;
  target: SyncTarget;
  codeTokens: Map<string, string>;
  designVars: Map<string, string>;
  gaps: ReturnType<typeof computeCoverageGaps>;
  colorChecks: ReturnType<typeof validateColorConversions>;
  now?: () => Date;
}): SyncReport {
  const allKeys = new Set([...input.codeTokens.keys(), ...input.designVars.keys()]);
  const codeOnly = input.gaps.filter((g) => g.present_in_code && !g.present_in_design).length;
  const designOnly = input.gaps.filter((g) => !g.present_in_code && g.present_in_design).length;
  const synced = allKeys.size - codeOnly - designOnly;
  const colorMismatches = input.colorChecks.filter((c) => !c.match).length;

  return {
    schema_version: "design-sync.report.v1",
    source: {
      project_root: input.projectRoot,
      command: input.command,
      target: input.target,
      synced_at: (input.now ?? (() => new Date()))().toISOString()
    },
    coverage_gaps: input.gaps,
    color_checks: input.colorChecks,
    summary: {
      total_tokens: allKeys.size,
      code_only: codeOnly,
      design_only: designOnly,
      synced,
      color_mismatches: colorMismatches
    }
  };
}

async function readBundledReference(fileName: string): Promise<unknown> {
  const __filename = fileURLToPath(import.meta.url);
  const __dirname = path.dirname(__filename);
  const refPath = path.resolve(__dirname, "..", "references", fileName);
  const raw = await readFile(refPath, "utf8");
  return JSON.parse(raw) as unknown;
}

function formatError(error: unknown): string {
  if (error instanceof Error) {
    return error.message;
  }
  return String(error);
}

if (import.meta.url === `file://${process.argv[1]}`) {
  const args = process.argv.slice(2);
  runSync(args)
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
