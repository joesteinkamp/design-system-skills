export { type Severity, type SkillWarning } from "../../../shared/lib/types.js";
import type { SkillWarning } from "../../../shared/lib/types.js";

export interface OutputEnvelope {
  status: "success" | "failure";
  skill: "explainer";
  warnings: SkillWarning[];
  artifacts: string[];
}

export interface ExplainQuery {
  kind: "component" | "convention" | "token" | "general";
  subject: string;
}

export interface PropSummary {
  name: string;
  type: string;
  required: boolean;
  description?: string;
}

export interface VariantSummary {
  name: string;
  values: string[];
}

export interface ComponentInfo {
  name: string;
  props: PropSummary[];
  variants: VariantSummary[];
  status?: string;
  description?: string;
}

export interface ExplanationResult {
  query: ExplainQuery;
  found: boolean;
  explanation: string;
  related_components?: string[];
  conventions?: string[];
}

export interface ExplainerManifest {
  schema_version: "explainer.result.v1";
  source: {
    docs_machine_path?: string;
    component_manifest_path?: string;
    explained_at: string;
  };
  query: ExplainQuery;
  result: ExplanationResult;
}
