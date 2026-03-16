import { mkdir, writeFile } from "node:fs/promises";
import path from "node:path";

export async function writeArtifacts({ outDir, format, report, warnings }) {
  await mkdir(outDir, { recursive: true });

  const artifacts = [];
  const summary = renderSummaryMarkdown(report, warnings);

  if (format === "json" || format === "both") {
    const reportPath = path.resolve(outDir, "code-lint.report.v1.json");
    await writeFile(reportPath, `${JSON.stringify(report, null, 2)}\n`, "utf8");
    artifacts.push(reportPath);
  }

  if (format === "md" || format === "both") {
    const summaryPath = path.resolve(outDir, "code-lint.summary.md");
    await writeFile(summaryPath, `${summary}\n`, "utf8");
    artifacts.push(summaryPath);
  }

  return { artifacts, summary };
}

export function buildEnvelope({ status, warnings = [], artifacts = [] }) {
  return {
    status,
    skill: "code-lint",
    warnings,
    artifacts
  };
}

export function renderSummaryMarkdown(report, warnings) {
  const lines = [];
  lines.push("# code-lint summary");
  lines.push("");
  lines.push(`- Project root: \`${report.source.project_root}\``);
  if (report.source.entry_path) {
    lines.push(`- Entry path: \`${report.source.entry_path}\``);
  }
  lines.push(`- Linted at: \`${report.source.linted_at}\``);
  lines.push("");

  lines.push("## Counts");
  lines.push("");
  lines.push(`- Files scanned: ${report.summary.files_scanned}`);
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
      const loc = v.file ? ` (${v.file}${v.line ? `:${v.line}` : ""})` : "";
      lines.push(`- [${v.severity}] [${v.rule_id}] ${v.message}${loc}`);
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
