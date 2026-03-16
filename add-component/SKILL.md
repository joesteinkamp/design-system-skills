---
name: add-component
description: Scaffold a new design-system component with TSX, test, stories, Figma binding, tokens, and registry updates.
---

Run the `add-component` CLI to scaffold a complete design-system component.

## Workflow

1. Validate the component name is PascalCase.
2. Generate component files from embedded templates:
   - `{Name}.tsx`: CVA-based component with variants, Radix-compatible.
   - `{Name}.test.tsx`: Basic render test.
   - `{Name}.stories.tsx`: Storybook story with variant controls.
   - `{Name}.figma.tsx`: Figma code-connect binding.
   - `tokens/{Name}.tokens.json`: Component tokens in Style Dictionary format.
3. Update component registry manifest if it exists at `--project-root`.
4. Validate output against manifest schema.
5. Emit:
   - `add-component.manifest.v1.json`
   - `add-component.summary.md`
   - stdout envelope with status, warnings, and artifacts

## Command

```bash
npm run scaffold -- scaffold \
  --name <PascalCaseName> \
  --category primitive|composite|layout|feedback|navigation \
  --variants '<json-array>' \
  --project-root <path> \
  --out <dir> \
  --format json|md|both
```

## Notes

- Component names must be PascalCase (e.g. `AlertDialog`, `Button`).
- Variants are passed as a JSON array of `{ name, values }` objects.
- Generated tokens follow Style Dictionary format for downstream consumption.
