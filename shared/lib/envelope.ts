import type { SkillWarning, BaseOutputEnvelope } from "./types.js";

export function buildBaseEnvelope(skill: string, input: {
  status: "success" | "failure";
  warnings?: SkillWarning[];
  artifacts?: string[];
}): BaseOutputEnvelope {
  return {
    status: input.status,
    skill,
    warnings: input.warnings ?? [],
    artifacts: input.artifacts ?? []
  };
}
