import { mkdir, writeFile } from "node:fs/promises";
import path from "node:path";
import type {
  DesignToCodeResult,
  OutputEnvelope,
  SkillWarning
} from "./types.js";

export type OutputFormat = "json" | "md" | "both";

export interface WriteArtifactsOptions {
  outDir: string;
  format: OutputFormat;
  result: DesignToCodeResult;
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
  const summary = renderSummaryMarkdown(options.result, options.warnings);

  if (options.format === "json" || options.format === "both") {
    const resultPath = path.resolve(options.outDir, "design-to-code.result.v1.json");
    await writeFile(resultPath, `${JSON.stringify(options.result, null, 2)}\n`, "utf8");
    artifacts.push(resultPath);
  }

  if (options.format === "md" || options.format === "both") {
    const summaryPath = path.resolve(options.outDir, "design-to-code.summary.md");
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
    skill: "design-to-code",
    warnings: input.warnings ?? [],
    artifacts: input.artifacts ?? []
  };
}

export function renderSummaryMarkdown(
  result: DesignToCodeResult,
  warnings: SkillWarning[]
): string {
  const lines: string[] = [];
  lines.push("# design-to-code summary");
  lines.push("");
  lines.push(`- Screen: \`${result.generation.screen_name}\``);
  lines.push(`- Target: \`${result.source.target}\``);
  lines.push(`- Project root: \`${result.source.project_root}\``);
  lines.push(`- Entry path: \`${result.source.entry_path}\``);
  lines.push(`- Generated at: \`${result.source.generated_at}\``);
  lines.push("");

  lines.push("## Counts");
  lines.push("");
  lines.push(`- Nodes: ${result.generation.nodes_total}`);
  lines.push(`- Decisions: ${result.generation.decisions_total}`);
  lines.push(`- Mapping events: ${result.mapping_events.length}`);
  lines.push(`- Fallback events: ${result.fallback_events.length}`);
  lines.push("");

  lines.push("## Lint");
  lines.push("");
  lines.push(
    `- Code lint: configured=${result.lint.code.configured}, attempted=${result.lint.code.attempted}, passed=${result.lint.code.passed}, auto_fix_attempted=${result.lint.code.auto_fix_attempted}`
  );
  lines.push(
    `- Design lint: configured=${result.lint.design.configured}, attempted=${result.lint.design.attempted}, passed=${result.lint.design.passed}, auto_fix_attempted=${result.lint.design.auto_fix_attempted}`
  );
  lines.push("");

  if (result.fallback_events.length > 0) {
    lines.push("## Fallback Events");
    lines.push("");
    for (const event of result.fallback_events) {
      lines.push(`- [${event.kind}] node \`${event.node_id}\`: ${event.detail}`);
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
