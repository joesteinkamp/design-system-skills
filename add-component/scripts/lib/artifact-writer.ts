import { mkdir, writeFile } from "node:fs/promises";
import path from "node:path";
import type {
  ScaffoldManifest,
  OutputEnvelope,
  SkillWarning
} from "./types.js";

export { type OutputFormat } from "../../../shared/lib/types.js";
import type { OutputFormat } from "../../../shared/lib/types.js";

export interface WriteArtifactsOptions {
  outDir: string;
  format: OutputFormat;
  manifest: ScaffoldManifest;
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
    const resultPath = path.resolve(options.outDir, "add-component.manifest.v1.json");
    await writeFile(resultPath, `${JSON.stringify(options.manifest, null, 2)}\n`, "utf8");
    artifacts.push(resultPath);
  }

  if (options.format === "md" || options.format === "both") {
    const summaryPath = path.resolve(options.outDir, "add-component.summary.md");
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
    skill: "add-component",
    warnings: input.warnings ?? [],
    artifacts: input.artifacts ?? []
  };
}

export function renderSummaryMarkdown(
  manifest: ScaffoldManifest,
  warnings: SkillWarning[]
): string {
  const lines: string[] = [];
  lines.push("# add-component summary");
  lines.push("");
  lines.push(`- Component: \`${manifest.component.name}\``);
  lines.push(`- Category: \`${manifest.component.category}\``);
  lines.push(`- Variants: ${manifest.component.variants.length}`);
  lines.push(`- Project root: \`${manifest.source.project_root}\``);
  lines.push(`- Created at: \`${manifest.source.created_at}\``);
  lines.push("");

  lines.push("## Generated Files");
  lines.push("");
  for (const file of manifest.generated_files) {
    lines.push(`- [${file.kind}] \`${file.path}\``);
  }
  lines.push("");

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
