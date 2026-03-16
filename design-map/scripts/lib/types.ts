export type Severity = "error" | "warning" | "suggestion";

export interface SkillWarning {
  severity: Severity;
  message: string;
  file?: string;
  line?: number;
}

export interface OutputEnvelope {
  status: "success" | "failure";
  skill: "design-map";
  warnings: SkillWarning[];
  artifacts: string[];
}

export type DecisionPath = "extend-existing" | "create-component" | "one-off";

export type GuardrailStatus = "pass" | "warn" | "fail";

export interface GuardrailCheck {
  name: "docs-alignment" | "token-foundation" | "lint-gating";
  status: GuardrailStatus;
  detail: string;
}

export interface RecommendedComponent {
  name: string;
  variant?: string;
  props?: Record<string, unknown>;
}

export interface ComponentSpec {
  name: string;
  purpose: string;
  props: string[];
  variants: string[];
  token_requirements: string[];
}

export interface OneOffSpec {
  layout_instructions: string;
  token_requirements: string[];
  lint_required: true;
}

export interface UnresolvedRef {
  kind: "component" | "token" | "layout";
  node_id: string;
  reason: string;
}

export interface DecisionRecord {
  unresolved_ref: UnresolvedRef;
  path: DecisionPath;
  rationale: string;
  confidence: number;
  human_override_required: boolean;
  guardrail_checks: GuardrailCheck[];
  recommended_component?: RecommendedComponent;
  component_spec?: ComponentSpec;
  one_off_spec?: OneOffSpec;
}

export interface DesignMapCacheEntry {
  path: DecisionPath;
  rationale: string;
  confidence: number;
  human_override_required: boolean;
  guardrail_checks: GuardrailCheck[];
  recommended_component?: RecommendedComponent;
  component_spec?: ComponentSpec;
  one_off_spec?: OneOffSpec;
  last_used: string;
}

export interface DesignMapCacheFile {
  schema_version: "design-map.cache.v1";
  entries: Record<string, DesignMapCacheEntry>;
}

export interface CacheSummary {
  path: string;
  enabled: boolean;
  hits: number;
  writes: number;
  errors: string[];
}

export interface PathCounts {
  "extend-existing": number;
  "create-component": number;
  "one-off": number;
}

export interface DecisionSummary {
  total_unresolved: number;
  resolved_count: number;
  remaining_count: number;
  human_override_count: number;
  path_counts: PathCounts;
}

export interface DesignMapManifest {
  schema_version: "design-map.resolved.v1";
  source: {
    inspect_manifest_path: string;
    inspect_schema_version: string;
    input_target?: string;
    input_file_key?: string;
    input_node_id?: string;
    resolved_at: string;
  };
  policy: {
    mode: "hybrid";
    deterministic_version: "v1";
    human_override_threshold: number;
  };
  cache: CacheSummary;
  decisions: DecisionRecord[];
  unresolved_remaining: UnresolvedRef[];
  summary: DecisionSummary;
}

export interface MappingConfidence {
  method: "exact" | "fuzzy" | "unresolved";
  score: number;
}

export interface InspectManifestNode {
  id: string;
  name: string;
  type: string;
  fingerprint?: {
    structure_signature: string;
    node_type: string;
    layout_mode?: string;
    child_types: string[];
    child_count: number;
    depth: number;
    repetition_count: number;
    token_categories: string[];
    text_role: "label" | "heading" | "action" | "body" | "unknown";
  };
}

export interface InspectUnresolvedEntry {
  kind: "component" | "token" | "layout";
  node_id: string;
  reason: string;
  reason_code?: string;
  evidence?: {
    method: "fingerprint-weighted";
    structure_score: number;
    token_score: number;
    composition_score: number;
    text_role_score: number;
    weighted_score: number;
    threshold: number;
  };
  score?: number;
  candidates?: string[];
}

export interface DesignInspectManifest {
  schema_version: "design-inspect.manifest.v1";
  source?: {
    target?: string;
    file_key?: string;
    node_id?: string;
  };
  nodes: InspectManifestNode[];
  unresolved: InspectUnresolvedEntry[];
}

export interface ComponentDefinition {
  id?: string;
  name: string;
  aliases?: string[];
  fingerprint?: {
    node_type?: string;
    layout_mode?: string;
    child_types?: string[];
    token_categories?: string[];
    text_roles?: string[];
  };
}

export interface TokenDefinition {
  name: string;
  category: string;
  value: string;
  aliases?: string[];
}

export interface DeciderContext {
  nodesById: Map<string, InspectManifestNode>;
  componentCatalog: ComponentDefinition[];
  tokenCatalog: TokenDefinition[];
}

export interface DeterministicDecision {
  decision: DecisionRecord;
  ambiguous: boolean;
}

export interface HybridAdvisorInput {
  unresolved: InspectUnresolvedEntry;
  deterministic: DecisionRecord;
  cache_key: string;
  component_catalog_names: string[];
  token_catalog_names: string[];
}

export interface HybridDecisionOverride {
  path: DecisionPath;
  rationale?: string;
  confidence?: number;
  recommended_component?: RecommendedComponent;
  component_spec?: ComponentSpec;
  one_off_spec?: OneOffSpec;
}

export interface HybridAdvisor {
  decide(input: HybridAdvisorInput): Promise<HybridDecisionOverride | null>;
}
