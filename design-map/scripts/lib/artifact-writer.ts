import { mkdir, writeFile } from "node:fs/promises";
import path from "node:path";
import type {
  DesignMapManifest,
  OutputEnvelope,
  SkillWarning
} from "./types.js";

export type OutputFormat = "json" | "md" | "both";

export interface WriteArtifactsOptions {
  outDir: string;
  format: OutputFormat;
  manifest: DesignMapManifest;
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
    const manifestPath = path.resolve(
      options.outDir,
      "design-map.resolved.v1.json"
    );
    await writeFile(
      manifestPath,
      `${JSON.stringify(options.manifest, null, 2)}\n`,
      "utf8"
    );
    artifacts.push(manifestPath);
  }

  if (options.format === "md" || options.format === "both") {
    const summaryPath = path.resolve(options.outDir, "design-map.summary.md");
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
    skill: "design-map",
    warnings: input.warnings ?? [],
    artifacts: input.artifacts ?? []
  };
}

export function renderSummaryMarkdown(
  manifest: DesignMapManifest,
  warnings: SkillWarning[]
): string {
  const lines: string[] = [];
  lines.push("# design-map summary");
  lines.push("");
  lines.push(`- Inspect manifest: \`${manifest.source.inspect_manifest_path}\``);
  lines.push(`- Resolved at: \`${manifest.source.resolved_at}\``);
  lines.push(`- Mode: \`${manifest.policy.mode}\``);
  lines.push(`- Human override threshold: ${manifest.policy.human_override_threshold}`);
  lines.push("");

  lines.push("## Counts");
  lines.push("");
  lines.push(`- Total unresolved: ${manifest.summary.total_unresolved}`);
  lines.push(`- Resolved decisions: ${manifest.summary.resolved_count}`);
  lines.push(`- Remaining unresolved: ${manifest.summary.remaining_count}`);
  lines.push(`- Human override required: ${manifest.summary.human_override_count}`);
  lines.push(`- extend-existing: ${manifest.summary.path_counts["extend-existing"]}`);
  lines.push(`- create-component: ${manifest.summary.path_counts["create-component"]}`);
  lines.push(`- one-off: ${manifest.summary.path_counts["one-off"]}`);
  lines.push("");

  if (manifest.decisions.length > 0) {
    lines.push("## Decisions");
    lines.push("");
    for (const decision of manifest.decisions) {
      lines.push(
        `- [${decision.path}] [${decision.unresolved_ref.kind}] node \`${decision.unresolved_ref.node_id}\`: ${decision.rationale}`
      );
    }
    lines.push("");
  }

  if (manifest.unresolved_remaining.length > 0) {
    lines.push("## Remaining Unresolved");
    lines.push("");
    for (const item of manifest.unresolved_remaining) {
      lines.push(
        `- [${item.kind}] node \`${item.node_id}\`: ${item.reason}`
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
