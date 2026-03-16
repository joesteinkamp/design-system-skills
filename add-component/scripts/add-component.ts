#!/usr/bin/env node

import { mkdir, writeFile, readFile } from "node:fs/promises";
import path from "node:path";
import { fileURLToPath } from "node:url";
import {
  buildEnvelope,
  writeArtifacts,
  type OutputFormat
} from "./lib/artifact-writer.js";
import { validateAgainstSchema } from "./lib/schema-validator.js";
import {
  generateComponentTsx,
  generateTestTsx,
  generateStoryTsx,
  generateFigmaBindingTsx,
  generateComponentTokens
} from "./lib/templates.js";
import type {
  ComponentCategory,
  OutputEnvelope,
  ScaffoldManifest,
  ScaffoldedFile,
  SkillWarning,
  VariantDefinition
} from "./lib/types.js";
import { loadDsConfig, type DsConfig } from "../../shared/lib/ds-config.js";

interface ParsedCliArgs {
  command: "scaffold";
  name: string;
  category: ComponentCategory;
  variants: VariantDefinition[];
  projectRoot: string;
  outDir: string;
  format: OutputFormat;
  dryRun: boolean;
}

interface RunResult {
  envelope: OutputEnvelope;
  exitCode: number;
}

interface RunDependencies {
  now?: () => Date;
  cwd?: string;
}

const PASCAL_CASE_RE = /^[A-Z][A-Za-z0-9]+$/;

export function parseCliArgs(argv: string[], cwd: string): ParsedCliArgs {
  if (argv.length < 1) {
    throw new Error(
      "Usage: add-component scaffold --name <PascalCaseName> --project-root <path> [--category primitive|composite|layout|feedback|navigation] [--variants '<json>'] [--out <dir>] [--format json|md|both]"
    );
  }

  const command = argv[0];
  if (command !== "scaffold") {
    throw new Error(`Unsupported command: ${command}`);
  }

  const parsed: ParsedCliArgs = {
    command: "scaffold",
    name: "",
    category: "primitive",
    variants: [],
    projectRoot: "",
    outDir: cwd,
    format: "both",
    dryRun: false
  };

  for (let i = 1; i < argv.length; i += 1) {
    const arg = argv[i];
    if (!arg?.startsWith("--")) {
      throw new Error(`Unexpected argument: ${arg}`);
    }

    if (arg === "--dry-run") {
      parsed.dryRun = true;
      continue;
    }

    const value = argv[i + 1];
    if (!value || value.startsWith("--")) {
      throw new Error(`Missing value for flag: ${arg}`);
    }

    switch (arg) {
      case "--name":
        parsed.name = value;
        break;
      case "--category": {
        const validCategories: ComponentCategory[] = [
          "primitive",
          "composite",
          "layout",
          "feedback",
          "navigation"
        ];
        if (!validCategories.includes(value as ComponentCategory)) {
          throw new Error(`Invalid --category value: ${value}`);
        }
        parsed.category = value as ComponentCategory;
        break;
      }
      case "--variants":
        try {
          parsed.variants = JSON.parse(value) as VariantDefinition[];
        } catch {
          throw new Error(`Invalid --variants JSON: ${value}`);
        }
        break;
      case "--project-root":
        parsed.projectRoot = path.resolve(value);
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

  if (!parsed.name) {
    throw new Error("Missing required flag: --name");
  }
  if (!parsed.projectRoot) {
    throw new Error("Missing required flag: --project-root");
  }

  return parsed;
}

export async function runScaffold(
  argv: string[],
  deps?: RunDependencies
): Promise<RunResult> {
  try {
    const parsed = parseCliArgs(argv, deps?.cwd ?? process.cwd());
    const warnings: SkillWarning[] = [];

    if (!PASCAL_CASE_RE.test(parsed.name)) {
      return {
        envelope: buildEnvelope({
          status: "failure",
          warnings: [
            {
              severity: "error",
              message: `Component name "${parsed.name}" is not PascalCase. Use a name like "AlertDialog" or "Button".`
            }
          ],
          artifacts: []
        }),
        exitCode: 1
      };
    }

    const config = await loadDsConfig(parsed.projectRoot);
    const componentDir = path.resolve(parsed.projectRoot, config.components.directory, parsed.name);
    const tokensDir = path.resolve(componentDir, "tokens");

    const generatedFiles: ScaffoldedFile[] = [];

    const ext = config.components.fileExtension;
    const componentPath = path.resolve(componentDir, `${parsed.name}${ext}`);
    generatedFiles.push({ path: componentPath, kind: "component" });

    const testPath = path.resolve(componentDir, `${parsed.name}.test${ext}`);
    generatedFiles.push({ path: testPath, kind: "test" });

    if (config.components.storybook) {
      const storyPath = path.resolve(componentDir, `${parsed.name}.stories${ext}`);
      generatedFiles.push({ path: storyPath, kind: "story" });
    }

    if (config.components.figmaCodeConnect) {
      const figmaPath = path.resolve(componentDir, `${parsed.name}.figma${ext}`);
      generatedFiles.push({ path: figmaPath, kind: "figma-binding" });
    }

    const tokensPath = path.resolve(tokensDir, `${parsed.name}.tokens.json`);
    generatedFiles.push({ path: tokensPath, kind: "tokens" });

    if (!parsed.dryRun) {
      await mkdir(tokensDir, { recursive: true });

      const componentCode = generateComponentTsx(
        parsed.name,
        parsed.category,
        parsed.variants
      );
      await writeFile(componentPath, componentCode, "utf8");

      const testCode = generateTestTsx(parsed.name, config.components.testFramework);
      await writeFile(testPath, testCode, "utf8");

      if (config.components.storybook) {
        const storyPath = path.resolve(componentDir, `${parsed.name}.stories${ext}`);
        const storyCode = generateStoryTsx(parsed.name, parsed.variants);
        await writeFile(storyPath, storyCode, "utf8");
      }

      if (config.components.figmaCodeConnect) {
        const figmaPath = path.resolve(componentDir, `${parsed.name}.figma${ext}`);
        const figmaCode = generateFigmaBindingTsx(parsed.name);
        await writeFile(figmaPath, figmaCode, "utf8");
      }

      const tokens = generateComponentTokens(parsed.name, parsed.category);
      await writeFile(tokensPath, `${JSON.stringify(tokens, null, 2)}\n`, "utf8");

      const registryPath = path.resolve(parsed.projectRoot, "component-registry.json");
      try {
        const raw = await readFile(registryPath, "utf8");
        const registry = JSON.parse(raw) as { components: Array<{ name: string; category: string; path: string }> };
        registry.components.push({
          name: parsed.name,
          category: parsed.category,
          path: path.relative(parsed.projectRoot, componentDir)
        });
        await writeFile(registryPath, `${JSON.stringify(registry, null, 2)}\n`, "utf8");
        generatedFiles.push({ path: registryPath, kind: "registry" });
      } catch {
        warnings.push({
          severity: "suggestion",
          message: `No component-registry.json found at project root. Skipping registry update.`
        });
      }
    } else {
      warnings.push({
        severity: "suggestion",
        message: "Dry run: no files were written."
      });
    }

    const manifest: ScaffoldManifest = {
      schema_version: "add-component.manifest.v1",
      source: {
        project_root: parsed.projectRoot,
        created_at: (deps?.now ?? (() => new Date()))().toISOString()
      },
      component: {
        name: parsed.name,
        category: parsed.category,
        variants: parsed.variants
      },
      generated_files: generatedFiles
    };

    const manifestSchema = await readBundledReference("manifest-schema.v1.json");
    const validation = validateAgainstSchema(manifestSchema, manifest);
    if (!validation.valid) {
      return {
        envelope: buildEnvelope({
          status: "failure",
          warnings: validation.errors.map((error) => ({
            severity: "error",
            message: `Invalid manifest output: ${error}`
          })),
          artifacts: []
        }),
        exitCode: 1
      };
    }

    const writes = await writeArtifacts({
      outDir: parsed.outDir,
      format: parsed.format,
      manifest,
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
  runScaffold(args)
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
