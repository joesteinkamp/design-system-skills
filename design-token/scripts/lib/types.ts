export { type Severity, type SkillWarning } from "../../../shared/lib/types.js";
import type { SkillWarning } from "../../../shared/lib/types.js";

export interface OutputEnvelope {
  status: "success" | "failure";
  skill: "design-token";
  warnings: SkillWarning[];
  artifacts: string[];
}

export type TokenTier = "primitive" | "semantic" | "component";

export type TokenCategory =
  | "color"
  | "spacing"
  | "typography"
  | "elevation"
  | "border"
  | "motion";

export interface OklchColor {
  l: number;
  c: number;
  h: number;
  alpha?: number;
}

export interface TokenValue {
  raw: string;
  oklch?: OklchColor;
}

export interface TokenEntry {
  name: string;
  tier: TokenTier;
  category: TokenCategory;
  value: TokenValue;
  description?: string;
  references?: string;
}

export interface ContrastCheck {
  token_a: string;
  token_b: string;
  ratio: number;
  passes_aa: boolean;
  passes_aaa: boolean;
}

export interface TokenManifest {
  schema_version: "design-token.manifest.v1";
  source: {
    project_root: string;
    command: string;
    created_at: string;
  };
  tokens: TokenEntry[];
  contrast_checks: ContrastCheck[];
}
