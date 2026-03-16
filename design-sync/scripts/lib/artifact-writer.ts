import { mkdir, writeFile } from "node:fs/promises";
import path from "node:path";
import type {
  SyncReport,
  OutputEnvelope,
  SkillWarning
} from "./types.js";

export { type OutputFormat } from "../../../shared/lib/types.js";
import type { OutputFormat } from "../../../shared/lib/types.js";

export interface WriteArtifactsOptions {
  outDir: string;
  format: OutputFormat;
  report: SyncReport;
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
  const summary = renderSummaryMarkdown(options.report, options.warnings);

  if (options.format === "json" || options.format === "both") {
    const resultPath = path.resolve(options.outDir, "design-sync.report.v1.json");
    await writeFile(resultPath, `${JSON.stringify(options.report, null, 2)}\n`, "utf8");
    artifacts.push(resultPath);
  }

  if (options.format === "md" || options.format === "both") {
    const summaryPath = path.resolve(options.outDir, "design-sync.summary.md");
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
    skill: "design-sync",
    warnings: input.warnings ?? [],
    artifacts: input.artifacts ?? []
  };
}

export function renderSummaryMarkdown(
  report: SyncReport,
  warnings: SkillWarning[]
): string {
  const lines: string[] = [];
  lines.push("# design-sync summary");
  lines.push("");
  lines.push(`- Command: \`${report.source.command}\``);
  lines.push(`- Target: \`${report.source.target}\``);
  lines.push(`- Project root: \`${report.source.project_root}\``);
  lines.push(`- Synced at: \`${report.source.synced_at}\``);
  lines.push("");

  lines.push("## Summary");
  lines.push("");
  lines.push(`- Total tokens: ${report.summary.total_tokens}`);
  lines.push(`- Code only: ${report.summary.code_only}`);
  lines.push(`- Design only: ${report.summary.design_only}`);
  lines.push(`- Synced: ${report.summary.synced}`);
  lines.push(`- Color mismatches: ${report.summary.color_mismatches}`);
  lines.push("");

  if (report.coverage_gaps.length > 0) {
    lines.push("## Coverage Gaps");
    lines.push("");
    for (const gap of report.coverage_gaps) {
      lines.push(`- \`${gap.token_name}\`: ${gap.detail}`);
    }
    lines.push("");
  }

  if (report.color_checks.length > 0) {
    const mismatches = report.color_checks.filter((c) => !c.match);
    if (mismatches.length > 0) {
      lines.push("## Color Mismatches");
      lines.push("");
      for (const check of mismatches) {
        lines.push(
          `- \`${check.token_name}\`: code=\`${check.code_value}\` design=\`${check.design_value}\`${check.delta !== undefined ? ` delta=${check.delta}` : ""}`
        );
      }
      lines.push("");
    }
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
