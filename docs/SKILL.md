---
name: docs
description: Extract component prop types and variants from TypeScript AST and generate human-readable MDX docs or machine-readable JSON specs for LLM consumption.
---

Run the `docs` CLI on a project containing React TypeScript components.

## Workflow

1. Scan `src/components/` (or `components/`) for `.tsx` files.
2. Extract component interfaces, prop definitions, and CVA variant declarations using regex-based parsing.
3. Build a `DocsManifest` with extracted component specs.
4. Validate output against the manifest or machine-spec schema.
5. Emit artifacts based on `--target`:
   - `human`: `docs.manifest.v1.json` + `docs.summary.md`
   - `machine`: `docs.machine-spec.v1.json`
   - `both`: all three
6. Write stdout envelope with status, warnings, and artifact paths.

## Command

```bash
npm run docs -- generate \
  --project-root <path> \
  --component <name> \
  --target human|machine|both \
  --out <dir> \
  --format json|md|both
```

## Notes

- v1 uses regex-based extraction without requiring the TypeScript compiler API.
- CVA variant extraction supports the `class-variance-authority` pattern.
- The `machine` target output (`docs.machine-spec.v1.json`) is consumed by the explainer skill.
