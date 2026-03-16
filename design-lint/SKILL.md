---
name: design-lint
description: Deterministically lint designs against design-system rules (spacing scale, typography scale, contrast, responsive coverage, and Figma-specific drift), with auto target detection and structured report artifacts.
---

Run the `design-lint` CLI to validate design artifacts against design-system rules.

## Workflow

1. Resolve input source:
- `--inspect-manifest <path>` (preferred deterministic input), or
- a Figma URL/node (auto-inspected through `design-inspect`), or
- future `.pen` source (guarded in v1)
2. Auto-detect target (`figma` or `pen`) unless explicitly overridden.
3. Run shared lint checks:
- spacing scale
- typography scale
- contrast heuristics
- schema validity
- responsive breakpoint coverage
4. Run platform-specific checks:
- Figma unresolved/override/detached diagnostics + node links
- token drift checks against optional docs-machine catalog
5. Emit:
- `design-lint.report.v1.json`
- `design-lint.summary.md`
- stdout envelope with status, warnings, and artifacts

## Command

```bash
node scripts/design-lint.mjs lint [<source>] \
  [--inspect-manifest <path>] \
  [--target auto|figma|pen] \
  [--out <dir>] \
  [--format json|md|both] \
  [--spacing-scale <csv>] \
  [--type-scale <csv>] \
  [--contrast-min <number>] \
  [--max-warnings <number>] \
  [--docs-machine <path>]
```

## Notes

- v1 implements `figma`; `pen` returns a guarded not-implemented failure.
- If `<source>` is a Figma URL, this skill invokes `design-inspect` to produce an inspect manifest first.
