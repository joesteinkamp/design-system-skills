---
name: explainer
description: Consume docs-machine output and component manifest to explain design system components, variants, props, conventions, and the reasoning behind them.
---

Run the `explainer` CLI to explain design system components and conventions.

## Workflow

1. Parse the query string into kind + subject.
2. Load docs-machine spec and/or component manifest (if provided).
3. Route by query kind:
   - `component`: find the component in the spec, explain its props, variants, and status.
   - `convention`: explain design system conventions (CVA, Radix, token tiers, etc.) from built-in knowledge.
   - `token`: explain token usage and tiers.
   - `general`: list available components or provide a general design system explanation.
4. Validate the result against `explainer.result.v1` schema.
5. Emit:
   - `explainer.result.v1.json`
   - `explainer.summary.md`
   - stdout envelope with status, warnings, and artifacts

## Command

```bash
npm run explain -- explain \
  --query "<kind> <subject>" \
  --docs-machine <path> \
  --component-manifest <path> \
  --out <dir> \
  --format json|md|both
```

## Notes

- The `--query` flag accepts strings like `component Button`, `convention token-tiers`, `token spacing`, or `general list`.
- Both `--docs-machine` and `--component-manifest` are optional; the skill degrades gracefully when either is absent.
- Built-in convention knowledge covers CVA, Radix primitives, token tier naming, and compound component patterns.
