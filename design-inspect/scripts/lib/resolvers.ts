import type {
  CanonicalNode,
  ComponentMatchEvidence,
  ComponentDefinition,
  ComponentMatch,
  ConfidenceMapping,
  DesignInspectManifest,
  LayoutSummary,
  ManifestNode,
  NodeFingerprint,
  TokenDefinition,
  TokenMatch,
  UnresolvedEntry
} from "./types.js";

export interface BuildManifestInput {
  source: {
    input: string;
    file_key: string;
    node_id: string;
    inspected_at: string;
  };
  nodes: CanonicalNode[];
  componentCatalog: ComponentDefinition[];
  tokenCatalog: TokenDefinition[];
  fuzzyThreshold?: number;
}

const DEFAULT_FUZZY_THRESHOLD = 0.82;
const FINGERPRINT_MATCH_THRESHOLD = 0.78;

export function buildManifest(input: BuildManifestInput): DesignInspectManifest {
  const fuzzyThreshold = input.fuzzyThreshold ?? DEFAULT_FUZZY_THRESHOLD;
  const nodeFingerprints = buildNodeFingerprints(input.nodes);
  const manifestNodes = mapManifestNodes(input.nodes, nodeFingerprints);

  const componentResolution = resolveComponents(
    input.nodes,
    input.componentCatalog,
    fuzzyThreshold,
    nodeFingerprints
  );
  const tokenResolution = resolveTokens(input.nodes, input.tokenCatalog, fuzzyThreshold);

  const layout = deriveLayout(input.nodes);
  const unresolved: UnresolvedEntry[] = [
    ...componentResolution.unresolved,
    ...tokenResolution.unresolved
  ];

  const mappings: ConfidenceMapping[] = [
    ...componentResolution.mappings,
    ...tokenResolution.mappings
  ];

  const overall =
    mappings.length === 0
      ? 0
      : clamp01(
          mappings.reduce((total, current) => total + current.score, 0) /
            mappings.length
        );

  return {
    schema_version: "design-inspect.manifest.v1",
    source: {
      target: "figma",
      input: input.source.input,
      file_key: input.source.file_key,
      node_id: input.source.node_id,
      inspected_at: input.source.inspected_at
    },
    nodes: manifestNodes,
    components: componentResolution.matches,
    tokens: tokenResolution.matches,
    layout,
    unresolved,
    confidence: {
      overall,
      mappings
    }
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

function mapManifestNodes(
  nodes: CanonicalNode[],
  nodeFingerprints: Map<string, NodeFingerprint>
): ManifestNode[] {
  return nodes.map((node) => {
    const mapped: ManifestNode = {
      id: node.id,
      name: node.name,
      type: node.type,
      children: [...node.children]
    };
    if (node.parentId) {
      mapped.parent_id = node.parentId;
    }
    if (node.layout) {
      const layout: ManifestNode["layout"] = {};
      if (node.layout.mode !== undefined) {
        layout.mode = node.layout.mode;
      }
      if (node.layout.gap !== undefined) {
        layout.gap = node.layout.gap;
      }
      if (node.layout.alignment !== undefined) {
        layout.alignment = node.layout.alignment;
      }
      mapped.layout = layout;
    }
    const fingerprint = nodeFingerprints.get(node.id);
    if (fingerprint) {
      mapped.fingerprint = fingerprint;
    }
    return mapped;
  });
}

function resolveComponents(
  nodes: CanonicalNode[],
  definitions: ComponentDefinition[],
  fuzzyThreshold: number,
  nodeFingerprints: Map<string, NodeFingerprint>
): {
  matches: ComponentMatch[];
  unresolved: UnresolvedEntry[];
  mappings: ConfidenceMapping[];
} {
  const matches: ComponentMatch[] = [];
  const unresolved: UnresolvedEntry[] = [];
  const mappings: ConfidenceMapping[] = [];
  const hasCatalog = definitions.length > 0;
  const hasFingerprintCatalog = definitions.some((definition) =>
    definitionHasFingerprint(definition)
  );

  for (const node of nodes) {
    const fingerprint = nodeFingerprints.get(node.id);
    const instanceLike = isLikelyComponentNode(node);
    const detached = isDetachedComponentCandidate(node);
    const fingerprintCandidate = isLikelyFingerprintComponentNode(node, fingerprint);
    if (!instanceLike && !detached && !fingerprintCandidate) {
      continue;
    }

    const hintId = node.componentHint?.id;
    const hintName = node.componentHint?.name ?? node.name;
    if (!hasCatalog) {
      if (instanceLike) {
        const exactMatch: ComponentMatch = {
          node_id: node.id,
          name: hintName,
          source_component_id: hintId,
          confidence: { method: "exact", score: 1 }
        };
        if (!hintId) {
          delete exactMatch.source_component_id;
        }
        matches.push(exactMatch);
        mappings.push({
          kind: "component",
          node_id: node.id,
          method: "exact",
          score: 1,
          candidate: hintName
        });
      } else if (detached && isComponentLikeFrameName(hintName.trim())) {
        unresolved.push({
          kind: "component",
          node_id: node.id,
          reason:
            "Detached frame name looked component-like but no component catalog was provided for matching.",
          reason_code: "detached_name_no_match",
          score: 0,
          candidates: []
        });
        mappings.push({
          kind: "component",
          node_id: node.id,
          method: "unresolved",
          score: 0
        });
      }
      continue;
    }

    const byExactId = hintId
      ? definitions.find((definition) => definition.id && definition.id === hintId)
      : undefined;
    if (byExactId) {
      const exactById: ComponentMatch = {
        node_id: node.id,
        name: byExactId.name,
        source_component_id: byExactId.id,
        confidence: { method: "exact", score: 1 }
      };
      if (detached) {
        exactById.props = { detached: true };
      }
      matches.push(exactById);
      mappings.push({
        kind: "component",
        node_id: node.id,
        method: "exact",
        score: 1,
        candidate: byExactId.name
      });
      continue;
    }

    const byExactName = findExactComponentByName(definitions, hintName);
    if (byExactName) {
      const exactByName: ComponentMatch = {
        node_id: node.id,
        name: byExactName.name,
        source_component_id: byExactName.id,
        confidence: { method: "exact", score: 1 }
      };
      if (!byExactName.id) {
        delete exactByName.source_component_id;
      }
      if (detached) {
        exactByName.props = { detached: true };
      }
      matches.push(exactByName);
      mappings.push({
        kind: "component",
        node_id: node.id,
        method: "exact",
        score: 1,
        candidate: byExactName.name
      });
      continue;
    }

    const fingerprintBest =
      fingerprint && hasFingerprintCatalog
        ? findBestFingerprintComponentCandidate(definitions, fingerprint)
        : undefined;
    const allowNameFuzzy = !detached;
    const nameBest = allowNameFuzzy
      ? findBestFuzzyComponentCandidate(definitions, hintName)
      : undefined;
    const best = choosePreferredCandidate(fingerprintBest, nameBest);

    if (best) {
      if (
        best.method === "fingerprint-weighted" &&
        best.score >= FINGERPRINT_MATCH_THRESHOLD
      ) {
        const score = clamp01(best.score);
        const fuzzyByFingerprint: ComponentMatch = {
          node_id: node.id,
          name: best.definition.name,
          source_component_id: best.definition.id,
          confidence: { method: "fuzzy", score }
        };
        if (!best.definition.id) {
          delete fuzzyByFingerprint.source_component_id;
        }
        fuzzyByFingerprint.props = {
          ...(detached ? { detached: true } : {}),
          match_evidence: best.evidence
        };
        matches.push(fuzzyByFingerprint);
        mappings.push({
          kind: "component",
          node_id: node.id,
          method: "fuzzy",
          score,
          candidate: best.definition.name
        });
        continue;
      }

      if (best.method === "name-fuzzy" && best.score >= fuzzyThreshold) {
        const score = clamp01(best.score);
        const fuzzyByName: ComponentMatch = {
          node_id: node.id,
          name: best.definition.name,
          source_component_id: best.definition.id,
          confidence: { method: "fuzzy", score }
        };
        if (!best.definition.id) {
          delete fuzzyByName.source_component_id;
        }
        matches.push(fuzzyByName);
        mappings.push({
          kind: "component",
          node_id: node.id,
          method: "fuzzy",
          score,
          candidate: best.definition.name
        });
        continue;
      }
    }

    const bestScore = clamp01(best?.score ?? 0);
    const isFingerprintPath = best?.method === "fingerprint-weighted";
    const reasonCode =
      detached && isComponentLikeFrameName(hintName.trim()) && !isFingerprintPath
        ? "detached_name_no_match"
        : isFingerprintPath
          ? "component_fingerprint_low_confidence"
          : undefined;
    const reason = detached
      ? "Detached frame did not have a deterministic exact name/alias match and fingerprint confidence was below threshold."
      : isFingerprintPath
        ? "No component match met weighted fingerprint threshold."
        : "No component match met deterministic or fuzzy threshold.";

    const unresolvedEntry: UnresolvedEntry = {
      kind: "component",
      node_id: node.id,
      reason,
      score: bestScore,
      candidates: best ? [best.definition.name] : []
    };
    if (reasonCode) {
      unresolvedEntry.reason_code = reasonCode;
    }
    if (best?.evidence) {
      unresolvedEntry.evidence = best.evidence;
    }
    unresolved.push(unresolvedEntry);

    const unresolvedMapping: ConfidenceMapping = {
      kind: "component",
      node_id: node.id,
      method: "unresolved",
      score: bestScore
    };
    if (best?.definition.name) {
      unresolvedMapping.candidate = best.definition.name;
    }
    mappings.push(unresolvedMapping);
  }

  return { matches, unresolved, mappings };
}

function resolveTokens(
  nodes: CanonicalNode[],
  definitions: TokenDefinition[],
  fuzzyThreshold: number
): {
  matches: TokenMatch[];
  unresolved: UnresolvedEntry[];
  mappings: ConfidenceMapping[];
} {
  const matches: TokenMatch[] = [];
  const unresolved: UnresolvedEntry[] = [];
  const mappings: ConfidenceMapping[] = [];

  for (const node of nodes) {
    for (const tokenHint of node.tokenHints ?? []) {
      const byExactName = definitions.find(
        (definition) =>
          normalizeText(definition.name) === normalizeText(tokenHint.variableName ?? "")
      );
      if (byExactName) {
        matches.push({
          node_id: node.id,
          token: byExactName.name,
          value: tokenHint.value,
          category: tokenHint.category,
          confidence: { method: "exact", score: 1 }
        });
        mappings.push({
          kind: "token",
          node_id: node.id,
          method: "exact",
          score: 1,
          candidate: byExactName.name
        });
        continue;
      }

      const byExactValue = definitions.find(
        (definition) =>
          normalizeText(definition.value) === normalizeText(tokenHint.value) &&
          normalizeText(definition.category) === normalizeText(tokenHint.category)
      );
      if (byExactValue) {
        matches.push({
          node_id: node.id,
          token: byExactValue.name,
          value: tokenHint.value,
          category: tokenHint.category,
          confidence: { method: "exact", score: 1 }
        });
        mappings.push({
          kind: "token",
          node_id: node.id,
          method: "exact",
          score: 1,
          candidate: byExactValue.name
        });
        continue;
      }

      const scored = definitions
        .filter(
          (definition) =>
            normalizeText(definition.category) === normalizeText(tokenHint.category)
        )
        .map((definition) => {
          const byValue = similarityScore(definition.value, tokenHint.value);
          const byName = similarityScore(
            definition.name,
            tokenHint.variableName ?? tokenHint.value
          );
          return { definition, score: Math.max(byValue, byName) };
        });

      const best = scored.sort((a, b) => b.score - a.score)[0];
      if (best && best.score >= fuzzyThreshold) {
        const score = clamp01(best.score);
        matches.push({
          node_id: node.id,
          token: best.definition.name,
          value: tokenHint.value,
          category: tokenHint.category,
          confidence: { method: "fuzzy", score }
        });
        mappings.push({
          kind: "token",
          node_id: node.id,
          method: "fuzzy",
          score,
          candidate: best.definition.name
        });
        continue;
      }

      const bestScore = best?.score ?? 0;
      unresolved.push({
        kind: "token",
        node_id: node.id,
        reason: `No token match met threshold for ${tokenHint.category} value ${tokenHint.value}.`,
        score: clamp01(bestScore),
        candidates: best ? [best.definition.name] : []
      });
      const unresolvedTokenMapping: ConfidenceMapping = {
        kind: "token",
        node_id: node.id,
        method: "unresolved",
        score: clamp01(bestScore)
      };
      if (best?.definition.name) {
        unresolvedTokenMapping.candidate = best.definition.name;
      }
      mappings.push(unresolvedTokenMapping);
    }
  }

  return { matches, unresolved, mappings };
}

function deriveLayout(nodes: CanonicalNode[]): LayoutSummary {
  const relationships: LayoutSummary["relationships"] = [];
  const spacing: LayoutSummary["spacing"] = [];
  const alignment: LayoutSummary["alignment"] = [];

  for (const node of nodes) {
    if (node.parentId) {
      relationships.push({ parent_id: node.parentId, child_id: node.id });
    }
    if (typeof node.layout?.gap === "number") {
      spacing.push({ node_id: node.id, gap: node.layout.gap });
    }
    if (node.layout?.alignment) {
      alignment.push({ node_id: node.id, value: node.layout.alignment });
    }
  }

  return { relationships, spacing, alignment };
}

interface ScoredComponentCandidate {
  definition: ComponentDefinition;
  method: "name-fuzzy" | "fingerprint-weighted";
  score: number;
  evidence?: ComponentMatchEvidence;
}

function buildNodeFingerprints(nodes: CanonicalNode[]): Map<string, NodeFingerprint> {
  const nodesById = new Map(nodes.map((node) => [node.id, node]));
  const fingerprints = new Map<string, NodeFingerprint>();
  const depthCache = new Map<string, number>();

  for (const node of nodes) {
    const childTypes = node.children
      .map((childId) => nodesById.get(childId)?.type?.toUpperCase())
      .filter((value): value is string => typeof value === "string")
      .sort();
    const layoutMode = node.layout?.mode?.toUpperCase();
    const structureSignature = [
      node.type.toUpperCase(),
      layoutMode ?? "NONE",
      childTypes.join(","),
      `c${node.children.length}`
    ].join("|");
    const tokenCategories = Array.from(
      new Set(
        (node.tokenHints ?? [])
          .map((hint) => normalizeText(hint.category))
          .filter((value) => value.length > 0)
      )
    ).sort();

    const nextFingerprint: NodeFingerprint = {
      structure_signature: structureSignature,
      node_type: node.type.toUpperCase(),
      child_types: childTypes,
      child_count: node.children.length,
      depth: computeNodeDepth(node, nodesById, depthCache),
      repetition_count: 0,
      token_categories: tokenCategories,
      text_role: inferTextRole(node)
    };
    if (layoutMode) {
      nextFingerprint.layout_mode = layoutMode;
    }
    fingerprints.set(node.id, nextFingerprint);
  }

  const repetitionBySignature = new Map<string, number>();
  for (const fingerprint of fingerprints.values()) {
    repetitionBySignature.set(
      fingerprint.structure_signature,
      (repetitionBySignature.get(fingerprint.structure_signature) ?? 0) + 1
    );
  }

  for (const fingerprint of fingerprints.values()) {
    fingerprint.repetition_count =
      repetitionBySignature.get(fingerprint.structure_signature) ?? 1;
  }

  return fingerprints;
}

function extractCollection(
  raw: unknown,
  candidateKeys: string[]
): unknown[] {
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

  const childTypesRaw = asStringArray(record.child_types) ?? asStringArray(record.childTypes);
  if (childTypesRaw && childTypesRaw.length > 0) {
    normalized.child_types = childTypesRaw.map((value) => value.toUpperCase());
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

function findExactComponentByName(
  definitions: ComponentDefinition[],
  hintName: string
): ComponentDefinition | undefined {
  return definitions.find((definition) =>
    allNames(definition).some(
      (candidateName) => normalizeText(candidateName) === normalizeText(hintName)
    )
  );
}

function findBestFuzzyComponentCandidate(
  definitions: ComponentDefinition[],
  hintName: string
): ScoredComponentCandidate | undefined {
  const scored = definitions.map((definition) => {
    const bestScore = Math.max(
      ...allNames(definition).map((candidateName) =>
        similarityScore(hintName, candidateName)
      )
    );
    return { definition, score: bestScore, method: "name-fuzzy" as const };
  });
  return scored.sort((a, b) => b.score - a.score)[0];
}

function findBestFingerprintComponentCandidate(
  definitions: ComponentDefinition[],
  fingerprint: NodeFingerprint
): ScoredComponentCandidate | undefined {
  const scored = definitions
    .filter((definition) => definitionHasFingerprint(definition))
    .map((definition) => {
      const evidence = scoreFingerprint(definition, fingerprint);
      return {
        definition,
        score: evidence.weighted_score,
        method: "fingerprint-weighted" as const,
        evidence
      };
    });
  return scored.sort((a, b) => b.score - a.score)[0];
}

function choosePreferredCandidate(
  fingerprintCandidate: ScoredComponentCandidate | undefined,
  nameCandidate: ScoredComponentCandidate | undefined
): ScoredComponentCandidate | undefined {
  if (!fingerprintCandidate) {
    return nameCandidate;
  }
  if (!nameCandidate) {
    return fingerprintCandidate;
  }
  return fingerprintCandidate.score >= nameCandidate.score
    ? fingerprintCandidate
    : nameCandidate;
}

function scoreFingerprint(
  definition: ComponentDefinition,
  fingerprint: NodeFingerprint
): ComponentMatchEvidence {
  const profile = definition.fingerprint;
  const structureParts: number[] = [];
  if (profile?.node_type) {
    structureParts.push(
      normalizeText(profile.node_type) === normalizeText(fingerprint.node_type) ? 1 : 0
    );
  }
  if (profile?.layout_mode) {
    structureParts.push(
      normalizeText(profile.layout_mode) === normalizeText(fingerprint.layout_mode ?? "")
        ? 1
        : 0
    );
  }
  const structureScore =
    structureParts.length > 0
      ? structureParts.reduce((sum, value) => sum + value, 0) / structureParts.length
      : 0;

  const compositionScore = jaccardSimilarity(
    profile?.child_types ?? [],
    fingerprint.child_types
  );
  const tokenScore = jaccardSimilarity(
    profile?.token_categories ?? [],
    fingerprint.token_categories
  );
  const textRoleScore =
    profile?.text_roles && profile.text_roles.length > 0
      ? profile.text_roles.some(
          (role) => normalizeText(role) === normalizeText(fingerprint.text_role)
        )
        ? 1
        : 0
      : 0;

  const weightedScore = clamp01(
    structureScore * 0.45 +
      tokenScore * 0.3 +
      compositionScore * 0.2 +
      textRoleScore * 0.05
  );

  return {
    method: "fingerprint-weighted",
    structure_score: structureScore,
    token_score: tokenScore,
    composition_score: compositionScore,
    text_role_score: textRoleScore,
    weighted_score: weightedScore,
    threshold: FINGERPRINT_MATCH_THRESHOLD
  };
}

function jaccardSimilarity(leftRaw: string[], rightRaw: string[]): number {
  const left = new Set(leftRaw.map((value) => normalizeText(value)).filter(Boolean));
  const right = new Set(rightRaw.map((value) => normalizeText(value)).filter(Boolean));
  if (left.size === 0 || right.size === 0) {
    return 0;
  }

  let intersection = 0;
  for (const value of left) {
    if (right.has(value)) {
      intersection += 1;
    }
  }
  const union = new Set([...left, ...right]).size;
  return union === 0 ? 0 : clamp01(intersection / union);
}

function definitionHasFingerprint(definition: ComponentDefinition): boolean {
  const profile = definition.fingerprint;
  if (!profile) {
    return false;
  }
  return (
    Boolean(profile.node_type) ||
    Boolean(profile.layout_mode) ||
    (profile.child_types?.length ?? 0) > 0 ||
    (profile.token_categories?.length ?? 0) > 0 ||
    (profile.text_roles?.length ?? 0) > 0
  );
}

function allNames(definition: ComponentDefinition): string[] {
  return [definition.name, ...(definition.aliases ?? [])];
}

function isLikelyComponentNode(node: CanonicalNode): boolean {
  if (node.componentHint?.id || node.componentHint?.name) {
    return true;
  }
  return node.type.trim().toUpperCase() === "INSTANCE";
}

function isDetachedComponentCandidate(node: CanonicalNode): boolean {
  return (
    node.type.trim().toUpperCase() === "FRAME" &&
    !node.componentHint?.id &&
    node.name.trim().length > 0
  );
}

function isLikelyFingerprintComponentNode(
  node: CanonicalNode,
  fingerprint: NodeFingerprint | undefined
): boolean {
  if (node.type.trim().toUpperCase() !== "FRAME") {
    return false;
  }
  if (!fingerprint) {
    return false;
  }
  return fingerprint.repetition_count >= 2 || fingerprint.child_count >= 2;
}

function isComponentLikeFrameName(name: string): boolean {
  return name.includes("/");
}

function computeNodeDepth(
  node: CanonicalNode,
  nodesById: Map<string, CanonicalNode>,
  cache: Map<string, number>
): number {
  const cached = cache.get(node.id);
  if (cached !== undefined) {
    return cached;
  }
  const visited = new Set<string>();
  let depth = 0;
  let currentParentId = node.parentId;

  while (currentParentId) {
    if (visited.has(currentParentId)) {
      break;
    }
    visited.add(currentParentId);
    depth += 1;
    const parent = nodesById.get(currentParentId);
    currentParentId = parent?.parentId;
  }

  cache.set(node.id, depth);
  return depth;
}

function inferTextRole(node: CanonicalNode): NodeFingerprint["text_role"] {
  const normalizedName = normalizeText(node.name);
  const wordCount = normalizedName.split(" ").filter(Boolean).length;
  if (/(button|cta|action|submit|link)\b/.test(normalizedName)) {
    return "action";
  }
  if (/(title|heading|header|hero)\b/.test(normalizedName)) {
    return "heading";
  }
  if (node.type.toUpperCase() === "TEXT") {
    if (wordCount <= 4) {
      return "label";
    }
    return "body";
  }
  return "unknown";
}

function normalizeText(value: string): string {
  return value.trim().toLowerCase().replace(/\s+/g, " ");
}

function similarityScore(a: string, b: string): number {
  const left = normalizeText(a);
  const right = normalizeText(b);
  if (left.length === 0 || right.length === 0) {
    return 0;
  }
  if (left === right) {
    return 1;
  }
  const distance = levenshteinDistance(left, right);
  return clamp01(1 - distance / Math.max(left.length, right.length));
}

function levenshteinDistance(left: string, right: string): number {
  const matrix: number[][] = Array.from({ length: left.length + 1 }, () =>
    new Array<number>(right.length + 1).fill(0)
  );

  for (let i = 0; i <= left.length; i += 1) {
    const row = matrix[i];
    if (row) {
      row[0] = i;
    }
  }
  for (let j = 0; j <= right.length; j += 1) {
    const firstRow = matrix[0];
    if (firstRow) {
      firstRow[j] = j;
    }
  }

  for (let i = 1; i <= left.length; i += 1) {
    const row = matrix[i];
    const prevRow = matrix[i - 1];
    if (!row || !prevRow) {
      continue;
    }
    for (let j = 1; j <= right.length; j += 1) {
      const cost = left[i - 1] === right[j - 1] ? 0 : 1;
      const up = prevRow[j] ?? Number.POSITIVE_INFINITY;
      const leftValue = row[j - 1] ?? Number.POSITIVE_INFINITY;
      const diagonal = prevRow[j - 1] ?? Number.POSITIVE_INFINITY;
      row[j] = Math.min(up + 1, leftValue + 1, diagonal + cost);
    }
  }

  return matrix[left.length]?.[right.length] ?? Number.POSITIVE_INFINITY;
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
