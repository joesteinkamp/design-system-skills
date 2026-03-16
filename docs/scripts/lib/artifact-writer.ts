import { mkdir, writeFile } from "node:fs/promises";
import path from "node:path";
import type {
  DocsManifest,
  DocsTarget,
  MachineSpec,
  OutputEnvelope,
  SkillWarning
} from "./types.js";

export { type OutputFormat } from "../../../shared/lib/types.js";
import type { OutputFormat } from "../../../shared/lib/types.js";

export interface WriteArtifactsOptions {
  outDir: string;
  format: OutputFormat;
  target: DocsTarget;
  manifest: DocsManifest;
  machineSpec: MachineSpec;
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

  if (options.target === "machine" || options.target === "both") {
    const machineSpecPath = path.resolve(options.outDir, "docs.machine-spec.v1.json");
    await writeFile(machineSpecPath, `${JSON.stringify(options.machineSpec, null, 2)}\n`, "utf8");
    artifacts.push(machineSpecPath);
  }

  if (options.target === "human" || options.target === "both") {
    const manifestPath = path.resolve(options.outDir, "docs.manifest.v1.json");
    await writeFile(manifestPath, `${JSON.stringify(options.manifest, null, 2)}\n`, "utf8");
    artifacts.push(manifestPath);

    const summaryPath = path.resolve(options.outDir, "docs.summary.md");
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
    skill: "docs",
    warnings: input.warnings ?? [],
    artifacts: input.artifacts ?? []
  };
}

export function renderSummaryMarkdown(
  manifest: DocsManifest,
  warnings: SkillWarning[]
): string {
  const lines: string[] = [];
  lines.push("# docs summary");
  lines.push("");
  lines.push(`- Project root: \`${manifest.source.project_root}\``);
  lines.push(`- Generated at: \`${manifest.source.generated_at}\``);
  lines.push(`- Target: \`${manifest.target}\``);
  lines.push(`- Components found: ${manifest.components.length}`);
  lines.push("");

  if (manifest.components.length > 0) {
    lines.push("## Components");
    lines.push("");
    for (const component of manifest.components) {
      lines.push(`### ${component.name}`);
      lines.push("");
      lines.push(`- File: \`${component.file_path}\``);
      if (component.description) {
        lines.push(`- Description: ${component.description}`);
      }
      if (component.status) {
        lines.push(`- Status: ${component.status}`);
      }
      lines.push(`- Props: ${component.props.length}`);
      lines.push(`- Variants: ${component.variants.length}`);
      lines.push("");

      if (component.props.length > 0) {
        lines.push("| Prop | Type | Required | Default |");
        lines.push("|------|------|----------|---------|");
        for (const prop of component.props) {
          const required = prop.required ? "Yes" : "No";
          const defaultVal = prop.default_value ?? "-";
          lines.push(`| ${prop.name} | \`${prop.type}\` | ${required} | ${defaultVal} |`);
        }
        lines.push("");
      }

      if (component.variants.length > 0) {
        for (const variant of component.variants) {
          lines.push(`- Variant \`${variant.name}\`: ${variant.values.join(", ")}`);
        }
        lines.push("");
      }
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
