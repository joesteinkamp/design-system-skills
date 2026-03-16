---
name: design-map
description: Resolve unresolved entries from design-inspect manifests into explicit implementation paths with deterministic guardrails and hybrid decision support, and write promotion-grade learning signals to a shared learned catalog. Use when a design-inspect run produces unresolved components/tokens/layout and you need a machine-readable mapping plan before design-to-code.
---

Run the `design-map` CLI on a `design-inspect.manifest.v1.json` artifact.

## Workflow

1. Validate the input inspect manifest against `references/inspect-manifest-schema.v1.json`.
2. Resolve each unresolved entry into one of:
- `extend-existing`
- `create-component`
- `one-off`
3. Apply guardrails:
- docs alignment for component mappings
- token requirements on one-off outputs
- lint/accessibility gating for one-off outputs
4. Persist reusable mappings in cache.
5. Persist self-learning observations to the shared learned catalog (`--learn on|off`, `--learn-catalog <path>`).
6. Emit:
- `design-map.resolved.v1.json`
- `design-map.summary.md`
- stdout envelope with status, warnings, and artifacts

## Command

```bash
npm run map -- map <inspect-manifest-path> --out <dir> --format json|md|both --component-manifest <path> --docs-machine <path> --cache <path> --learn on|off --learn-catalog <path>
```

## Notes

- v1 is manifest-first. It does not read design tools directly.
- v1 does not scaffold components. `create-component` is recommendation-only.
- Use `DESIGN_MAP_DECIDER_FIXTURE` to provide deterministic hybrid decision overrides in local tests.
