#!/usr/bin/env node

import { readFile } from "node:fs/promises";
import path from "node:path";
import { fileURLToPath } from "node:url";
import {
  buildEnvelope,
  writeArtifacts,
  type OutputFormat
} from "./lib/artifact-writer.js";
import { extractComponentSpecs } from "./lib/extractor.js";
import { validateAgainstSchema } from "./lib/schema-validator.js";
import type {
  DocsManifest,
  DocsTarget,
  MachineSpec,
  OutputEnvelope,
  SkillWarning
} from "./lib/types.js";

interface ParsedCliArgs {
  command: "generate";
  projectRoot: string;
  component?: string;
  target: DocsTarget;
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

export async function runDocs(argv: string[], deps?: RunDependencies): Promise<RunResult> {
  try {
    const parsed = parseCliArgs(argv, deps?.cwd ?? process.cwd());
    const warnings: SkillWarning[] = [];

    const componentNames = parsed.component ? [parsed.component] : undefined;
    const specs = await extractComponentSpecs(parsed.projectRoot, componentNames);

    if (specs.length === 0) {
      warnings.push({
        severity: "warning",
        message: parsed.component
          ? `No component named "${parsed.component}" found in project.`
          : "No components found in project."
      });
    }

    const generatedAt = (deps?.now ?? (() => new Date()))().toISOString();

    const manifest: DocsManifest = {
      schema_version: "docs.manifest.v1",
      source: {
        project_root: parsed.projectRoot,
        generated_at: generatedAt
      },
      target: parsed.target,
      components: specs,
      file_conventions: {
        mdx_pattern: "src/components/{name}/{name}.docs.mdx",
        css_pattern: "src/components/{name}/{name}.module.css"
      }
    };

    const machineSpec: MachineSpec = {
      schema_version: "docs.machine-spec.v1",
      source: {
        project_root: parsed.projectRoot,
        generated_at: generatedAt
      },
      components: specs
    };

    const schemaToValidate =
      parsed.target === "machine"
        ? await readBundledReference("machine-spec-schema.v1.json")
        : await readBundledReference("manifest-schema.v1.json");

    const valueToValidate = parsed.target === "machine" ? machineSpec : manifest;
    const validation = validateAgainstSchema(schemaToValidate, valueToValidate);
    if (!validation.valid) {
      return {
        envelope: buildEnvelope({
          status: "failure",
          warnings: validation.errors.map((error) => ({
            severity: "error",
            message: `Invalid docs output: ${error}`
          })),
          artifacts: []
        }),
        exitCode: 1
      };
    }

    if (parsed.target === "both") {
      const machineSchema = await readBundledReference("machine-spec-schema.v1.json");
      const machineValidation = validateAgainstSchema(machineSchema, machineSpec);
      if (!machineValidation.valid) {
        return {
          envelope: buildEnvelope({
            status: "failure",
            warnings: machineValidation.errors.map((error) => ({
              severity: "error",
              message: `Invalid docs machine-spec output: ${error}`
            })),
            artifacts: []
          }),
          exitCode: 1
        };
      }
    }

    const writes = await writeArtifacts({
      outDir: parsed.outDir,
      format: parsed.format,
      target: parsed.target,
      manifest,
      machineSpec,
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
      "Usage: docs generate --project-root <path> [--component <name>] [--target human|machine|both] [--out <dir>] [--format json|md|both]"
    );
  }

  const command = argv[0];
  if (command !== "generate") {
    throw new Error(`Unsupported command: ${command}`);
  }

  const parsed: ParsedCliArgs = {
    command: "generate",
    projectRoot: "",
    target: "both",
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
      case "--component":
        parsed.component = value;
        break;
      case "--target":
        if (value !== "human" && value !== "machine" && value !== "both") {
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

async function readBundledReference(fileName: string): Promise<unknown> {
  const __filename = fileURLToPath(import.meta.url);
  const __dirname = path.dirname(__filename);
  const refPath = path.resolve(__dirname, "..", "references", fileName);
  return await readJsonFile(refPath);
}

async function readJsonFile(filePath: string): Promise<unknown> {
  const raw = await readFile(filePath, "utf8");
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
  runDocs(args)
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
