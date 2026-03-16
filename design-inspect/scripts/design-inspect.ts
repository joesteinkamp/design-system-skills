#!/usr/bin/env node

import { readFile } from "node:fs/promises";
import path from "node:path";
import {
  componentEntryId,
  defaultLearnCatalogPath,
  layoutEntryId,
  mergeComponentCatalogWithLearned,
  mergeTokenCatalogWithLearned,
  readLearnCatalog,
  tokenEntryId,
  upsertLearnCatalog,
  type LearnObservation
} from "../../shared/learn-catalog.js";
import {
  buildEnvelope,
  writeArtifacts,
  type OutputFormat
} from "./lib/artifact-writer.js";
import {
  createFixtureInvoker,
  FigmaMcpAdapter,
  isLikelyFigmaSource,
  type McpInvoker
} from "./lib/figma-mcp-adapter.js";
import {
  buildManifest,
  normalizeComponentCatalog,
  normalizeTokenCatalog
} from "./lib/resolvers.js";
import type {
  DesignInspectManifest,
  ManifestNode,
  OutputEnvelope,
  SkillWarning
} from "./lib/types.js";

type Target = "auto" | "figma" | "pen";

interface ParsedCliArgs {
  command: "inspect";
  source: string;
  target: Target;
  outDir: string;
  format: OutputFormat;
  learn: boolean;
  learnCatalogPath: string;
  componentManifestPath?: string;
  docsMachinePath?: string;
}

interface RunResult {
  envelope: OutputEnvelope;
  exitCode: number;
}

interface RunDependencies {
  invoker?: McpInvoker;
  now?: () => Date;
  cwd?: string;
}

export async function runInspect(
  argv: string[],
  deps?: RunDependencies
): Promise<RunResult> {
  try {
    const cwd = deps?.cwd ?? process.cwd();
    const parsed = parseCliArgs(argv, cwd);
    const warnings: SkillWarning[] = [];
    const target = resolveTarget(parsed.target, parsed.source);
    const now = deps?.now ?? (() => new Date());

    if (target === "pen") {
      return {
        envelope: buildEnvelope({
          status: "failure",
          warnings: [
            {
              severity: "error",
              message: "Target `pen` is not implemented in v1."
            }
          ],
          artifacts: []
        }),
        exitCode: 1
      };
    }

    const invoker =
      deps?.invoker ??
      (await resolveInvokerFromEnvironment()).invoker;
    const adapter = new FigmaMcpAdapter(invoker);
    const preflight = await adapter.preflight();
    warnings.push(...preflight.warnings);
    if (!preflight.ok) {
      return {
        envelope: buildEnvelope({
          status: "failure",
          warnings,
          artifacts: []
        }),
        exitCode: 1
      };
    }

    const read = await adapter.inspect(parsed.source);
    const componentCatalog = await readCatalog(
      parsed.componentManifestPath,
      "component-manifest",
      warnings,
      "components"
    );
    const docsMachine = await readCatalog(
      parsed.docsMachinePath,
      "docs-machine",
      warnings,
      "tokens"
    );
    const learnedCatalog = await readLearnCatalog(parsed.learnCatalogPath, warnings);
    const mergedComponentCatalog = mergeComponentCatalogWithLearned(
      normalizeComponentCatalog(componentCatalog),
      learnedCatalog
    );
    const mergedTokenCatalog = mergeTokenCatalogWithLearned(
      normalizeTokenCatalog(docsMachine),
      learnedCatalog
    );
    const inspectedAt = now().toISOString();

    const manifest = buildManifest({
      source: {
        input: parsed.source,
        file_key: read.parsed.fileKey,
        node_id: read.parsed.nodeId,
        inspected_at: inspectedAt
      },
      nodes: read.nodes,
      componentCatalog: mergedComponentCatalog,
      tokenCatalog: mergedTokenCatalog
    });

    const writes = await writeArtifacts({
      outDir: parsed.outDir,
      format: parsed.format,
      manifest,
      warnings
    });
    const artifacts = [...writes.artifacts];

    if (parsed.learn) {
      const observations = buildInspectLearnObservations(manifest);
      if (observations.length > 0) {
        try {
          const learnWrite = await upsertLearnCatalog({
            path: parsed.learnCatalogPath,
            writer: "inspect",
            observations,
            nowIso: inspectedAt
          });
          if (learnWrite.changed) {
            artifacts.push(parsed.learnCatalogPath);
          }
        } catch (error) {
          warnings.push({
            severity: "warning",
            message: `Failed to write learned catalog at ${parsed.learnCatalogPath}: ${formatError(
              error
            )}`
          });
        }
      }
    }

    return {
      envelope: buildEnvelope({
        status: "success",
        warnings,
        artifacts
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

export function parseCliArgs(argv: string[], cwd = process.cwd()): ParsedCliArgs {
  if (argv.length < 2) {
    throw new Error(
      "Usage: design-inspect inspect <figma-url-or-id> [--target auto|figma|pen] [--out <dir>] [--format json|md|both] [--component-manifest <path>] [--docs-machine <path>] [--learn on|off] [--learn-catalog <path>]"
    );
  }
  const command = argv[0];
  if (command !== "inspect") {
    throw new Error(`Unsupported command: ${command}`);
  }

  const source = argv[1];
  if (!source) {
    throw new Error("Missing required source argument.");
  }

  const parsed: ParsedCliArgs = {
    command: "inspect",
    source,
    target: "auto",
    outDir: cwd,
    format: "both",
    learn: true,
    learnCatalogPath: defaultLearnCatalogPath(cwd)
  };

  for (let i = 2; i < argv.length; i += 1) {
    const arg = argv[i];
    if (!arg) {
      throw new Error("Unexpected empty argument.");
    }
    if (!arg.startsWith("--")) {
      throw new Error(`Unexpected argument: ${arg}`);
    }
    const value = argv[i + 1];
    if (!value || value.startsWith("--")) {
      throw new Error(`Missing value for flag: ${arg}`);
    }

    switch (arg) {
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
      case "--learn":
        if (value !== "on" && value !== "off") {
          throw new Error(`Invalid --learn value: ${value}`);
        }
        parsed.learn = value === "on";
        break;
      case "--learn-catalog":
        parsed.learnCatalogPath = path.resolve(value);
        break;
      default:
        throw new Error(`Unknown flag: ${arg}`);
    }
    i += 1;
  }

  return parsed;
}

function resolveTarget(target: Target, source: string): Exclude<Target, "auto"> {
  if (target !== "auto") {
    return target;
  }
  if (isLikelyFigmaSource(source)) {
    return "figma";
  }
  throw new Error("Could not auto-detect target. Supply --target explicitly.");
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
      message: `No --${label} path provided. ${expectedShape} resolution may be limited.`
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

async function resolveInvokerFromEnvironment(): Promise<{ invoker: McpInvoker }> {
  const fixturePath = process.env.DESIGN_INSPECT_MCP_FIXTURE;
  if (fixturePath) {
    return { invoker: await createFixtureInvoker(fixturePath) };
  }
  throw new Error(
    "No MCP invoker provided. Set DESIGN_INSPECT_MCP_FIXTURE for local runs or provide an invoker in host integration."
  );
}

function formatError(error: unknown): string {
  if (error instanceof Error) {
    return error.message;
  }
  return String(error);
}

export function buildInspectLearnObservations(
  manifest: DesignInspectManifest
): LearnObservation[] {
  const observations: LearnObservation[] = [];
  const nodesById = new Map<string, ManifestNode>(
    manifest.nodes.map((node) => [node.id, node])
  );

  for (const component of manifest.components) {
    const node = nodesById.get(component.node_id);
    const fingerprint = node?.fingerprint;
    const aliases = new Set<string>();
    if (node?.name && normalizeText(node.name) !== normalizeText(component.name)) {
      aliases.add(node.name);
    }
    const observation: LearnObservation = {
      entry_id: componentEntryId({
        sourceComponentId: component.source_component_id,
        canonicalName: component.name,
        structureSignature: fingerprint?.structure_signature
      }),
      kind: "component",
      canonical_name: component.name,
      aliases: Array.from(aliases),
      confidence: clamp01(component.confidence.score),
      profile: {
        node_id: component.node_id,
        source_component_id: component.source_component_id,
        detached: component.props?.detached === true,
        fingerprint
      }
    };
    observations.push(observation);
  }

  for (const unresolved of manifest.unresolved) {
    if (unresolved.kind === "component") {
      const node = nodesById.get(unresolved.node_id);
      const fingerprint = node?.fingerprint;
      const candidateName = unresolved.candidates?.[0];
      const canonicalName = candidateName ?? node?.name ?? `node:${unresolved.node_id}`;
      const aliases = new Set<string>();
      if (node?.name && normalizeText(node.name) !== normalizeText(canonicalName)) {
        aliases.add(node.name);
      }
      for (const candidate of unresolved.candidates ?? []) {
        if (normalizeText(candidate) !== normalizeText(canonicalName)) {
          aliases.add(candidate);
        }
      }
      const observation: LearnObservation = {
        entry_id: componentEntryId({
          canonicalName,
          structureSignature: fingerprint?.structure_signature
        }),
        kind: "component",
        canonical_name: canonicalName,
        aliases: Array.from(aliases),
        confidence: clamp01(unresolved.score ?? 0),
        profile: {
          node_id: unresolved.node_id,
          reason: unresolved.reason,
          reason_code: unresolved.reason_code,
          candidates: unresolved.candidates ?? [],
          evidence: unresolved.evidence,
          fingerprint
        }
      };
      observations.push(observation);
      continue;
    }

    if (unresolved.kind === "token") {
      // Token unresolved entries stay provisional; only accepted mappings auto-promote.
      continue;
    }
  }

  for (const token of manifest.tokens) {
    const score = clamp01(token.confidence.score);
    if (score < 0.82) {
      continue;
    }
    observations.push({
      entry_id: tokenEntryId(token.category, token.token),
      kind: "token",
      canonical_name: token.token,
      confidence: score,
      force_promote: true,
      promotion_context: `inspect:token:${token.confidence.method}`,
      profile: {
        category: token.category,
        value: token.value,
        node_id: token.node_id
      }
    });
  }

  for (const node of manifest.nodes) {
    const fingerprint = node.fingerprint;
    if (!fingerprint) {
      continue;
    }
    const layoutConfidence = inferLayoutConfidence(fingerprint);
    observations.push({
      entry_id: layoutEntryId({
        structureSignature: fingerprint.structure_signature,
        layoutMode: fingerprint.layout_mode,
        childTypes: fingerprint.child_types
      }),
      kind: "layout",
      canonical_name: node.name,
      confidence: layoutConfidence,
      allow_recurrence_promotion: true,
      recurrence_min_seen: 3,
      recurrence_min_average_confidence: 0.82,
      profile: {
        node_id: node.id,
        node_type: node.type,
        fingerprint
      }
    });
  }

  return observations;
}

function inferLayoutConfidence(fingerprint: NonNullable<ManifestNode["fingerprint"]>): number {
  const repetitionBoost = Math.min(fingerprint.repetition_count, 4) * 0.04;
  const layoutBoost = fingerprint.layout_mode ? 0.08 : 0;
  return clamp01(0.72 + repetitionBoost + layoutBoost);
}

function normalizeText(value: string): string {
  return value.trim().toLowerCase().replace(/\s+/g, " ");
}

function clamp01(value: number): number {
  if (value < 0) {
    return 0;
  }
  if (value > 1) {
    return 1;
  }
  return value;
}

const isMainModule = process.argv[1]?.endsWith("design-inspect.ts");
if (isMainModule) {
  runInspect(process.argv.slice(2))
    .then((result) => {
      process.stdout.write(`${JSON.stringify(result.envelope, null, 2)}\n`);
      process.exitCode = result.exitCode;
    })
    .catch((error) => {
      const envelope = buildEnvelope({
        status: "failure",
        warnings: [{ severity: "error", message: formatError(error) }],
        artifacts: []
      });
      process.stdout.write(`${JSON.stringify(envelope, null, 2)}\n`);
      process.exitCode = 1;
    });
}
