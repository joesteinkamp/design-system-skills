import { mkdir, writeFile } from "node:fs/promises";
import path from "node:path";

export async function writeArtifacts({ outDir, format, report, warnings }) {
  await mkdir(outDir, { recursive: true });

  const artifacts = [];
  const summary = renderSummaryMarkdown(report, warnings);

  if (format === "json" || format === "both") {
    const reportPath = path.resolve(outDir, "design-lint.report.v1.json");
    await writeFile(reportPath, `${JSON.stringify(report, null, 2)}\n`, "utf8");
    artifacts.push(reportPath);
  }

  if (format === "md" || format === "both") {
    const summaryPath = path.resolve(outDir, "design-lint.summary.md");
    await writeFile(summaryPath, `${summary}\n`, "utf8");
    artifacts.push(summaryPath);
  }

  return { artifacts, summary };
}

export function buildEnvelope({ status, warnings = [], artifacts = [] }) {
  return {
    status,
    skill: "design-lint",
    warnings,
    artifacts
  };
}

export function renderSummaryMarkdown(report, warnings) {
  const lines = [];
  lines.push("# design-lint summary");
  lines.push("");
  lines.push(`- Target: \`${report.source.target}\``);
  if (report.source.input) {
    lines.push(`- Input: \`${report.source.input}\``);
  }
  if (report.source.inspect_manifest_path) {
    lines.push(`- Inspect manifest: \`${report.source.inspect_manifest_path}\``);
  }
  lines.push(`- Linted at: \`${report.source.linted_at}\``);
  lines.push("");

  lines.push("## Counts");
  lines.push("");
  lines.push(`- Nodes checked: ${report.summary.nodes_checked}`);
  lines.push(`- Checks run: ${report.summary.checks_run}`);
  lines.push(`- Errors: ${report.summary.errors}`);
  lines.push(`- Warnings: ${report.summary.warnings}`);
  lines.push(`- Suggestions: ${report.summary.suggestions}`);
  lines.push(`- Pass: ${report.summary.pass}`);
  lines.push("");

  if (report.violations.length > 0) {
    lines.push("## Violations");
    lines.push("");
    for (const v of report.violations) {
      const node = v.node_id ? ` node=${v.node_id}` : "";
      lines.push(`- [${v.severity}] [${v.rule_id}] ${v.message}${node}`);
      if (v.node_link) {
        lines.push(`  link: ${v.node_link}`);
      }
      if (v.suggestion) {
        lines.push(`  suggestion: ${v.suggestion}`);
      }
    }
    lines.push("");
  }

  if (warnings.length > 0) {
    lines.push("## Envelope Warnings");
    lines.push("");
    for (const w of warnings) {
      lines.push(`- [${w.severity}] ${w.message}`);
    }
    lines.push("");
  }

  return lines.join("\n");
}
