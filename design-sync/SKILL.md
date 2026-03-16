---
name: design-sync
description: Report coverage gaps between code tokens and design tool variables, validate color space conversions, and sync tokens to Pencil or Figma.
---

Run the `design-sync` CLI to compare code tokens against design tool variables and produce a coverage report.

## Workflow

1. Read code tokens from the project `tokens/` directory.
2. Read design tool variables from a variables JSON file (auto-detected or specified).
3. Compute coverage gaps: tokens present in code but missing from design, and vice versa.
4. Validate color space conversions between code and design values.
5. Build a sync report with gap and color-check details.
6. Validate the report against the bundled JSON schema.
7. Emit:
   - `design-sync.report.v1.json`
   - `design-sync.summary.md`
   - stdout envelope with status, warnings, and artifacts
8. For `push` and `pull` commands, produce the report but return a guarded not-implemented failure for actual sync in v1.

## Command

```bash
npm run sync -- report|push|pull \
  --project-root <path> \
  --target auto|pen|figma \
  --token-source <path> \
  --variables-path <path> \
  --out <dir> \
  --format json|md|both
```

## Notes

- v1 supports `report` fully; `push` and `pull` return guarded not-implemented failures.
- Auto-detection checks for `.figmarc` or `.pencilrc` config files in the project root.
- Color conversion validation compares hex values with a configurable delta tolerance.
