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
  explainComponent,
  explainConvention,
  findComponent,
  getConventionNames,
  listComponents,
  loadComponentManifest,
  loadMachineSpec,
  parseQuery,
  type ComponentEntry,
  type MachineSpec
} from "./lib/knowledge-base.js";
import { validateAgainstSchema } from "./lib/schema-validator.js";
import type {
  ExplainerManifest,
  ExplainQuery,
  OutputEnvelope,
  SkillWarning
} from "./lib/types.js";

interface ParsedCliArgs {
  command: "explain";
  query: string;
  docsMachinePath?: string;
  componentManifestPath?: string;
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

export async function runExplain(argv: string[], deps?: RunDependencies): Promise<RunResult> {
  try {
    const parsed = parseCliArgs(argv, deps?.cwd ?? process.cwd());
    const warnings: SkillWarning[] = [];

    const query = parseQuery(parsed.query);

    let spec: MachineSpec = { schema_version: "docs.machine-spec.v1", components: [] };
    let manifest: ComponentEntry[] = [];

    if (parsed.docsMachinePath) {
      try {
        spec = await loadMachineSpec(parsed.docsMachinePath);
      } catch (error) {
        warnings.push({
          severity: "warning",
          message: `Failed to load docs-machine spec: ${formatError(error)}`
        });
      }
    } else {
      warnings.push({
        severity: "suggestion",
        message: "No --docs-machine path provided. Component detail may be limited."
      });
    }

    if (parsed.componentManifestPath) {
      try {
        manifest = await loadComponentManifest(parsed.componentManifestPath);
      } catch (error) {
        warnings.push({
          severity: "warning",
          message: `Failed to load component manifest: ${formatError(error)}`
        });
      }
    }

    const explanationResult = routeQuery(query, spec, manifest);

    const source: ExplainerManifest["source"] = {
      explained_at: (deps?.now ?? (() => new Date()))().toISOString()
    };
    if (parsed.docsMachinePath) {
      source.docs_machine_path = parsed.docsMachinePath;
    }
    if (parsed.componentManifestPath) {
      source.component_manifest_path = parsed.componentManifestPath;
    }

    const resultManifest: ExplainerManifest = {
      schema_version: "explainer.result.v1",
      source,
      query,
      result: explanationResult
    };

    const resultSchema = await readBundledReference("result-schema.v1.json");
    const validation = validateAgainstSchema(resultSchema, resultManifest);
    if (!validation.valid) {
      return {
        envelope: buildEnvelope({
          status: "failure",
          warnings: validation.errors.map((error) => ({
            severity: "error",
            message: `Invalid explainer output: ${error}`
          })),
          artifacts: []
        }),
        exitCode: 1
      };
    }

    const writes = await writeArtifacts({
      outDir: parsed.outDir,
      format: parsed.format,
      result: resultManifest,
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

function routeQuery(
  query: ExplainQuery,
  spec: MachineSpec,
  manifest: ComponentEntry[]
): {
  query: ExplainQuery;
  found: boolean;
  explanation: string;
  related_components?: string[];
  conventions?: string[];
} {
  switch (query.kind) {
    case "component": {
      const component = findComponent(query.subject, spec, manifest);
      if (component) {
        const explanation = explainComponent(component);
        const related = spec.components
          .filter((c) => c.name.toLowerCase() !== query.subject.toLowerCase())
          .map((c) => c.name)
          .slice(0, 5);
        const base: { query: ExplainQuery; found: boolean; explanation: string; related_components?: string[] } = {
          query,
          found: true,
          explanation
        };
        if (related.length > 0) {
          base.related_components = related;
        }
        return base;
      }
      return {
        query,
        found: false,
        explanation: `Component "${query.subject}" was not found in the design system spec or manifest.`
      };
    }

    case "convention": {
      const explanation = explainConvention(query.subject);
      const conventionNames = getConventionNames(query.subject);
      const found = conventionNames.length > 0;
      const base: { query: ExplainQuery; found: boolean; explanation: string; conventions?: string[] } = {
        query,
        found,
        explanation
      };
      if (found) {
        base.conventions = conventionNames;
      }
      return base;
    }

    case "token": {
      const explanation =
        "Design tokens are the atomic values that define visual properties in a design system. " +
        "They include colors, spacing, typography, border radii, shadows, and more. " +
        "Tokens are organized into tiers: primitives (raw values), semantic aliases " +
        "(meaning-based references), and component-scoped tokens.";
      return {
        query,
        found: true,
        explanation,
        conventions: [
          "Use semantic tokens over primitives in components",
          "Token tiers: primitive > semantic > component"
        ]
      };
    }

    case "general": {
      const explanation = listComponents(spec);
      return {
        query,
        found: spec.components.length > 0,
        explanation
      };
    }
  }
}

export function parseCliArgs(argv: string[], cwd: string): ParsedCliArgs {
  if (argv.length < 1) {
    throw new Error(
      "Usage: explainer explain --query <query> [--docs-machine <path>] [--component-manifest <path>] [--out <dir>] [--format json|md|both]"
    );
  }

  const command = argv[0];
  if (command !== "explain") {
    throw new Error(`Unsupported command: ${command}`);
  }

  const parsed: ParsedCliArgs = {
    command: "explain",
    query: "",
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
      case "--query":
        parsed.query = value;
        break;
      case "--docs-machine":
        parsed.docsMachinePath = path.resolve(value);
        break;
      case "--component-manifest":
        parsed.componentManifestPath = path.resolve(value);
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

  if (!parsed.query) {
    throw new Error("Missing required flag: --query");
  }

  return parsed;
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
  runExplain(args)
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
