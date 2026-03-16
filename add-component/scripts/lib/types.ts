export { type Severity, type SkillWarning } from "../../../shared/lib/types.js";
import type { SkillWarning } from "../../../shared/lib/types.js";

export interface OutputEnvelope {
  status: "success" | "failure";
  skill: "add-component";
  warnings: SkillWarning[];
  artifacts: string[];
}

export type ComponentCategory = "primitive" | "composite" | "layout" | "feedback" | "navigation";

export interface VariantDefinition {
  name: string;
  values: string[];
}

export interface ScaffoldedFile {
  path: string;
  kind: "component" | "test" | "story" | "figma-binding" | "tokens" | "registry";
}

export interface ScaffoldManifest {
  schema_version: "add-component.manifest.v1";
  source: {
    project_root: string;
    created_at: string;
  };
  component: {
    name: string;
    category: ComponentCategory;
    variants: VariantDefinition[];
  };
  generated_files: ScaffoldedFile[];
}
