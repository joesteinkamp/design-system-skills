import { readFile } from "node:fs/promises";
import type {
  ComponentDefinition,
  ComponentSpec,
  DeciderContext,
  DecisionRecord,
  DeterministicDecision,
  GuardrailCheck,
  HybridAdvisor,
  HybridDecisionOverride,
  InspectManifestNode,
  InspectUnresolvedEntry,
  OneOffSpec,
  RecommendedComponent,
  TokenDefinition
} from "./types.js";

const FUZZY_THRESHOLD = 0.82;
const FINGERPRINT_HIGH_THRESHOLD = 0.78;
const FINGERPRINT_MID_THRESHOLD = 0.6;

export class DeterministicDecider {
  decide(
    unresolved: InspectUnresolvedEntry,
    context: DeciderContext
  ): DeterministicDecision {
    const node = context.nodesById.get(unresolved.node_id);
    const nodeName = node?.name ?? "Unknown node";
    const score = clamp01(unresolved.score ?? 0);

    if (unresolved.kind === "component") {
      return this.decideComponent(unresolved, nodeName, score, context);
    }

    if (unresolved.kind === "token") {
      const oneOffSpec = buildOneOffSpec(
        unresolved,
        nodeName,
        context.tokenCatalog,
        "token"
      );
      return {
        decision: {
          unresolved_ref: unresolvedToRef(unresolved),
          path: "one-off",
          rationale:
            "Token mismatch is constrained as one-off rendering with explicit token requirements.",
          confidence: score > 0 ? Math.max(0.62, score) : 0.68,
          human_override_required: false,
          guardrail_checks: [],
          one_off_spec: oneOffSpec
        },
        ambiguous: true
      };
    }

    const oneOffSpec = buildOneOffSpec(
      unresolved,
      nodeName,
      context.tokenCatalog,
      "layout"
    );
    return {
      decision: {
        unresolved_ref: unresolvedToRef(unresolved),
        path: "one-off",
        rationale:
          "Layout mismatch is routed to a tokenized one-off implementation with lint gating.",
        confidence: score > 0 ? Math.max(0.6, score) : 0.66,
        human_override_required: false,
        guardrail_checks: [],
        one_off_spec: oneOffSpec
      },
      ambiguous: true
    };
  }

  private decideComponent(
    unresolved: InspectUnresolvedEntry,
    nodeName: string,
    score: number,
    context: DeciderContext
  ): DeterministicDecision {
    const candidateName = unresolved.candidates?.[0];
    const fingerprintEvidence = unresolved.evidence;
    const fingerprintScore =
      fingerprintEvidence?.method === "fingerprint-weighted"
        ? clamp01(fingerprintEvidence.weighted_score)
        : undefined;

    if (fingerprintScore !== undefined) {
      if (candidateName && fingerprintScore >= FINGERPRINT_HIGH_THRESHOLD) {
        return {
          decision: {
            unresolved_ref: unresolvedToRef(unresolved),
            path: "extend-existing",
            rationale: `Fingerprint evidence strongly supports \`${candidateName}\` (weighted=${fingerprintScore.toFixed(
              2
            )}).`,
            confidence: Math.max(fingerprintScore, FINGERPRINT_HIGH_THRESHOLD),
            human_override_required: false,
            guardrail_checks: [],
            recommended_component: {
              name: candidateName
            }
          },
          ambiguous: fingerprintScore < 0.86
        };
      }

      if (candidateName && fingerprintScore >= FINGERPRINT_MID_THRESHOLD) {
        return {
          decision: {
            unresolved_ref: unresolvedToRef(unresolved),
            path: "extend-existing",
            rationale: `Fingerprint evidence moderately supports \`${candidateName}\` (weighted=${fingerprintScore.toFixed(
              2
            )}); require review before extension.`,
            confidence: Math.max(fingerprintScore, 0.62),
            human_override_required: false,
            guardrail_checks: [],
            recommended_component: {
              name: candidateName
            }
          },
          ambiguous: true
        };
      }

      const fingerprintSpec = buildComponentSpec(nodeName, context);
      return {
        decision: {
          unresolved_ref: unresolvedToRef(unresolved),
          path: "create-component",
          rationale:
            "Fingerprint evidence is below extension threshold; recommend creating a new component spec.",
          confidence: fingerprintScore > 0 ? Math.max(0.56, fingerprintScore) : 0.64,
          human_override_required: false,
          guardrail_checks: [],
          component_spec: fingerprintSpec
        },
        ambiguous: true
      };
    }

    if (unresolved.reason_code === "detached_name_no_match") {
      if (candidateName && score >= 0.6) {
        return {
          decision: {
            unresolved_ref: unresolvedToRef(unresolved),
            path: "extend-existing",
            rationale: `Detached frame name did not match exactly; candidate \`${candidateName}\` is close enough for extension review.`,
            confidence: Math.max(score, 0.6),
            human_override_required: false,
            guardrail_checks: [],
            recommended_component: {
              name: candidateName
            }
          },
          ambiguous: true
        };
      }

      const detachedComponentSpec = buildComponentSpec(nodeName, context);
      return {
        decision: {
          unresolved_ref: unresolvedToRef(unresolved),
          path: "create-component",
          rationale:
            "Detached frame appears component-like but lacked an exact catalog match; recommend new component spec.",
          confidence: score > 0 ? Math.max(0.58, score) : 0.68,
          human_override_required: false,
          guardrail_checks: [],
          component_spec: detachedComponentSpec
        },
        ambiguous: true
      };
    }

    if (candidateName && score >= FUZZY_THRESHOLD) {
      return {
        decision: {
          unresolved_ref: unresolvedToRef(unresolved),
          path: "extend-existing",
          rationale: `Top candidate \`${candidateName}\` met fuzzy threshold for extension.`,
          confidence: Math.max(score, FUZZY_THRESHOLD),
          human_override_required: false,
          guardrail_checks: [],
          recommended_component: {
            name: candidateName
          }
        },
        ambiguous: score < 0.9
      };
    }

    if (candidateName && score >= 0.45) {
      return {
        decision: {
          unresolved_ref: unresolvedToRef(unresolved),
          path: "extend-existing",
          rationale: `Candidate \`${candidateName}\` exists but needs hybrid validation before extending.`,
          confidence: Math.max(score, 0.62),
          human_override_required: false,
          guardrail_checks: [],
          recommended_component: {
            name: candidateName
          }
        },
        ambiguous: true
      };
    }

    const componentSpec = buildComponentSpec(nodeName, context);
    return {
      decision: {
        unresolved_ref: unresolvedToRef(unresolved),
        path: "create-component",
        rationale:
          "No viable existing component candidate met threshold; recommend a new reusable component spec.",
        confidence: score > 0 ? Math.max(0.58, score) : 0.72,
        human_override_required: false,
        guardrail_checks: [],
        component_spec: componentSpec
      },
      ambiguous: score < 0.8
    };
  }
}

export class HybridDecider {
  constructor(
    private readonly advisor: HybridAdvisor | null,
    private readonly overrideThreshold = 0.75
  ) {}

  async decide(
    unresolved: InspectUnresolvedEntry,
    deterministic: DeterministicDecision,
    context: DeciderContext,
    cacheKey: string
  ): Promise<DecisionRecord> {
    const base = cloneDecision(deterministic.decision);
    const shouldAskAdvisor =
      deterministic.ambiguous || base.confidence < this.overrideThreshold;

    if (!shouldAskAdvisor || !this.advisor) {
      return base;
    }

    const override = await this.advisor.decide({
      unresolved,
      deterministic: base,
      cache_key: cacheKey,
      component_catalog_names: context.componentCatalog.map((entry) => entry.name),
      token_catalog_names: context.tokenCatalog.map((entry) => entry.name)
    });

    if (!override) {
      return base;
    }

    return applyOverride(base, override, unresolved, context);
  }
}

export async function createFixtureAdvisor(path: string): Promise<HybridAdvisor> {
  const raw = await readFile(path, "utf8");
  const parsed = JSON.parse(raw) as {
    overrides?: Record<string, HybridDecisionOverride>;
  };
  const overrides = parsed.overrides ?? {};

  return {
    async decide(input) {
      return overrides[input.cache_key] ?? null;
    }
  };
}

export function applyGuardrails(
  decision: DecisionRecord,
  context: DeciderContext,
  humanOverrideThreshold: number
): DecisionRecord {
  const checks: GuardrailCheck[] = [];

  if (decision.path === "extend-existing") {
    checks.push(validateDocsAlignment(decision, context));
    checks.push({
      name: "token-foundation",
      status: "pass",
      detail: "Extension path keeps component token handling in existing API."
    });
    checks.push({
      name: "lint-gating",
      status: "pass",
      detail: "Extension path requires downstream lint checks in implementation stage."
    });
  } else if (decision.path === "create-component") {
    checks.push(validateCreateComponentAlignment(decision, context));
    checks.push(validateTokenRequirements(decision.component_spec?.token_requirements));
    checks.push({
      name: "lint-gating",
      status: "pass",
      detail: "New component recommendation requires code-lint before adoption."
    });
  } else {
    checks.push({
      name: "docs-alignment",
      status: "warn",
      detail: "One-off output bypasses component API expansion but should be tracked for recurrence."
    });
    checks.push(validateTokenRequirements(decision.one_off_spec?.token_requirements));
    checks.push({
      name: "lint-gating",
      status: decision.one_off_spec?.lint_required === true ? "pass" : "fail",
      detail:
        decision.one_off_spec?.lint_required === true
          ? "One-off output requires lint/accessibility validation."
          : "One-off output must set lint_required=true."
    });
  }

  const hasGuardrailFail = checks.some((check) => check.status === "fail");
  return {
    ...decision,
    guardrail_checks: checks,
    human_override_required:
      decision.confidence < humanOverrideThreshold || hasGuardrailFail
  };
}

export function normalizeComponentCatalog(raw: unknown): ComponentDefinition[] {
  const candidates = extractCollection(raw, ["components", "items"]);
  const normalized: ComponentDefinition[] = [];

  for (const entry of candidates) {
    if (typeof entry !== "object" || entry === null) {
      continue;
    }
    const record = entry as Record<string, unknown>;
    const name = asString(record.name) ?? asString(record.componentName);
    if (!name) {
      continue;
    }
    normalized.push({
      id: asString(record.id) ?? asString(record.componentId),
      name,
      aliases: asStringArray(record.aliases),
      fingerprint: normalizeComponentFingerprint(record.fingerprint)
    });
  }

  return normalized;
}

export function normalizeTokenCatalog(raw: unknown): TokenDefinition[] {
  const candidates = extractCollection(raw, ["tokens", "items"]);
  const normalized: TokenDefinition[] = [];

  for (const entry of candidates) {
    if (typeof entry !== "object" || entry === null) {
      continue;
    }
    const record = entry as Record<string, unknown>;
    const name = asString(record.name) ?? asString(record.token);
    const category = asString(record.category) ?? "unknown";
    const value = asString(record.value);
    if (!name || !value) {
      continue;
    }
    normalized.push({
      name,
      category,
      value,
      aliases: asStringArray(record.aliases)
    });
  }

  return normalized;
}

export function buildNodesById(nodes: InspectManifestNode[]): Map<string, InspectManifestNode> {
  return new Map(nodes.map((node) => [node.id, node]));
}

export function buildCacheKey(unresolved: InspectUnresolvedEntry): string {
  return `${unresolved.kind}:${unresolved.node_id}:${normalizeReason(unresolved.reason)}`;
}

function normalizeReason(value: string): string {
  return value
    .toLowerCase()
    .trim()
    .replace(/[^a-z0-9\s]/g, " ")
    .replace(/\s+/g, " ")
    .trim();
}

function unresolvedToRef(unresolved: InspectUnresolvedEntry): DecisionRecord["unresolved_ref"] {
  return {
    kind: unresolved.kind,
    node_id: unresolved.node_id,
    reason: unresolved.reason
  };
}

function buildComponentSpec(
  nodeName: string,
  context: DeciderContext
): ComponentSpec {
  return {
    name: suggestComponentName(nodeName),
    purpose: `Represent unresolved pattern from \`${nodeName}\` as reusable DS API.`,
    props: ["children"],
    variants: ["default"],
    token_requirements: pickTokenRequirements(context.tokenCatalog, [
      "color",
      "spacing",
      "typography"
    ])
  };
}

function buildOneOffSpec(
  unresolved: InspectUnresolvedEntry,
  nodeName: string,
  tokenCatalog: TokenDefinition[],
  mode: "token" | "layout"
): OneOffSpec {
  const categories = mode === "token" ? ["color", "typography"] : ["spacing", "size"];
  const tokenRequirements = pickTokenRequirements(tokenCatalog, categories);
  const layoutInstructionPrefix =
    mode === "token" ? "Apply tokenized style" : "Compose with layout primitives";

  return {
    layout_instructions: `${layoutInstructionPrefix} for \`${nodeName}\`: ${unresolved.reason}`,
    token_requirements: tokenRequirements,
    lint_required: true
  };
}

function pickTokenRequirements(
  tokenCatalog: TokenDefinition[],
  preferredCategories: string[]
): string[] {
  const picks: string[] = [];
  for (const category of preferredCategories) {
    const match = tokenCatalog.find(
      (token) => normalizeText(token.category) === normalizeText(category)
    );
    if (match) {
      picks.push(match.name);
    }
  }

  if (picks.length === 0) {
    return ["color.text.primary", "space.4", "type.body.md"];
  }

  return Array.from(new Set(picks));
}

function validateDocsAlignment(
  decision: DecisionRecord,
  context: DeciderContext
): GuardrailCheck {
  const recommended = decision.recommended_component?.name;
  if (!recommended) {
    return {
      name: "docs-alignment",
      status: "fail",
      detail: "extend-existing decisions require recommended_component.name"
    };
  }

  if (context.componentCatalog.length === 0) {
    return {
      name: "docs-alignment",
      status: "warn",
      detail: "No component catalog provided; unable to verify recommended component."
    };
  }

  const exists = context.componentCatalog.some((entry) => {
    const names = [entry.name, ...(entry.aliases ?? [])];
    return names.some((name) => normalizeText(name) === normalizeText(recommended));
  });

  return {
    name: "docs-alignment",
    status: exists ? "pass" : "fail",
    detail: exists
      ? `Recommended component \`${recommended}\` is present in component manifest.`
      : `Recommended component \`${recommended}\` not found in component manifest.`
  };
}

function validateCreateComponentAlignment(
  decision: DecisionRecord,
  context: DeciderContext
): GuardrailCheck {
  const specName = decision.component_spec?.name;
  if (!specName) {
    return {
      name: "docs-alignment",
      status: "fail",
      detail: "create-component decisions require component_spec.name"
    };
  }

  if (context.componentCatalog.length === 0) {
    return {
      name: "docs-alignment",
      status: "warn",
      detail: "No component catalog provided; duplicate-name check skipped."
    };
  }

  const clashes = context.componentCatalog.some(
    (entry) => normalizeText(entry.name) === normalizeText(specName)
  );
  return {
    name: "docs-alignment",
    status: clashes ? "fail" : "pass",
    detail: clashes
      ? `Component spec \`${specName}\` conflicts with existing component.`
      : `Component spec \`${specName}\` does not conflict with existing catalog names.`
  };
}

function validateTokenRequirements(
  tokenRequirements: string[] | undefined
): GuardrailCheck {
  if (!tokenRequirements || tokenRequirements.length === 0) {
    return {
      name: "token-foundation",
      status: "fail",
      detail: "Token requirements must include DS token names."
    };
  }

  const hasLiteral = tokenRequirements.some((token) => token.includes("#"));
  return {
    name: "token-foundation",
    status: hasLiteral ? "fail" : "pass",
    detail: hasLiteral
      ? "Token requirements include literal values; use DS token names only."
      : "Token requirements reference DS token names."
  };
}

function suggestComponentName(nodeName: string): string {
  const words = nodeName
    .replace(/[^a-zA-Z0-9\s]/g, " ")
    .split(/\s+/)
    .map((word) => word.trim())
    .filter((word) => word.length > 0)
    .slice(0, 3);

  if (words.length === 0) {
    return "GeneratedComponent";
  }

  return `${words
    .map((word) => `${word.slice(0, 1).toUpperCase()}${word.slice(1)}`)
    .join("")}Component`;
}

function applyOverride(
  base: DecisionRecord,
  override: HybridDecisionOverride,
  unresolved: InspectUnresolvedEntry,
  context: DeciderContext
): DecisionRecord {
  const merged: DecisionRecord = {
    ...base,
    path: override.path,
    confidence: clamp01(override.confidence ?? base.confidence),
    rationale:
      override.rationale ??
      `${base.rationale} Hybrid advisor confirmed this mapping.`,
    guardrail_checks: []
  };

  delete merged.recommended_component;
  delete merged.component_spec;
  delete merged.one_off_spec;

  if (merged.path === "extend-existing") {
    merged.recommended_component =
      override.recommended_component ??
      base.recommended_component ??
      fallbackRecommendedComponent(unresolved);
  } else if (merged.path === "create-component") {
    merged.component_spec =
      override.component_spec ??
      base.component_spec ??
      buildComponentSpec(
        context.nodesById.get(unresolved.node_id)?.name ?? "Unknown node",
        context
      );
  } else {
    merged.one_off_spec =
      override.one_off_spec ??
      base.one_off_spec ??
      buildOneOffSpec(
        unresolved,
        context.nodesById.get(unresolved.node_id)?.name ?? "Unknown node",
        context.tokenCatalog,
        unresolved.kind === "layout" ? "layout" : "token"
      );
  }

  return merged;
}

function fallbackRecommendedComponent(
  unresolved: InspectUnresolvedEntry
): RecommendedComponent {
  return {
    name: unresolved.candidates?.[0] ?? "UnknownComponent"
  };
}

function cloneDecision(decision: DecisionRecord): DecisionRecord {
  return JSON.parse(JSON.stringify(decision)) as DecisionRecord;
}

function extractCollection(raw: unknown, candidateKeys: string[]): unknown[] {
  if (Array.isArray(raw)) {
    return raw;
  }
  if (typeof raw === "object" && raw !== null) {
    const record = raw as Record<string, unknown>;
    for (const key of candidateKeys) {
      if (Array.isArray(record[key])) {
        return record[key] as unknown[];
      }
    }
  }
  return [];
}

function asString(value: unknown): string | undefined {
  return typeof value === "string" && value.length > 0 ? value : undefined;
}

function asStringArray(value: unknown): string[] | undefined {
  if (!Array.isArray(value)) {
    return undefined;
  }
  const values = value.filter((entry): entry is string => typeof entry === "string");
  return values.length > 0 ? values : undefined;
}

function normalizeComponentFingerprint(
  raw: unknown
): ComponentDefinition["fingerprint"] | undefined {
  if (typeof raw !== "object" || raw === null) {
    return undefined;
  }
  const record = raw as Record<string, unknown>;
  const normalized: NonNullable<ComponentDefinition["fingerprint"]> = {};

  const nodeType = asString(record.node_type) ?? asString(record.nodeType);
  if (nodeType) {
    normalized.node_type = nodeType.toUpperCase();
  }
  const layoutMode = asString(record.layout_mode) ?? asString(record.layoutMode);
  if (layoutMode) {
    normalized.layout_mode = layoutMode.toUpperCase();
  }
  const childTypes = asStringArray(record.child_types) ?? asStringArray(record.childTypes);
  if (childTypes && childTypes.length > 0) {
    normalized.child_types = childTypes.map((value) => value.toUpperCase());
  }
  const tokenCategories = asStringArray(record.token_categories) ??
    asStringArray(record.tokenCategories);
  if (tokenCategories && tokenCategories.length > 0) {
    normalized.token_categories = tokenCategories.map((value) => normalizeText(value));
  }
  const textRoles = asStringArray(record.text_roles) ?? asStringArray(record.textRoles);
  if (textRoles && textRoles.length > 0) {
    normalized.text_roles = textRoles.map((value) => normalizeText(value));
  }

  return Object.keys(normalized).length > 0 ? normalized : undefined;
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
