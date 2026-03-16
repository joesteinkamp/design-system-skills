# Design System Skills

Design system automation toolkit -- 10 composable skills for scaffolding, linting, syncing, documenting, and generating design-system code.

## Quick start

```bash
git clone <repo-url> design-system-skills
cd design-system-skills
npm install
npm run dev
```

Then open [http://localhost:3847](http://localhost:3847).

## Architecture overview

Skills are grouped into three tiers based on how they operate.

| Tier | Skill | Description |
|------|-------|-------------|
| **Deterministic** | `add-component` | Scaffold a new component with TSX, test, stories, Figma binding, tokens, and registry. |
| **Deterministic** | `design-token` | Create, modify, and list design tokens across the three-tier architecture. |
| **Deterministic** | `design-sync` | Report coverage gaps between code tokens and design tool variables. |
| **Deterministic** | `design-inspect` | Inspect Figma designs via MCP, extracting components, tokens, and layout. |
| **Deterministic** | `code-lint` | Lint design-system code for token usage, accessibility, and conventions. |
| **Deterministic** | `design-lint` | Lint Figma design files against design system rules. |
| **Hybrid** | `docs` | Extract component props/variants from TypeScript AST and generate documentation. |
| **Hybrid** | `design-map` | Resolve unresolved entries from design-inspect manifests into decisions. |
| **Hybrid** | `design-to-code` | Generate production-ready React TSX from design manifests. |
| **LLM-Assisted** | `explainer` | Explain components, conventions, and the reasoning behind them. |

The `shared` workspace contains utilities, types, and helpers used across all skills. The `webapp` workspace provides the web UI that ties everything together.

## Skills pipeline

Several skills chain together in defined pipelines:

```
design-inspect --> design-map --> design-to-code
docs --> explainer
```

`design-inspect` produces a structured spec from a Figma node. `design-map` takes that spec and resolves it against known components. `design-to-code` then generates source code from the mapped result.

`docs` generates reference documentation for a component, and `explainer` distills it into a plain-language summary.

## Configuration

### ds-config.json

An optional `ds-config.json` file at the project root lets you override defaults. Zero-config defaults work out of the box -- you only need this file to customize behavior such as token output formats, lint rule severity, or component template paths.

### Demo mode

The toolkit ships with a built-in sample project so you can explore every skill without connecting to a real Figma file or codebase. Run `npm run dev` and the webapp loads the sample project automatically.

### Settings

Configure integrations through the webapp UI (Settings page) or with environment variables:

| Setting | Env variable | Description |
|---------|-------------|-------------|
| AI API key | `DS_AI_API_KEY` | API key for the LLM provider used by LLM-assisted skills. |
| AI provider | `DS_AI_PROVIDER` | LLM provider name (e.g., `anthropic`, `openai`). |
| AI model | `DS_AI_MODEL` | Model identifier (e.g., `claude-sonnet-4-20250514`). |
| Figma MCP server | `DS_FIGMA_SERVER_URL` | URL of the Figma MCP server for design-inspect and design-sync. |

The webapp UI exposes the same options under its Settings panel. Values set via env vars take precedence over UI-configured values.
