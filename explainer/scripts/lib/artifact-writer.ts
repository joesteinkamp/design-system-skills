import { mkdir, writeFile } from "node:fs/promises";
import path from "node:path";
import type {
  ExplainerManifest,
  OutputEnvelope,
  SkillWarning
} from "./types.js";

export { type OutputFormat } from "../../../shared/lib/types.js";
import type { OutputFormat } from "../../../shared/lib/types.js";

export interface WriteArtifactsOptions {
  outDir: string;
  format: OutputFormat;
  result: ExplainerManifest;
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
    const resultPath = path.resolve(options.outDir, "explainer.result.v1.json");
    await writeFile(resultPath, `${JSON.stringify(options.result, null, 2)}\n`, "utf8");
    artifacts.push(resultPath);
  }

  if (options.format === "md" || options.format === "both") {
    const summaryPath = path.resolve(options.outDir, "explainer.summary.md");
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
    skill: "explainer",
    warnings: input.warnings ?? [],
    artifacts: input.artifacts ?? []
  };
}

export function renderSummaryMarkdown(
  manifest: ExplainerManifest,
  warnings: SkillWarning[]
): string {
  const lines: string[] = [];
  lines.push("# explainer summary");
  lines.push("");
  lines.push(`- Query kind: \`${manifest.query.kind}\``);
  lines.push(`- Subject: \`${manifest.query.subject}\``);
  lines.push(`- Found: ${manifest.result.found}`);
  lines.push(`- Explained at: \`${manifest.source.explained_at}\``);
  lines.push("");

  lines.push("## Explanation");
  lines.push("");
  lines.push(manifest.result.explanation);
  lines.push("");

  if (manifest.result.related_components && manifest.result.related_components.length > 0) {
    lines.push("## Related Components");
    lines.push("");
    for (const component of manifest.result.related_components) {
      lines.push(`- ${component}`);
    }
    lines.push("");
  }

  if (manifest.result.conventions && manifest.result.conventions.length > 0) {
    lines.push("## Conventions");
    lines.push("");
    for (const convention of manifest.result.conventions) {
      lines.push(`- ${convention}`);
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
