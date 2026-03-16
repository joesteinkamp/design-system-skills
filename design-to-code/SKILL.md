---
name: design-to-code
description: Generate production-ready React TSX from design-inspect + design-map manifests, writing directly into a target repo with deterministic validation, design-system-first mapping, and MUI fallback.
---

Run the `design-to-code` CLI on `design-inspect` and `design-map` artifacts.

## Workflow

1. Validate inspect and resolved manifests against schemas.
2. Build component mappings with precedence:
- User's design-system components first (via `--ds-package`)
- fallback to `@mui/material` where no design-system match exists
- fallback to tokenized one-off rendering for unresolved/human-override cases
3. Generate a screen TSX file directly into `--project-root`.
4. Run configured code/design lint commands.
5. If lint fails and deterministic fixes are possible, auto-fix once and re-run.
6. Emit:
- `design-to-code.result.v1.json`
- `design-to-code.summary.md`
- stdout envelope with status, warnings, and artifacts
7. If `--code-lint-cmd` / `--design-lint-cmd` are omitted, default to local deterministic skills:
- `code-lint/scripts/code-lint.mjs`
- `design-lint/scripts/design-lint.mjs`

## Command

```bash
npm run build -- build \
  --resolved-manifest <path> \
  --inspect-manifest <path> \
  --project-root <path> \
  --target auto|figma|pen \
  --out <dir> \
  --format json|md|both \
  --ds-package <package-name> \
  --component-manifest <path> \
  --docs-machine <path> \
  --screen-name <name> \
  --entry-path <relative-path> \
  --code-lint-cmd <cmd> \
  --design-lint-cmd <cmd>
```

## Notes

- v1 supports `figma`; `pen` returns a guarded not-implemented failure.
- Unresolved and human-override-required decisions are auto-routed to tokenized one-off output.
- `create-component` decisions are rendered as usable one-offs and annotated for later promotion.
