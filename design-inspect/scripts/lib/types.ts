export type Severity = "error" | "warning" | "suggestion";

export interface SkillWarning {
  severity: Severity;
  message: string;
  file?: string;
  line?: number;
}

export interface OutputEnvelope {
  status: "success" | "failure";
  skill: "design-inspect";
  warnings: SkillWarning[];
  artifacts: string[];
}

export interface MappingConfidence {
  method: "exact" | "fuzzy" | "unresolved";
  score: number;
}

export interface ManifestNode {
  id: string;
  name: string;
  type: string;
  parent_id?: string;
  children: string[];
  layout?: {
    mode?: string;
    gap?: number;
    alignment?: string;
  };
  fingerprint?: NodeFingerprint;
}

export interface ComponentMatch {
  node_id: string;
  name: string;
  source_component_id?: string;
  variant?: string;
  props?: Record<string, unknown>;
  confidence: MappingConfidence;
}

export interface TokenMatch {
  node_id: string;
  token: string;
  value: string;
  category: string;
  confidence: MappingConfidence;
}

export interface LayoutSummary {
  relationships: Array<{
    parent_id: string;
    child_id: string;
  }>;
  spacing: Array<{
    node_id: string;
    gap: number;
  }>;
  alignment: Array<{
    node_id: string;
    value: string;
  }>;
}

export interface UnresolvedEntry {
  kind: "component" | "token" | "layout";
  node_id: string;
  reason: string;
  reason_code?: string;
  evidence?: ComponentMatchEvidence;
  score?: number;
  candidates?: string[];
}

export interface ConfidenceMapping {
  kind: "component" | "token";
  node_id: string;
  method: "exact" | "fuzzy" | "unresolved";
  score: number;
  candidate?: string;
}

export interface ConfidenceSummary {
  overall: number;
  mappings: ConfidenceMapping[];
}

export interface DesignInspectManifest {
  schema_version: "design-inspect.manifest.v1";
  source: {
    target: "figma";
    input: string;
    file_key: string;
    node_id: string;
    inspected_at: string;
  };
  nodes: ManifestNode[];
  components: ComponentMatch[];
  tokens: TokenMatch[];
  layout: LayoutSummary;
  unresolved: UnresolvedEntry[];
  confidence: ConfidenceSummary;
}

export interface CanonicalTokenHint {
  category: string;
  value: string;
  variableName?: string;
}

export interface NodeFingerprint {
  structure_signature: string;
  node_type: string;
  layout_mode?: string;
  child_types: string[];
  child_count: number;
  depth: number;
  repetition_count: number;
  token_categories: string[];
  text_role: "label" | "heading" | "action" | "body" | "unknown";
}

export interface ComponentMatchEvidence {
  method: "fingerprint-weighted";
  structure_score: number;
  token_score: number;
  composition_score: number;
  text_role_score: number;
  weighted_score: number;
  threshold: number;
}

export interface CanonicalNode {
  id: string;
  name: string;
  type: string;
  parentId?: string;
  children: string[];
  layout?: {
    mode?: string;
    gap?: number;
    alignment?: string;
  };
  componentHint?: {
    id?: string;
    name?: string;
    detached?: boolean;
    overridden?: boolean;
  };
  tokenHints?: CanonicalTokenHint[];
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
