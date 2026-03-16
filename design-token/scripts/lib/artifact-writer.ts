import { mkdir, writeFile } from "node:fs/promises";
import path from "node:path";
import type {
  TokenManifest,
  OutputEnvelope,
  SkillWarning
} from "./types.js";

export { type OutputFormat } from "../../../shared/lib/types.js";
import type { OutputFormat } from "../../../shared/lib/types.js";

export interface WriteArtifactsOptions {
  outDir: string;
  format: OutputFormat;
  manifest: TokenManifest;
  warnings: SkillWarning[];
}

export interface ArtifactWriteResult {
  artifacts: string[];
  summary: string;
}

export async function writeArtifacts(
  options: WriteArtifactsOptions
): Promise<ArtifactWriteResult> {
  await mkdir(options.outDir, { recursive: true });

  const artifacts: string[] = [];
  const summary = renderSummaryMarkdown(options.manifest, options.warnings);

  if (options.format === "json" || options.format === "both") {
    const resultPath = path.resolve(options.outDir, "design-token.manifest.v1.json");
    await writeFile(resultPath, `${JSON.stringify(options.manifest, null, 2)}\n`, "utf8");
    artifacts.push(resultPath);
  }

  if (options.format === "md" || options.format === "both") {
    const summaryPath = path.resolve(options.outDir, "design-token.summary.md");
    await writeFile(summaryPath, `${summary}\n`, "utf8");
    artifacts.push(summaryPath);
  }

  return { artifacts, summary };
}

export function buildEnvelope(input: {
  status: "success" | "failure";
  warnings?: SkillWarning[];
  artifacts?: string[];
}): OutputEnvelope {
  return {
    status: input.status,
    skill: "design-token",
    warnings: input.warnings ?? [],
    artifacts: input.artifacts ?? []
  };
}

export function renderSummaryMarkdown(
  manifest: TokenManifest,
  warnings: SkillWarning[]
): string {
  const lines: string[] = [];
  lines.push("# design-token summary");
  lines.push("");
  lines.push(`- Command: \`${manifest.source.command}\``);
  lines.push(`- Project root: \`${manifest.source.project_root}\``);
  lines.push(`- Created at: \`${manifest.source.created_at}\``);
  lines.push("");

  lines.push("## Tokens");
  lines.push("");
  lines.push(`- Total: ${manifest.tokens.length}`);

  const tiers = new Map<string, number>();
  for (const token of manifest.tokens) {
    tiers.set(token.tier, (tiers.get(token.tier) ?? 0) + 1);
  }
  for (const [tier, count] of tiers) {
    lines.push(`- ${tier}: ${count}`);
  }
  lines.push("");

  if (manifest.contrast_checks.length > 0) {
    lines.push("## Contrast Checks");
    lines.push("");
    for (const check of manifest.contrast_checks) {
      const aa = check.passes_aa ? "PASS" : "FAIL";
      const aaa = check.passes_aaa ? "PASS" : "FAIL";
      lines.push(
        `- \`${check.token_a}\` vs \`${check.token_b}\`: ratio=${check.ratio.toFixed(2)}, AA=${aa}, AAA=${aaa}`
      );
    }
    lines.push("");
  }

  if (warnings.length > 0) {
    lines.push("## Warnings");
    lines.push("");
    for (const warning of warnings) {
      lines.push(`- [${warning.severity}] ${warning.message}`);
    }
    lines.push("");
  }

  return lines.join("\n");
}
