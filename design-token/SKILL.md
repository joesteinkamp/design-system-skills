---
name: design-token
description: Create, modify, and list design tokens across the three-tier architecture (primitive, semantic, component) with OKLCH color validation and Style Dictionary output.
---

Run the `design-token` CLI to manage design tokens in a three-tier architecture.

## Workflow

1. Accept a subcommand: `create`, `modify`, or `list`.
2. For `create`: validate token name, tier, category, and value. Parse OKLCH if color category. Optionally check contrast against another token. Write to Style Dictionary JSON under `tokens/` in the project root.
3. For `modify`: read existing Style Dictionary JSON, update the specified token value, re-validate, write back.
4. For `list`: scan all token files under `tokens/` in the project root, build a manifest listing every token found.
5. Validate the manifest against the bundled schema.
6. Emit:
   - `design-token.manifest.v1.json`
   - `design-token.summary.md`
   - stdout envelope with status, warnings, and artifacts

## Command

```bash
npm run token -- <create|modify|list> \
  --project-root <path> \
  --tier primitive|semantic|component \
  --token-name <name> \
  --value <value> \
  --category color|spacing|typography|elevation|border|motion \
  --description <text> \
  --references <token-name> \
  --contrast-against <token-name> \
  --out <dir> \
  --format json|md|both
```

## Notes

- Token names use dot-separated paths (e.g. `color.primary.500`).
- OKLCH values are validated for bounds: L in [0,1], C in [0,0.4], H in [0,360].
- Contrast checks use an approximate luminance derived from the OKLCH L channel.
- Semantic and component tokens may reference primitives via `--references`.
