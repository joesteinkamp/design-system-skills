export { type Severity, type SkillWarning } from "../../../shared/lib/types.js";
import type { SkillWarning } from "../../../shared/lib/types.js";

export interface OutputEnvelope {
  status: "success" | "failure";
  skill: "docs";
  warnings: SkillWarning[];
  artifacts: string[];
}

export type DocsTarget = "human" | "machine" | "both";

export interface PropDefinition {
  name: string;
  type: string;
  required: boolean;
  default_value?: string;
  description?: string;
}

export interface VariantInfo {
  name: string;
  values: string[];
}

export interface ComponentSpec {
  name: string;
  file_path: string;
  props: PropDefinition[];
  variants: VariantInfo[];
  description?: string;
  status?: "stable" | "beta" | "deprecated";
}

export interface DocsManifest {
  schema_version: "docs.manifest.v1";
  source: {
    project_root: string;
    generated_at: string;
  };
  target: DocsTarget;
  components: ComponentSpec[];
  file_conventions: {
    mdx_pattern: string;
    css_pattern: string;
  };
}

export interface MachineSpec {
  schema_version: "docs.machine-spec.v1";
  source: {
    project_root: string;
    generated_at: string;
  };
  components: ComponentSpec[];
}
