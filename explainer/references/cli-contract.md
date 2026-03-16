# `explainer` CLI Contract

## Command

```bash
explainer explain \
  --query "<kind> <subject>" \
  --docs-machine <docs.machine-spec.v1.json> \
  --component-manifest <path> \
  --out <dir> \
  --format json|md|both
```

## Required Flags

- `--query`: Query string in the form `<kind> <subject>` (e.g. `component Button`, `convention token-tiers`).

## Optional Flags

- `--docs-machine`: Path to `docs.machine-spec.v1.json`.
- `--component-manifest`: Path to component manifest JSON.
- `--out`: Artifact output directory. Defaults to current working directory.
- `--format`: `json`, `md`, or `both` (default).

## Exit Behavior

- `0`: Explanation generated successfully.
- `1`: Input validation failed or schema validation failed.

## Structured Envelope

Every run writes a JSON envelope to stdout:

```json
{
  "status": "success | failure",
  "skill": "explainer",
  "warnings": [
    {
      "severity": "error | warning | suggestion",
      "message": "human-readable detail"
    }
  ],
  "artifacts": ["/abs/path/explainer.result.v1.json"]
}
```
