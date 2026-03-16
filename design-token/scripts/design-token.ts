#!/usr/bin/env node

import { readdir, readFile } from "node:fs/promises";
import path from "node:path";
import { fileURLToPath } from "node:url";
import {
  buildEnvelope,
  writeArtifacts,
  type OutputFormat
} from "./lib/artifact-writer.js";
import {
  parseOklch,
  contrastRatio,
  passesAA,
  passesAAA,
  validateOklchBounds,
  formatOklch
} from "./lib/oklch.js";
import { validateAgainstSchema } from "./lib/schema-validator.js";
import {
  buildStyleDictionaryEntry,
  nestByPath,
  readTokenFile,
  writeTokenFile
} from "./lib/style-dictionary.js";
import type {
  ContrastCheck,
  OutputEnvelope,
  SkillWarning,
  TokenCategory,
  TokenEntry,
  TokenManifest,
  TokenTier,
  TokenValue
} from "./lib/types.js";
import { loadDsConfig } from "../../shared/lib/ds-config.js";

type Command = "create" | "modify" | "list";

export interface ParsedCliArgs {
  command: Command;
  projectRoot: string;
  tier?: TokenTier;
  tokenName?: string;
  value?: string;
  category?: TokenCategory;
  description?: string;
  references?: string;
  contrastAgainst?: string;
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

const VALID_TIERS: TokenTier[] = ["primitive", "semantic", "component"];
const VALID_CATEGORIES: TokenCategory[] = [
  "color",
  "spacing",
  "typography",
  "elevation",
  "border",
  "motion"
];

export function parseCliArgs(argv: string[], cwd: string): ParsedCliArgs {
  if (argv.length < 1) {
    throw new Error(
      "Usage: design-token <create|modify|list> --project-root <path> [flags]"
    );
  }

  const command = argv[0] as string;
  if (command !== "create" && command !== "modify" && command !== "list") {
    throw new Error(`Unsupported command: ${command}`);
  }

  const parsed: ParsedCliArgs = {
    command,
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
      case "--project-root":
        parsed.projectRoot = path.resolve(value);
        break;
      case "--tier":
        if (!VALID_TIERS.includes(value as TokenTier)) {
          throw new Error(`Invalid --tier value: ${value}`);
        }
        parsed.tier = value as TokenTier;
        break;
      case "--token-name":
        parsed.tokenName = value;
        break;
      case "--value":
        parsed.value = value;
        break;
      case "--category":
        if (!VALID_CATEGORIES.includes(value as TokenCategory)) {
          throw new Error(`Invalid --category value: ${value}`);
        }
        parsed.category = value as TokenCategory;
        break;
      case "--description":
        parsed.description = value;
        break;
      case "--references":
        parsed.references = value;
        break;
      case "--contrast-against":
        parsed.contrastAgainst = value;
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

export async function runToken(
  argv: string[],
  deps?: RunDependencies
): Promise<RunResult> {
  try {
    const parsed = parseCliArgs(argv, deps?.cwd ?? process.cwd());
    const warnings: SkillWarning[] = [];
    const now = (deps?.now ?? (() => new Date()))();

    const config = await loadDsConfig(parsed.projectRoot);
    let tokens: TokenEntry[] = [];
    let contrastChecks: ContrastCheck[] = [];

    switch (parsed.command) {
      case "create": {
        const result = await handleCreate(parsed, warnings, parsed.dryRun, config.tokens.directory);
        tokens = result.tokens;
        contrastChecks = result.contrastChecks;
        break;
      }
      case "modify": {
        const result = await handleModify(parsed, warnings, parsed.dryRun, config.tokens.directory);
        tokens = result.tokens;
        contrastChecks = result.contrastChecks;
        break;
      }
      case "list": {
        const result = await handleList(parsed, warnings, config.tokens.directory);
        tokens = result.tokens;
        contrastChecks = result.contrastChecks;
        break;
      }
    }

    if (parsed.dryRun) {
      warnings.push({
        severity: "suggestion",
        message: "Dry run: no files were written."
      });
    }

    const manifest: TokenManifest = {
      schema_version: "design-token.manifest.v1",
      source: {
        project_root: parsed.projectRoot,
        command: parsed.command,
        created_at: now.toISOString()
      },
      tokens,
      contrast_checks: contrastChecks
    };

    const manifestSchema = await readBundledReference("manifest-schema.v1.json");
    const validation = validateAgainstSchema(manifestSchema, manifest);
    if (!validation.valid) {
      return {
        envelope: buildEnvelope({
          status: "failure",
          warnings: validation.errors.map((error) => ({
            severity: "error",
            message: `Invalid manifest: ${error}`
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

interface HandleResult {
  tokens: TokenEntry[];
  contrastChecks: ContrastCheck[];
}

async function handleCreate(
  parsed: ParsedCliArgs,
  warnings: SkillWarning[],
  dryRun: boolean,
  tokensDirectory: string = "tokens"
): Promise<HandleResult> {
  if (!parsed.tokenName) {
    throw new Error("Missing required flag for create: --token-name");
  }
  if (!parsed.value) {
    throw new Error("Missing required flag for create: --value");
  }
  if (!parsed.tier) {
    throw new Error("Missing required flag for create: --tier");
  }
  if (!parsed.category) {
    throw new Error("Missing required flag for create: --category");
  }

  const tokenValue = buildTokenValue(parsed.value, parsed.category, warnings);

  const entry: TokenEntry = {
    name: parsed.tokenName,
    tier: parsed.tier,
    category: parsed.category,
    value: tokenValue
  };

  if (parsed.description) {
    entry.description = parsed.description;
  }
  if (parsed.references) {
    entry.references = parsed.references;
  }

  const contrastChecks: ContrastCheck[] = [];

  if (parsed.contrastAgainst && tokenValue.oklch) {
    const check = await resolveContrastCheck(
      parsed.tokenName,
      tokenValue,
      parsed.contrastAgainst,
      parsed.projectRoot,
      warnings,
      tokensDirectory
    );
    if (check) {
      contrastChecks.push(check);
    }
  }

  // Write to Style Dictionary JSON
  if (!dryRun) {
    const tokenDir = path.resolve(parsed.projectRoot, tokensDirectory);
    const tierFile = path.resolve(tokenDir, `${parsed.tier}.json`);

    let existing: Record<string, unknown> = {};
    try {
      existing = await readTokenFile(tierFile);
    } catch {
      // File does not exist yet, start fresh
    }

    const nested = nestByPath([entry]);
    deepMerge(existing, nested);
    await writeTokenFile(tierFile, existing);
  }

  return { tokens: [entry], contrastChecks };
}

async function handleModify(
  parsed: ParsedCliArgs,
  warnings: SkillWarning[],
  dryRun: boolean,
  tokensDirectory: string = "tokens"
): Promise<HandleResult> {
  if (!parsed.tokenName) {
    throw new Error("Missing required flag for modify: --token-name");
  }
  if (!parsed.value) {
    throw new Error("Missing required flag for modify: --value");
  }
  if (!parsed.tier) {
    throw new Error("Missing required flag for modify: --tier");
  }
  if (!parsed.category) {
    throw new Error("Missing required flag for modify: --category");
  }

  const tokenValue = buildTokenValue(parsed.value, parsed.category, warnings);

  const entry: TokenEntry = {
    name: parsed.tokenName,
    tier: parsed.tier,
    category: parsed.category,
    value: tokenValue
  };

  if (parsed.description) {
    entry.description = parsed.description;
  }
  if (parsed.references) {
    entry.references = parsed.references;
  }

  if (!dryRun) {
    const tokenDir = path.resolve(parsed.projectRoot, tokensDirectory);
    const tierFile = path.resolve(tokenDir, `${parsed.tier}.json`);

    let existing: Record<string, unknown>;
    try {
      existing = await readTokenFile(tierFile);
    } catch {
      throw new Error(
        `Token file not found: ${tierFile}. Cannot modify a token that does not exist.`
      );
    }

    const nested = nestByPath([entry]);
    deepMerge(existing, nested);
    await writeTokenFile(tierFile, existing);
  }

  const contrastChecks: ContrastCheck[] = [];
  if (parsed.contrastAgainst && tokenValue.oklch) {
    const check = await resolveContrastCheck(
      parsed.tokenName,
      tokenValue,
      parsed.contrastAgainst,
      parsed.projectRoot,
      warnings,
      tokensDirectory
    );
    if (check) {
      contrastChecks.push(check);
    }
  }

  return { tokens: [entry], contrastChecks };
}

async function handleList(
  parsed: ParsedCliArgs,
  warnings: SkillWarning[],
  tokensDirectory: string = "tokens"
): Promise<HandleResult> {
  const tokenDir = path.resolve(parsed.projectRoot, tokensDirectory);

  let files: string[];
  try {
    const entries = await readdir(tokenDir);
    files = entries
      .filter((entry) => entry.endsWith(".json"))
      .map((entry) => path.resolve(tokenDir, entry));
  } catch {
    warnings.push({
      severity: "warning",
      message: `Token directory not found: ${tokenDir}`
    });
    return { tokens: [], contrastChecks: [] };
  }

  const tokens: TokenEntry[] = [];

  for (const file of files) {
    try {
      const data = await readTokenFile(file);
      const tierName = path.basename(file, ".json");
      const tier = VALID_TIERS.includes(tierName as TokenTier)
        ? (tierName as TokenTier)
        : undefined;

      collectTokensFromObject(data, [], tier, tokens);
    } catch (error) {
      warnings.push({
        severity: "warning",
        message: `Failed to read token file ${file}: ${formatError(error)}`
      });
    }
  }

  return { tokens, contrastChecks: [] };
}

function collectTokensFromObject(
  obj: Record<string, unknown>,
  pathParts: string[],
  tier: TokenTier | undefined,
  tokens: TokenEntry[]
): void {
  for (const [key, val] of Object.entries(obj)) {
    if (typeof val !== "object" || val === null) {
      continue;
    }

    const record = val as Record<string, unknown>;

    // If this has a "value" property, it is a leaf token entry
    if ("value" in record && typeof record.value === "string") {
      const name = [...pathParts, key].join(".");
      const extensions =
        typeof record.$extensions === "object" && record.$extensions !== null
          ? (record.$extensions as Record<string, unknown>)
          : {};

      const tokenTier =
        tier ??
        (VALID_TIERS.includes(extensions.tier as TokenTier)
          ? (extensions.tier as TokenTier)
          : "primitive");

      const category = VALID_CATEGORIES.includes(extensions.category as TokenCategory)
        ? (extensions.category as TokenCategory)
        : (typeof record.type === "string" &&
              VALID_CATEGORIES.includes(record.type as TokenCategory)
            ? (record.type as TokenCategory)
            : "color");

      const tokenValue: TokenValue = { raw: record.value };
      const oklch = parseOklch(record.value);
      if (oklch) {
        tokenValue.oklch = oklch;
      }

      const entry: TokenEntry = {
        name,
        tier: tokenTier,
        category,
        value: tokenValue
      };

      if (typeof record.description === "string" && record.description) {
        entry.description = record.description;
      }
      if (typeof extensions.references === "string") {
        entry.references = extensions.references;
      }

      tokens.push(entry);
    } else {
      // Recurse into nested object
      collectTokensFromObject(record, [...pathParts, key], tier, tokens);
    }
  }
}

function buildTokenValue(
  raw: string,
  category: TokenCategory,
  warnings: SkillWarning[]
): TokenValue {
  const tokenValue: TokenValue = { raw };

  if (category === "color") {
    const oklch = parseOklch(raw);
    if (oklch) {
      tokenValue.oklch = oklch;
      const boundsErrors = validateOklchBounds(oklch);
      for (const err of boundsErrors) {
        warnings.push({
          severity: "warning",
          message: `OKLCH bounds warning: ${err}`
        });
      }
    }
  }

  return tokenValue;
}

async function resolveContrastCheck(
  tokenName: string,
  tokenValue: TokenValue,
  contrastAgainstName: string,
  projectRoot: string,
  warnings: SkillWarning[],
  tokensDirectory: string = "tokens"
): Promise<ContrastCheck | null> {
  if (!tokenValue.oklch) {
    return null;
  }

  // Search for the contrast-against token in all tier files
  const tokenDir = path.resolve(projectRoot, tokensDirectory);
  let targetOklch = null;

  for (const tier of VALID_TIERS) {
    const tierFile = path.resolve(tokenDir, `${tier}.json`);
    try {
      const data = await readTokenFile(tierFile);
      const found = findTokenValue(data, contrastAgainstName.split("."));
      if (found) {
        const parsed = parseOklch(found);
        if (parsed) {
          targetOklch = parsed;
          break;
        }
      }
    } catch {
      // File does not exist, skip
    }
  }

  if (!targetOklch) {
    warnings.push({
      severity: "warning",
      message: `Could not find OKLCH value for contrast token: ${contrastAgainstName}`
    });
    return null;
  }

  const ratio = contrastRatio(tokenValue.oklch, targetOklch);
  return {
    token_a: tokenName,
    token_b: contrastAgainstName,
    ratio: Math.round(ratio * 100) / 100,
    passes_aa: passesAA(ratio),
    passes_aaa: passesAAA(ratio)
  };
}

function findTokenValue(
  obj: Record<string, unknown>,
  parts: string[]
): string | null {
  let current: unknown = obj;

  for (const part of parts) {
    if (typeof current !== "object" || current === null) {
      return null;
    }
    current = (current as Record<string, unknown>)[part];
  }

  if (typeof current === "object" && current !== null && "value" in current) {
    const val = (current as Record<string, unknown>).value;
    if (typeof val === "string") {
      return val;
    }
  }

  return null;
}

function deepMerge(
  target: Record<string, unknown>,
  source: Record<string, unknown>
): void {
  for (const [key, val] of Object.entries(source)) {
    if (
      typeof val === "object" &&
      val !== null &&
      !Array.isArray(val) &&
      typeof target[key] === "object" &&
      target[key] !== null &&
      !Array.isArray(target[key]) &&
      !("value" in val)
    ) {
      deepMerge(
        target[key] as Record<string, unknown>,
        val as Record<string, unknown>
      );
    } else {
      target[key] = val;
    }
  }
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
  runToken(args)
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
