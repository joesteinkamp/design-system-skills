import { mkdir, writeFile } from "node:fs/promises";
import path from "node:path";
import type {
  DesignInspectManifest,
  OutputEnvelope,
  SkillWarning
} from "./types.js";

export type OutputFormat = "json" | "md" | "both";

export interface WriteArtifactsOptions {
  outDir: string;
  format: OutputFormat;
  manifest: DesignInspectManifest;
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
      "design-inspect.manifest.v1.json"
    );
    await writeFile(
      manifestPath,
      `${JSON.stringify(options.manifest, null, 2)}\n`,
      "utf8"
    );
    artifacts.push(manifestPath);
  }

  if (options.format === "md" || options.format === "both") {
    const summaryPath = path.resolve(options.outDir, "design-inspect.summary.md");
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
    skill: "design-inspect",
    warnings: input.warnings ?? [],
    artifacts: input.artifacts ?? []
  };
}

export function renderSummaryMarkdown(
  manifest: DesignInspectManifest,
  warnings: SkillWarning[]
): string {
  const lines: string[] = [];
  lines.push("# design-inspect summary");
  lines.push("");
  lines.push(`- Source: \`${manifest.source.input}\``);
  lines.push(`- Target: \`${manifest.source.target}\``);
  lines.push(`- File key: \`${manifest.source.file_key}\``);
  lines.push(`- Node ID: \`${manifest.source.node_id}\``);
  lines.push(`- Inspected at: \`${manifest.source.inspected_at}\``);
  lines.push("");
  lines.push("## Counts");
  lines.push("");
  lines.push(`- Nodes: ${manifest.nodes.length}`);
  lines.push(`- Component matches: ${manifest.components.length}`);
  lines.push(`- Token matches: ${manifest.tokens.length}`);
  lines.push(`- Unresolved entries: ${manifest.unresolved.length}`);
  lines.push(`- Overall confidence: ${manifest.confidence.overall.toFixed(3)}`);
  lines.push("");

  if (manifest.unresolved.length > 0) {
    lines.push("## Unresolved");
    lines.push("");
    for (const item of manifest.unresolved) {
      const score = typeof item.score === "number" ? ` (score=${item.score.toFixed(3)})` : "";
      lines.push(
        `- [${item.kind}] node \`${item.node_id}\`: ${item.reason}${score}`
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
