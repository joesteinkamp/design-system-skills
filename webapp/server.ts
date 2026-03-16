import express from "express";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { mkdtemp, readFile, readdir, stat } from "node:fs/promises";
import os from "node:os";
import {
  loadSettings,
  saveSettings,
  sanitizeSettingsForClient,
  testAiConnection,
  createFigmaMcpInvoker,
  type AppSettings,
  type AiModelSettings
} from "./settings.js";
import { loadDsConfig } from "../shared/lib/ds-config.js";


// Import skill run functions
import { runScaffold } from "../add-component/scripts/add-component.js";
import { runToken } from "../design-token/scripts/design-token.js";
import { runSync } from "../design-sync/scripts/design-sync.js";
import { runDocs } from "../docs/scripts/docs.js";
import { runExplain } from "../explainer/scripts/explainer.js";

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);

const app = express();
app.use(express.json());
app.use(express.static(path.resolve(__dirname, "public")));

// Skill registry with metadata for the UI
const SKILLS = [
  {
    id: "add-component",
    name: "Add Component",
    description: "Scaffold a new design-system component with TSX, test, stories, Figma binding, tokens, and registry updates.",
    type: "deterministic",
    command: "scaffold",
    fields: [
      { name: "name", label: "Component Name", type: "text", required: true, placeholder: "e.g. AlertBanner", help: "PascalCase component name" },
      { name: "category", label: "Category", type: "select", required: false, options: ["primitive", "composite", "layout", "feedback", "navigation"], default: "primitive" },
      { name: "variants", label: "Variants (JSON)", type: "textarea", required: false, placeholder: '[{"name":"size","values":["sm","md","lg"]}]', help: "JSON array of {name, values[]} objects" },
      { name: "dry-run", label: "Dry Run", type: "checkbox", required: false }
    ],
    example: { name: "AlertBanner", category: "feedback", variants: '[{"name":"severity","values":["info","warning","error"]}]', "dry-run": "true" }
  },
  {
    id: "design-token",
    name: "Design Token",
    description: "Create, modify, and list design tokens across the three-tier architecture with OKLCH color validation and Style Dictionary output.",
    type: "deterministic",
    command: "create",
    subcommands: ["create", "modify", "list"],
    fields: [
      { name: "subcommand", label: "Command", type: "select", required: true, options: ["create", "modify", "list"], default: "create" },
      { name: "token-name", label: "Token Name", type: "text", required: false, placeholder: "e.g. blue-500", help: "Required for create/modify" },
      { name: "value", label: "Value", type: "text", required: false, placeholder: "e.g. #3B82F6 or oklch(0.62 0.21 264)", help: "Required for create/modify" },
      { name: "tier", label: "Tier", type: "select", required: false, options: ["primitive", "semantic", "component"], default: "primitive" },
      { name: "category", label: "Category", type: "select", required: false, options: ["color", "spacing", "typography", "elevation", "border", "motion"], default: "color" },
      { name: "description", label: "Description", type: "text", required: false, placeholder: "Token description" },
      { name: "contrast-against", label: "Contrast Against", type: "text", required: false, placeholder: "Token name to check contrast", help: "For color tokens: check WCAG contrast ratio" },
      { name: "dry-run", label: "Dry Run", type: "checkbox", required: false }
    ],
    example: { subcommand: "create", "token-name": "blue-500", value: "oklch(0.62 0.21 264)", tier: "primitive", category: "color" }
  },
  {
    id: "design-sync",
    name: "Design Sync",
    description: "Report coverage gaps between code tokens and design tool variables, validate color space conversions.",
    type: "deterministic",
    command: "report",
    subcommands: ["report", "push", "pull"],
    fields: [
      { name: "subcommand", label: "Command", type: "select", required: true, options: ["report", "push", "pull"], default: "report" },
      { name: "target", label: "Target", type: "select", required: false, options: ["auto", "pen", "figma"], default: "auto" },
      { name: "variables-path", label: "Design Variables Path", type: "text", required: false, placeholder: "Path to design variables JSON" }
    ],
    example: { subcommand: "report", target: "auto" }
  },
  {
    id: "docs",
    name: "Docs",
    description: "Extract component prop types and variants from TypeScript AST and generate human-readable or machine-readable documentation.",
    type: "hybrid",
    command: "generate",
    fields: [
      { name: "component", label: "Component", type: "text", required: false, placeholder: "e.g. Button (optional, all if omitted)" },
      { name: "target", label: "Target", type: "select", required: false, options: ["human", "machine", "both"], default: "both" }
    ],
    example: { target: "both" }
  },
  {
    id: "explainer",
    name: "Explainer",
    description: "Explain design system components, variants, props, conventions, and the reasoning behind them.",
    type: "non-deterministic",
    command: "explain",
    fields: [
      { name: "query", label: "Query", type: "text", required: true, placeholder: 'e.g. "component Button" or "convention token-tiers"', help: "Format: <kind> <subject> where kind is component, convention, token, or general" },
      { name: "docs-machine", label: "Machine Spec Path", type: "text", required: false, placeholder: "Path to docs.machine-spec.v1.json" },
      { name: "component-manifest", label: "Component Manifest Path", type: "text", required: false, placeholder: "Path to component manifest JSON" }
    ],
    example: { query: "convention token-tiers" }
  },
  {
    id: "design-inspect",
    name: "Design Inspect",
    description: "Deterministically inspect Figma designs using Figma MCP, extracting components, tokens, and layout relationships.",
    type: "deterministic",
    command: "inspect",
    fields: [
      { name: "source", label: "Figma URL or File Key", type: "text", required: true, placeholder: "Figma URL or file key" },
      { name: "target", label: "Target", type: "select", required: false, options: ["auto", "figma", "pen"], default: "auto" },
      { name: "component-manifest", label: "Component Manifest", type: "text", required: false },
      { name: "docs-machine", label: "Docs Machine Path", type: "text", required: false },
      { name: "learn", label: "Learn", type: "select", required: false, options: ["on", "off"], default: "on" }
    ],
    requiresExternal: true,
    externalNote: "Requires Figma MCP connection",
    example: { source: "https://www.figma.com/design/abc123/Sample", target: "auto", learn: "on" }
  },
  {
    id: "design-map",
    name: "Design Map",
    description: "Resolve unresolved entries from design-inspect manifests into actionable decisions.",
    type: "hybrid",
    command: "map",
    fields: [
      { name: "inspect-manifest", label: "Inspect Manifest Path", type: "text", required: true, placeholder: "Path to design-inspect.manifest.v1.json" },
      { name: "component-manifest", label: "Component Manifest", type: "text", required: false },
      { name: "docs-machine", label: "Docs Machine Path", type: "text", required: false }
    ],
    requiresExternal: false,
    example: { "inspect-manifest": "demo:design-inspect.manifest.v1.json" }
  },
  {
    id: "design-to-code",
    name: "Design to Code",
    description: "Generate production-ready React TSX from design-inspect + design-map manifests.",
    type: "hybrid",
    command: "build",
    fields: [
      { name: "resolved-manifest", label: "Resolved Manifest", type: "text", required: true, placeholder: "Path to design-map.resolved.v1.json" },
      { name: "inspect-manifest", label: "Inspect Manifest", type: "text", required: true, placeholder: "Path to design-inspect.manifest.v1.json" },
      { name: "screen-name", label: "Screen Name", type: "text", required: false, placeholder: "e.g. CheckoutPanel" },
      { name: "entry-path", label: "Entry Path", type: "text", required: false, placeholder: "Relative path for generated TSX" },
      { name: "ds-package", label: "DS Package", type: "text", required: false, placeholder: "design-system", help: "Design system package name" }
    ],
    requiresExternal: false,
    example: { "resolved-manifest": "demo:design-map.resolved.v1.json", "inspect-manifest": "demo:design-inspect.manifest.v1.json", "screen-name": "LoginPanel" }
  },
  {
    id: "code-lint",
    name: "Code Lint",
    description: "Deterministically lint design-system code for token usage, accessibility, and conventions.",
    type: "deterministic",
    command: "lint",
    fields: [
      { name: "entry-path", label: "Entry Path", type: "text", required: true, placeholder: "Relative file or directory to lint" }
    ],
    requiresExternal: false,
    example: { "entry-path": "src/components" }
  },
  {
    id: "design-lint",
    name: "Design Lint",
    description: "Lint Figma design files against design system rules and conventions.",
    type: "deterministic",
    command: "lint",
    fields: [
      { name: "inspect-manifest", label: "Inspect Manifest", type: "text", required: true, placeholder: "Path to design-inspect.manifest.v1.json" },
      { name: "target", label: "Target", type: "select", required: false, options: ["auto", "figma", "pen"], default: "auto" }
    ],
    requiresExternal: false,
    example: { "inspect-manifest": "demo:design-inspect.manifest.v1.json", target: "auto" }
  }
];

// API: List all skills
app.get("/api/skills", (_req, res) => {
  res.json(SKILLS);
});

// API: Run a skill
app.post("/api/skills/:skillId/run", async (req, res) => {
  const { skillId } = req.params;
  const { fields, projectRoot: userProjectRoot } = req.body as { fields: Record<string, string>; projectRoot?: string };

  const skill = SKILLS.find((s) => s.id === skillId);
  if (!skill) {
    res.status(404).json({ error: `Unknown skill: ${skillId}` });
    return;
  }

  try {
    // Resolve demo: prefixed paths to actual sample manifest paths
    for (const [key, value] of Object.entries(fields)) {
      if (typeof value === "string" && value.startsWith("demo:")) {
        const manifestName = value.slice(5);
        fields[key] = path.resolve(DEMO_DATA_DIR, "sample-manifests", manifestName);
      }
    }

    // Create temp dirs for project root and output
    const isDemoMode = userProjectRoot === "demo" || !userProjectRoot;
    const projectRoot = isDemoMode
      ? path.resolve(DEMO_DATA_DIR, "sample-project")
      : userProjectRoot || await mkdtemp(path.join(os.tmpdir(), `ds-skill-${skillId}-`));
    const outDir = await mkdtemp(path.join(os.tmpdir(), `ds-skill-${skillId}-out-`));

    // Build argv from fields
    const argv: string[] = [];

    // Add the command/subcommand
    const subcommand = fields.subcommand || skill.command;
    argv.push(subcommand);

    // Add --project-root (required for most skills)
    if (skillId !== "explainer") {
      argv.push("--project-root", projectRoot);
    }

    // Add --out and --format
    argv.push("--out", outDir);
    argv.push("--format", "both");

    // Add skill-specific fields
    for (const [key, value] of Object.entries(fields)) {
      if (key === "subcommand" || !value || value === "") continue;

      if (key === "dry-run") {
        if (value === "true" || value === "on") {
          argv.push("--dry-run");
        }
        continue;
      }

      // For explainer, --query is the query text
      argv.push(`--${key}`, value);
    }

    const deps = { now: () => new Date(), cwd: projectRoot };

    // Route to the right skill
    let result: { envelope: { status: string; skill: string; warnings: unknown[]; artifacts: string[] }; exitCode: number };

    switch (skillId) {
      case "add-component":
        result = await runScaffold(argv, deps);
        break;
      case "design-token":
        result = await runToken(argv, deps);
        break;
      case "design-sync":
        result = await runSync(argv, deps);
        break;
      case "docs":
        result = await runDocs(argv, deps);
        break;
      case "explainer":
        result = await runExplain(argv, deps);
        break;
      case "design-inspect": {
        const settings = await loadSettings();
        if (settings.figma.enabled && settings.figma.serverUrl) {
          const { runInspect } = await import("../design-inspect/scripts/design-inspect.js");
          const invoker = createFigmaMcpInvoker(settings.figma.serverUrl, settings.figma.accessToken);
          result = await runInspect(argv, { ...deps, invoker });
        } else {
          result = {
            envelope: {
              status: "failure",
              skill: "design-inspect",
              warnings: [{ severity: "error", message: "Figma MCP is not configured. Go to Settings to connect to the Figma MCP server." }],
              artifacts: []
            },
            exitCode: 1
          };
        }
        break;
      }
      default:
        // For skills without direct imports (design-map, design-to-code, code-lint, design-lint)
        // fall back to subprocess execution
        result = await runSkillAsSubprocess(skillId, argv, projectRoot);
        break;
    }

    // Read artifact contents for display
    const artifactContents: Array<{ path: string; filename: string; content: string; type: string }> = [];
    for (const artifactPath of result.envelope.artifacts) {
      try {
        const content = await readFile(artifactPath, "utf8");
        const filename = path.basename(artifactPath);
        const type = filename.endsWith(".json") ? "json" : "markdown";
        artifactContents.push({ path: artifactPath, filename, content, type });
      } catch {
        artifactContents.push({ path: artifactPath, filename: path.basename(artifactPath), content: "(could not read)", type: "text" });
      }
    }

    // Also read any generated source files for add-component
    const generatedFiles: Array<{ path: string; filename: string; content: string }> = [];
    if (skillId === "add-component" && result.exitCode === 0) {
      const componentName = fields.name;
      if (componentName) {
        const dsConfig = await loadDsConfig(projectRoot);
        const componentDir = path.resolve(projectRoot, dsConfig.components.directory, componentName);
        try {
          const dirEntries = await readdir(componentDir);
          for (const entry of dirEntries) {
            const filePath = path.resolve(componentDir, entry);
            try {
              const info = await stat(filePath);
              if (info.isFile()) {
                const content = await readFile(filePath, "utf8");
                generatedFiles.push({ path: filePath, filename: entry, content });
              }
            } catch { /* skip */ }
          }
        } catch { /* dir doesn't exist */ }
      }
    }

    // Build nextSteps based on artifacts produced
    const nextSteps = (NEXT_STEPS[skillId] || []).map((step) => {
      const fields: Record<string, string> = {};
      for (const [fieldName, artifactSuffix] of Object.entries(step.fieldMapping)) {
        const matchingArtifact = result.envelope.artifacts.find((a: string) => a.endsWith(artifactSuffix));
        if (matchingArtifact) {
          fields[fieldName] = matchingArtifact;
        }
      }
      return { ...step, fields };
    });

    res.json({
      envelope: result.envelope,
      exitCode: result.exitCode,
      artifacts: artifactContents,
      generatedFiles,
      argv: argv,
      projectRoot,
      outDir,
      nextSteps
    });
  } catch (error) {
    res.status(500).json({
      error: error instanceof Error ? error.message : String(error),
      envelope: {
        status: "failure",
        skill: skillId,
        warnings: [{ severity: "error", message: error instanceof Error ? error.message : String(error) }],
        artifacts: []
      },
      exitCode: 1
    });
  }
});

// Subprocess fallback for skills without direct imports
async function runSkillAsSubprocess(
  skillId: string,
  argv: string[],
  cwd: string
): Promise<{ envelope: { status: string; skill: string; warnings: unknown[]; artifacts: string[] }; exitCode: number }> {
  const { spawn } = await import("node:child_process");
  const skillsRoot = path.resolve(__dirname, "..");

  const scriptMap: Record<string, string> = {
    "design-inspect": "design-inspect/scripts/design-inspect.ts",
    "design-map": "design-map/scripts/design-map.ts",
    "design-to-code": "design-to-code/scripts/design-to-code.ts",
    "code-lint": "code-lint/scripts/code-lint.mjs",
    "design-lint": "design-lint/scripts/design-lint.mjs"
  };

  const scriptPath = path.resolve(skillsRoot, scriptMap[skillId] ?? "");
  const isTs = scriptPath.endsWith(".ts");
  const cmd = "node";
  const args = isTs ? ["--import", "tsx", scriptPath, ...argv] : [scriptPath, ...argv];

  return new Promise((resolve) => {
    const child = spawn(cmd, args, { cwd, stdio: ["ignore", "pipe", "pipe"] });
    let stdout = "";
    let stderr = "";
    child.stdout.on("data", (chunk: Buffer) => { stdout += chunk.toString(); });
    child.stderr.on("data", (chunk: Buffer) => { stderr += chunk.toString(); });
    child.on("close", (code) => {
      try {
        const envelope = JSON.parse(stdout);
        resolve({ envelope, exitCode: code ?? 1 });
      } catch {
        resolve({
          envelope: {
            status: "failure",
            skill: skillId,
            warnings: [{ severity: "error", message: stderr || stdout || "Unknown error" }],
            artifacts: []
          },
          exitCode: code ?? 1
        });
      }
    });
    child.on("error", (err) => {
      resolve({
        envelope: {
          status: "failure",
          skill: skillId,
          warnings: [{ severity: "error", message: err.message }],
          artifacts: []
        },
        exitCode: 1
      });
    });
  });
}

// Read a specific artifact file
app.get("/api/artifacts", async (req, res) => {
  const filePath = req.query.path as string;
  if (!filePath) {
    res.status(400).json({ error: "Missing path query parameter" });
    return;
  }
  // Only allow reading from tmp directories (security)
  if (!filePath.startsWith(os.tmpdir()) && !filePath.startsWith("/tmp/")) {
    res.status(403).json({ error: "Can only read artifacts from temp directories" });
    return;
  }
  try {
    const content = await readFile(filePath, "utf8");
    res.json({ path: filePath, content });
  } catch (error) {
    res.status(404).json({ error: `File not found: ${filePath}` });
  }
});

// ===== Demo Data API =====

const DEMO_DATA_DIR = path.resolve(__dirname, "demo-data");

app.get("/api/demo-data", (_req, res) => {
  res.json({
    sampleProject: path.resolve(DEMO_DATA_DIR, "sample-project"),
    sampleManifests: path.resolve(DEMO_DATA_DIR, "sample-manifests"),
    manifests: {
      "design-inspect.manifest.v1.json": path.resolve(DEMO_DATA_DIR, "sample-manifests", "design-inspect.manifest.v1.json"),
      "design-map.resolved.v1.json": path.resolve(DEMO_DATA_DIR, "sample-manifests", "design-map.resolved.v1.json"),
      "docs.machine-spec.v1.json": path.resolve(DEMO_DATA_DIR, "sample-manifests", "docs.machine-spec.v1.json")
    }
  });
});

// Skill chaining: map artifacts to downstream skills
const NEXT_STEPS: Record<string, Array<{ skillId: string; label: string; fieldMapping: Record<string, string> }>> = {
  "design-inspect": [
    { skillId: "design-map", label: "Map unresolved entries", fieldMapping: { "inspect-manifest": "design-inspect.manifest.v1.json" } },
    { skillId: "design-lint", label: "Lint design", fieldMapping: { "inspect-manifest": "design-inspect.manifest.v1.json" } },
  ],
  "design-map": [
    { skillId: "design-to-code", label: "Generate code", fieldMapping: { "resolved-manifest": "design-map.resolved.v1.json", "inspect-manifest": "design-inspect.manifest.v1.json" } },
  ],
  "docs": [
    { skillId: "explainer", label: "Explain components", fieldMapping: { "docs-machine": "docs.machine-spec.v1.json" } },
  ],
};

// ===== Settings API =====

// GET settings (sanitized - no secrets)
app.get("/api/settings", async (_req, res) => {
  const settings = await loadSettings();
  res.json(sanitizeSettingsForClient(settings));
});

// PUT settings - update all settings
app.put("/api/settings", async (req, res) => {
  const body = req.body as Partial<AppSettings>;
  const current = await loadSettings();

  // Merge: only update fields that are provided
  if (body.figma) {
    const f = body.figma as Partial<AppSettings["figma"]>;
    if (f.serverUrl !== undefined) current.figma.serverUrl = f.serverUrl;
    if (f.accessToken !== undefined) current.figma.accessToken = f.accessToken;
    if (f.enabled !== undefined) current.figma.enabled = f.enabled;
  }
  if (body.ai) {
    if (body.ai.provider !== undefined) current.ai.provider = body.ai.provider;
    if (body.ai.model !== undefined) current.ai.model = body.ai.model;
    if (body.ai.apiKey !== undefined) current.ai.apiKey = body.ai.apiKey;
    if (body.ai.baseUrl !== undefined) current.ai.baseUrl = body.ai.baseUrl;
    if (body.ai.enabled !== undefined) current.ai.enabled = body.ai.enabled;
  }

  await saveSettings(current);
  res.json(sanitizeSettingsForClient(current));
});

// POST test Figma MCP connection
app.post("/api/settings/test-figma", async (_req, res) => {
  const settings = await loadSettings();

  if (!settings.figma.serverUrl) {
    res.json({ ok: false, error: "No Figma server URL configured" });
    return;
  }

  try {
    const invoker = createFigmaMcpInvoker(settings.figma.serverUrl, settings.figma.accessToken);
    // Send initialize to verify the server is reachable
    const testRes = await fetch(settings.figma.serverUrl, {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        "Accept": "application/json, text/event-stream",
        ...(settings.figma.accessToken ? { "Authorization": `Bearer ${settings.figma.accessToken}` } : {})
      },
      body: JSON.stringify({
        jsonrpc: "2.0",
        id: 1,
        method: "initialize",
        params: {
          protocolVersion: "2024-11-05",
          capabilities: {},
          clientInfo: { name: "design-system-skills-webapp", version: "0.1.0" }
        }
      })
    });

    if (testRes.status === 401) {
      res.json({ ok: false, error: "Authentication required — the remote server needs an access token" });
      return;
    }

    if (!testRes.ok) {
      res.json({ ok: false, error: `Server returned HTTP ${testRes.status}` });
      return;
    }

    const text = await testRes.text();
    // Parse SSE or JSON to get server info
    const dataLines = text.split("\n").filter((l: string) => l.startsWith("data: ")).map((l: string) => l.slice(6));
    for (const line of dataLines) {
      try {
        const msg = JSON.parse(line);
        if (msg.result?.serverInfo) {
          res.json({ ok: true, detail: `${msg.result.serverInfo.name} v${msg.result.serverInfo.version}` });
          return;
        }
      } catch { /* skip */ }
    }

    res.json({ ok: true, detail: "Server responded" });
  } catch (error) {
    const msg = error instanceof Error ? error.message : String(error);
    if (msg.includes("ECONNREFUSED")) {
      res.json({ ok: false, error: "Connection refused — is the Figma desktop app running with MCP enabled?" });
    } else {
      res.json({ ok: false, error: msg });
    }
  }
});

// POST test AI connection
app.post("/api/settings/test-ai", async (req, res) => {
  const body = req.body as Partial<AiModelSettings>;
  const settings = await loadSettings();
  const aiSettings: AiModelSettings = {
    provider: body.provider ?? settings.ai.provider,
    model: body.model ?? settings.ai.model,
    apiKey: body.apiKey ?? settings.ai.apiKey,
    baseUrl: body.baseUrl ?? settings.ai.baseUrl,
    enabled: true
  };

  if (!aiSettings.apiKey) {
    res.json({ ok: false, error: "No API key provided" });
    return;
  }

  const result = await testAiConnection(aiSettings);
  res.json(result);
});


const PORT = parseInt(process.env.PORT ?? "3847", 10);
app.listen(PORT, () => {
  console.log(`Design System Skills webapp running at http://localhost:${PORT}`);
});
