export type Severity = "error" | "warning" | "suggestion";

export interface SkillWarning {
  severity: Severity;
  message: string;
  file?: string;
  line?: number;
}

export interface OutputEnvelope {
  status: "success" | "failure";
  skill: "design-to-code";
  warnings: SkillWarning[];
  artifacts: string[];
}

export type DecisionPath = "extend-existing" | "create-component" | "one-off";

export interface DesignInspectManifest {
  schema_version: "design-inspect.manifest.v1";
  source: {
    target: "figma";
    input: string;
    file_key: string;
    node_id: string;
    inspected_at: string;
  };
  nodes: InspectNode[];
  components: ComponentMatch[];
  tokens: TokenMatch[];
  layout: {
    relationships: Array<{ parent_id: string; child_id: string }>;
    spacing: Array<{ node_id: string; gap: number }>;
    alignment: Array<{ node_id: string; value: string }>;
  };
  unresolved: UnresolvedEntry[];
  confidence: {
    overall: number;
    mappings: Array<{
      kind: "component" | "token";
      node_id: string;
      method: "exact" | "fuzzy" | "unresolved";
      score: number;
      candidate?: string;
    }>;
  };
}

export interface InspectNode {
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
}

export interface ComponentMatch {
  node_id: string;
  name: string;
  source_component_id?: string;
  variant?: string;
  props?: Record<string, unknown>;
  confidence: {
    method: "exact" | "fuzzy" | "unresolved";
    score: number;
  };
}

export interface TokenMatch {
  node_id: string;
  token: string;
  value: string;
  category: string;
  confidence: {
    method: "exact" | "fuzzy" | "unresolved";
    score: number;
  };
}

export interface UnresolvedEntry {
  kind: "component" | "token" | "layout";
  node_id: string;
  reason: string;
  reason_code?: string;
  score?: number;
  candidates?: string[];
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
  cache: {
    path: string;
    enabled: boolean;
    hits: number;
    writes: number;
    errors: string[];
  };
  decisions: DecisionRecord[];
  unresolved_remaining: Array<{
    kind: "component" | "token" | "layout";
    node_id: string;
    reason: string;
  }>;
  summary: {
    total_unresolved: number;
    resolved_count: number;
    remaining_count: number;
    human_override_count: number;
    path_counts: {
      "extend-existing": number;
      "create-component": number;
      "one-off": number;
    };
  };
}

export interface DecisionRecord {
  unresolved_ref: {
    kind: "component" | "token" | "layout";
    node_id: string;
    reason: string;
  };
  path: DecisionPath;
  rationale: string;
  confidence: number;
  human_override_required: boolean;
  guardrail_checks: Array<{
    name: "docs-alignment" | "token-foundation" | "lint-gating";
    status: "pass" | "warn" | "fail";
    detail: string;
  }>;
  recommended_component?: {
    name: string;
    variant?: string;
    props?: Record<string, unknown>;
  };
}

export interface ComponentDefinition {
  id?: string;
  name: string;
  aliases?: string[];
}

export interface TokenDefinition {
  name: string;
  category: string;
  value: string;
  aliases?: string[];
}

export type ComponentSource = "design-system" | "mui" | "one-off";

export interface NodeRenderPlan {
  nodeId: string;
  componentName: string;
  source: ComponentSource;
  path: DecisionPath | "implicit";
  detail: string;
  variant?: string;
}

export interface MappingEvent {
  node_id: string;
  path: DecisionPath | "implicit";
  component_source: ComponentSource;
  detail: string;
}

export interface FallbackEvent {
  kind:
    | "component-fallback"
    | "token-fallback"
    | "unresolved-one-off"
    | "create-component-one-off"
    | "human-override-one-off";
  node_id: string;
  detail: string;
}

export interface LintResult {
  configured: boolean;
  attempted: boolean;
  passed: boolean;
  auto_fix_attempted: boolean;
  command?: string;
  exit_code?: number;
  output?: string;
}

export interface DesignToCodeResult {
  schema_version: "design-to-code.result.v1";
  source: {
    inspect_manifest_path: string;
    resolved_manifest_path: string;
    generated_at: string;
    target: "figma";
    project_root: string;
    entry_path: string;
  };
  generation: {
    screen_name: string;
    framework: "react-tsx";
    design_system: string;
    design_system_package: string;
    fallback_library: "@mui/material";
    nodes_total: number;
    decisions_total: number;
  };
  touched_files: Array<{
    path: string;
    kind: "screen" | "helper";
  }>;
  mapping_events: MappingEvent[];
  fallback_events: FallbackEvent[];
  lint: {
    code: LintResult;
    design: LintResult;
  };
}

export interface RenderOutput {
  code: string;
  mappingEvents: MappingEvent[];
  fallbackEvents: FallbackEvent[];
}
