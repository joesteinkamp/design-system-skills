export { type Severity, type SkillWarning } from "../../../shared/lib/types.js";
import type { SkillWarning } from "../../../shared/lib/types.js";

export interface OutputEnvelope {
  status: "success" | "failure";
  skill: "design-sync";
  warnings: SkillWarning[];
  artifacts: string[];
}

export type SyncTarget = "pen" | "figma" | "auto";

export type SyncCommand = "push" | "pull" | "report";

export interface CoverageGap {
  token_name: string;
  present_in_code: boolean;
  present_in_design: boolean;
  detail: string;
}

export interface ColorConversionCheck {
  token_name: string;
  code_value: string;
  design_value: string;
  match: boolean;
  delta?: number;
}

export interface SyncReport {
  schema_version: "design-sync.report.v1";
  source: {
    project_root: string;
    command: SyncCommand;
    target: SyncTarget;
    synced_at: string;
  };
  coverage_gaps: CoverageGap[];
  color_checks: ColorConversionCheck[];
  summary: {
    total_tokens: number;
    code_only: number;
    design_only: number;
    synced: number;
    color_mismatches: number;
  };
}
