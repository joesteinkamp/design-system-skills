# `add-component` CLI Contract

## Command

```bash
add-component scaffold \
  --name <PascalCaseName> \
  --category primitive|composite|layout|feedback|navigation \
  --variants '<json-array>' \
  --project-root <path> \
  --out <dir> \
  --format json|md|both
```

## Required Flags

- `--name`: PascalCase component name.
- `--project-root`: Target DS project root.

## Optional Flags

- `--category`: Component category (default: "primitive").
- `--variants`: JSON array of `{ name, values }` variant definitions.
- `--out`: Artifact output directory. Defaults to current working directory.
- `--format`: `json`, `md`, or `both` (default).

## Exit Behavior

- `0`: Success.
- `1`: Failure.

## Structured Envelope

Every run writes a JSON envelope to stdout:

```json
{
  "status": "success | failure",
  "skill": "add-component",
  "warnings": [
    {
      "severity": "error | warning | suggestion",
      "message": "human-readable detail"
    }
  ],
  "artifacts": ["/abs/path/add-component.manifest.v1.json"]
}
```
