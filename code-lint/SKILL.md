---
name: code-lint
description: Deterministically lint design-system code for token usage, accessibility, typing/ref conventions, naming rules, and coverage guardrails; emits a versioned lint report plus markdown summary.
---

Run the `code-lint` CLI to validate component code against design-system rules.

## Workflow

1. Discover lintable source files from `--project-root` and optional `--entry-path`.
2. Run deterministic checks for:
- token usage (hardcoded color/spacing)
- accessibility patterns (alt text, click semantics, focus visibility)
- ref/type conventions (`forwardRef`, `*Props` types)
- variant naming (`danger` preferred over `error`)
- test/story coverage
- `size-limit` configuration coverage
3. Emit:
- `code-lint.report.v1.json`
- `code-lint.summary.md`
- stdout envelope with status, warnings, and artifacts

## Command

```bash
node scripts/code-lint.mjs lint \
  --project-root <path> \
  [--entry-path <relative-path>] \
  [--out <dir>] \
  [--format json|md|both] \
  [--component-manifest <path>] \
  [--docs-machine <path>] \
  [--size-limit-config <path>] \
  [--max-warnings <number>]
```

## Notes

- Lint status fails on any `error` severity violation.
- Warnings can be escalated to failure via `--max-warnings`.
- v1 is static-analysis-first and intentionally deterministic.
