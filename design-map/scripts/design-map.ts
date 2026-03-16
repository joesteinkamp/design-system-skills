#!/usr/bin/env node

import { readFile } from "node:fs/promises";
import path from "node:path";
import { fileURLToPath } from "node:url";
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
import { CacheStore } from "./lib/cache-store.js";
import {
  applyGuardrails,
  buildCacheKey,
  buildNodesById,
  createFixtureAdvisor,
  DeterministicDecider,
  HybridDecider,
  normalizeComponentCatalog,
  normalizeTokenCatalog
} from "./lib/decider.js";
import { validateAgainstSchema } from "./lib/schema-validator.js";
import type {
  DecisionRecord,
  DesignInspectManifest,
  DesignMapManifest,
  HybridAdvisor,
  OutputEnvelope,
  PathCounts,
  SkillWarning
} from "./lib/types.js";

type MapCommand = "map";

interface ParsedCliArgs {
  command: MapCommand;
  inspectManifestPath: string;
  outDir: string;
  format: OutputFormat;
  componentManifestPath?: string;
  docsMachinePath?: string;
  cachePath: string;
  learn: boolean;
  learnCatalogPath: string;
}

interface RunResult {
  envelope: OutputEnvelope;
  exitCode: number;
}

interface RunDependencies {
  now?: () => Date;
  cwd?: string;
  advisor?: HybridAdvisor | null;
}

const HUMAN_OVERRIDE_THRESHOLD = 0.75;

export async function runMap(argv: string[], deps?: RunDependencies): Promise<RunResult> {
  try {
    const cwd = deps?.cwd ?? process.cwd();
    const parsed = parseCliArgs(argv, cwd);
    const warnings: SkillWarning[] = [];

    const inspectSchema = await readBundledReference("inspect-manifest-schema.v1.json");
    const resolvedSchema = await readBundledReference("resolved-schema.v1.json");

    const inspectManifest = (await readJsonFile(parsed.inspectManifestPath)) as unknown;
    const inspectValidation = validateAgainstSchema(inspectSchema, inspectManifest);
    if (!inspectValidation.valid) {
      return {
        envelope: buildEnvelope({
          status: "failure",
          warnings: inspectValidation.errors.map((error) => ({
            severity: "error" as const,
            message: `Invalid inspect manifest: ${error}`
          })),
          artifacts: []
        }),
        exitCode: 1
      };
    }

    const manifest = inspectManifest as DesignInspectManifest;
    const componentCatalog = await readCatalog(
      parsed.componentManifestPath,
      "component-manifest",
      warnings,
      "components"
    );
    const tokenCatalog = await readCatalog(
      parsed.docsMachinePath,
      "docs-machine",
      warnings,
      "tokens"
    );

    const learnedCatalog = await readLearnCatalog(parsed.learnCatalogPath, warnings);
    const context = {
      nodesById: buildNodesById(manifest.nodes),
      componentCatalog: mergeComponentCatalogWithLearned(
        normalizeComponentCatalog(componentCatalog),
        learnedCatalog
      ),
      tokenCatalog: mergeTokenCatalogWithLearned(
        normalizeTokenCatalog(tokenCatalog),
        learnedCatalog
      )
    };

    const cacheStore = await CacheStore.load(parsed.cachePath, warnings);
    const deterministicDecider = new DeterministicDecider();
    const advisor =
      deps?.advisor !== undefined
        ? deps.advisor
        : await resolveAdvisorFromEnvironment(warnings);
    const hybridDecider = new HybridDecider(advisor, HUMAN_OVERRIDE_THRESHOLD);

    const nowIso = (deps?.now ?? (() => new Date()))().toISOString();

    const decisions: DecisionRecord[] = [];
    const unresolvedRemaining: DesignMapManifest["unresolved_remaining"] = [];
    const learnObservations: LearnObservation[] = [];

    for (const unresolved of manifest.unresolved) {
      const cacheKey = buildCacheKey(unresolved);
      const cached = cacheStore.get(cacheKey);

      let decision: DecisionRecord;
      if (cached) {
        const fromCache: DecisionRecord = {
          unresolved_ref: {
            kind: unresolved.kind,
            node_id: unresolved.node_id,
            reason: unresolved.reason
          },
          path: cached.path,
          rationale: cached.rationale,
          confidence: cached.confidence,
          human_override_required: cached.human_override_required,
          guardrail_checks: cached.guardrail_checks
        };
        if (cached.recommended_component) {
          fromCache.recommended_component = cached.recommended_component;
        }
        if (cached.component_spec) {
          fromCache.component_spec = cached.component_spec;
        }
        if (cached.one_off_spec) {
          fromCache.one_off_spec = cached.one_off_spec;
        }
        decision = fromCache;
      } else {
        const deterministic = deterministicDecider.decide(unresolved, context);
        decision = await hybridDecider.decide(
          unresolved,
          deterministic,
          context,
          cacheKey
        );
      }

      const guarded = applyGuardrails(decision, context, HUMAN_OVERRIDE_THRESHOLD);
      decisions.push(guarded);
      learnObservations.push(...buildMapLearnObservations(unresolved, guarded, context));

      if (!cached) {
        cacheStore.set(cacheKey, guarded, nowIso);
      }

      for (const check of guarded.guardrail_checks) {
        if (check.status === "fail") {
          warnings.push({
            severity: "warning",
            message: `Guardrail ${check.name} failed for ${unresolved.kind}:${unresolved.node_id} - ${check.detail}`
          });
        }
      }

      if (guarded.human_override_required) {
        unresolvedRemaining.push({
          kind: unresolved.kind,
          node_id: unresolved.node_id,
          reason: unresolved.reason
        });
      }
    }

    await cacheStore.save(warnings);

    const pathCounts: PathCounts = {
      "extend-existing": decisions.filter((entry) => entry.path === "extend-existing")
        .length,
      "create-component": decisions.filter((entry) => entry.path === "create-component")
        .length,
      "one-off": decisions.filter((entry) => entry.path === "one-off").length
    };

    const resolvedManifest: DesignMapManifest = {
      schema_version: "design-map.resolved.v1",
      source: {
        inspect_manifest_path: parsed.inspectManifestPath,
        inspect_schema_version: manifest.schema_version,
        input_target: manifest.source?.target,
        input_file_key: manifest.source?.file_key,
        input_node_id: manifest.source?.node_id,
        resolved_at: nowIso
      },
      policy: {
        mode: "hybrid",
        deterministic_version: "v1",
        human_override_threshold: HUMAN_OVERRIDE_THRESHOLD
      },
      cache: cacheStore.getSummary(),
      decisions,
      unresolved_remaining: unresolvedRemaining,
      summary: {
        total_unresolved: manifest.unresolved.length,
        resolved_count: decisions.length,
        remaining_count: unresolvedRemaining.length,
        human_override_count: decisions.filter((entry) => entry.human_override_required)
          .length,
        path_counts: pathCounts
      }
    };

    const decisionErrors = validateDecisionPayloads(resolvedManifest.decisions);
    if (decisionErrors.length > 0) {
      return {
        envelope: buildEnvelope({
          status: "failure",
          warnings: decisionErrors.map((error) => ({
            severity: "error" as const,
            message: `Invalid design-map output: ${error}`
          })),
          artifacts: []
        }),
        exitCode: 1
      };
    }

    const resolvedValidation = validateAgainstSchema(resolvedSchema, resolvedManifest);
    if (!resolvedValidation.valid) {
      return {
        envelope: buildEnvelope({
          status: "failure",
          warnings: resolvedValidation.errors.map((error) => ({
            severity: "error" as const,
            message: `Invalid design-map output: ${error}`
          })),
          artifacts: []
        }),
        exitCode: 1
      };
    }

    const writes = await writeArtifacts({
      outDir: parsed.outDir,
      format: parsed.format,
      manifest: resolvedManifest,
      warnings
    });
    const artifacts = [...writes.artifacts];

    if (parsed.learn && learnObservations.length > 0) {
      try {
        const learnWrite = await upsertLearnCatalog({
          path: parsed.learnCatalogPath,
          writer: "map",
          observations: learnObservations,
          nowIso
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

export function parseCliArgs(argv: string[], cwd: string): ParsedCliArgs {
  if (argv.length < 2) {
    throw new Error(
      "Usage: design-map map <inspect-manifest-path> [--out <dir>] [--format json|md|both] [--component-manifest <path>] [--docs-machine <path>] [--cache <path>] [--learn on|off] [--learn-catalog <path>]"
    );
  }

  const command = argv[0];
  if (command !== "map") {
    throw new Error(`Unsupported command: ${command}`);
  }

  const inspectManifestPath = path.resolve(argv[1] ?? "");
  if (!inspectManifestPath) {
    throw new Error("Missing required inspect manifest path argument.");
  }

  const parsed: ParsedCliArgs = {
    command: "map",
    inspectManifestPath,
    outDir: cwd,
    format: "both",
    cachePath: path.resolve(cwd, ".design-map-cache.v1.json"),
    learn: true,
    learnCatalogPath: defaultLearnCatalogPath(cwd)
  };

  for (let i = 2; i < argv.length; i += 1) {
    const arg = argv[i];
    if (!arg?.startsWith("--")) {
      throw new Error(`Unexpected argument: ${arg}`);
    }

    const value = argv[i + 1];
    if (!value || value.startsWith("--")) {
      throw new Error(`Missing value for flag: ${arg}`);
    }

    switch (arg) {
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
      case "--cache":
        parsed.cachePath = path.resolve(value);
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

async function resolveAdvisorFromEnvironment(
  warnings: SkillWarning[]
): Promise<HybridAdvisor | null> {
  const fixturePath = process.env.DESIGN_MAP_DECIDER_FIXTURE;
  if (fixturePath) {
    return createFixtureAdvisor(path.resolve(fixturePath));
  }

  warnings.push({
    severity: "suggestion",
    message:
      "No hybrid advisor configured. Set DESIGN_MAP_DECIDER_FIXTURE for deterministic hybrid overrides in local runs."
  });

  return null;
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
      message: `No --${label} path provided. ${expectedShape} alignment checks may be limited.`
    });
    return {};
  }

  try {
    return await readJsonFile(maybePath);
  } catch (error) {
    warnings.push({
      severity: "warning",
      message: `Failed to read ${label} file at ${maybePath}: ${formatError(error)}`
    });
    return {};
  }
}

async function readBundledReference(fileName: string): Promise<unknown> {
  const scriptDir = path.dirname(fileURLToPath(import.meta.url));
  const filePath = path.resolve(scriptDir, "..", "references", fileName);
  return readJsonFile(filePath);
}

async function readJsonFile(filePath: string): Promise<unknown> {
  const raw = await readFile(filePath, "utf8");
  return JSON.parse(raw) as unknown;
}

function validateDecisionPayloads(decisions: DecisionRecord[]): string[] {
  const errors: string[] = [];

  decisions.forEach((decision, index) => {
    const hasRecommended = decision.recommended_component !== undefined;
    const hasComponentSpec = decision.component_spec !== undefined;
    const hasOneOff = decision.one_off_spec !== undefined;
    const payloadCount = [hasRecommended, hasComponentSpec, hasOneOff].filter(Boolean)
      .length;

    if (payloadCount !== 1) {
      errors.push(`$.decisions[${index}]: expected exactly one path payload.`);
      return;
    }

    if (decision.path === "extend-existing" && !hasRecommended) {
      errors.push(
        `$.decisions[${index}]: path extend-existing requires recommended_component.`
      );
    }
    if (decision.path === "create-component" && !hasComponentSpec) {
      errors.push(
        `$.decisions[${index}]: path create-component requires component_spec.`
      );
    }
    if (decision.path === "one-off") {
      if (!hasOneOff) {
        errors.push(`$.decisions[${index}]: path one-off requires one_off_spec.`);
      }
      if (decision.one_off_spec?.lint_required !== true) {
        errors.push(
          `$.decisions[${index}]: one_off_spec.lint_required must be true.`
        );
      }
    }
  });

  return errors;
}

export function buildMapLearnObservations(
  unresolved: DesignInspectManifest["unresolved"][number],
  decision: DecisionRecord,
  context: {
    nodesById: ReturnType<typeof buildNodesById>;
  }
): LearnObservation[] {
  const node = context.nodesById.get(unresolved.node_id);
  const fingerprint = node?.fingerprint;
  const hasGuardrailFail = decision.guardrail_checks.some((check) => check.status === "fail");
  const score = clamp01(unresolved.score ?? decision.confidence);

  if (unresolved.kind === "component") {
    const canonicalName =
      decision.recommended_component?.name ??
      unresolved.candidates?.[0] ??
      node?.name ??
      `component:${unresolved.node_id}`;
    const aliases = new Set<string>();
    if (node?.name && normalizeText(node.name) !== normalizeText(canonicalName)) {
      aliases.add(node.name);
    }
    for (const candidate of unresolved.candidates ?? []) {
      if (normalizeText(candidate) !== normalizeText(canonicalName)) {
        aliases.add(candidate);
      }
    }
    const passesBalancedGate =
      decision.path === "extend-existing" &&
      decision.confidence >= 0.82 &&
      decision.human_override_required === false &&
      hasGuardrailFail === false &&
      typeof decision.recommended_component?.name === "string" &&
      decision.recommended_component.name.length > 0;

    return [
      {
        entry_id: componentEntryId({
          canonicalName,
          structureSignature: fingerprint?.structure_signature
        }),
        kind: "component",
        canonical_name: canonicalName,
        aliases: Array.from(aliases),
        confidence: clamp01(decision.confidence),
        force_promote: passesBalancedGate,
        promotion_context: passesBalancedGate ? "map:balanced-gate" : undefined,
        profile: {
          node_id: unresolved.node_id,
          reason: unresolved.reason,
          reason_code: unresolved.reason_code,
          decision_path: decision.path,
          fingerprint
        }
      }
    ];
  }

  if (unresolved.kind === "token") {
    const parsedToken = parseTokenReason(unresolved.reason);
    const canonicalName =
      unresolved.candidates?.[0] ?? parsedToken.value ?? `token:${unresolved.node_id}`;
    const category = parsedToken.category ?? "unknown";
    return [
      {
        entry_id: tokenEntryId(category, canonicalName),
        kind: "token",
        canonical_name: canonicalName,
        aliases: unresolved.candidates?.slice(1) ?? [],
        confidence: score,
        allow_recurrence_promotion: true,
        recurrence_min_seen: 3,
        recurrence_min_average_confidence: 0.82,
        guard_ok: !hasGuardrailFail,
        profile: {
          node_id: unresolved.node_id,
          reason: unresolved.reason,
          category,
          value: parsedToken.value
        }
      }
    ];
  }

  const structureSignature = fingerprint?.structure_signature ?? `node:${unresolved.node_id}`;
  return [
    {
      entry_id: layoutEntryId({
        structureSignature,
        layoutMode: fingerprint?.layout_mode,
        childTypes: fingerprint?.child_types ?? []
      }),
      kind: "layout",
      canonical_name: unresolved.candidates?.[0] ?? node?.name ?? "layout-pattern",
      confidence: score,
      allow_recurrence_promotion: true,
      recurrence_min_seen: 3,
      recurrence_min_average_confidence: 0.82,
      guard_ok: !hasGuardrailFail,
      profile: {
        node_id: unresolved.node_id,
        reason: unresolved.reason,
        fingerprint
      }
    }
  ];
}

function parseTokenReason(reason: string): { category?: string; value?: string } {
  const exact = /for\s+([a-zA-Z0-9_.-]+)\s+value\s+(.+?)\.?$/i.exec(reason.trim());
  if (!exact) {
    return {};
  }
  return {
    category: exact[1],
    value: exact[2]
  };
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

function formatError(error: unknown): string {
  if (error instanceof Error) {
    return error.message;
  }
  return String(error);
}

async function main(): Promise<void> {
  const result = await runMap(process.argv.slice(2));
  process.stdout.write(`${JSON.stringify(result.envelope, null, 2)}\n`);
  process.exitCode = result.exitCode;
}

if (import.meta.url === `file://${process.argv[1]}`) {
  void main();
}
