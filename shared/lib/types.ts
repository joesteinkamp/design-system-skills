export type Severity = "error" | "warning" | "suggestion";

export interface SkillWarning {
  severity: Severity;
  message: string;
  file?: string;
  line?: number;
}

export interface BaseOutputEnvelope {
  status: "success" | "failure";
  skill: string;
  warnings: SkillWarning[];
  artifacts: string[];
}

export type OutputFormat = "json" | "md" | "both";
