# `docs` CLI Contract

## Command

```bash
docs generate \
  --project-root <path> \
  --component <name> \
  --target human|machine|both \
  --out <dir> \
  --format json|md|both
```

## Required Flags

- `--project-root`: Root directory of the project containing components.

## Optional Flags

- `--component`: Specific component name to extract. If omitted, all components are extracted.
- `--target`: `human`, `machine`, or `both` (default). Controls which artifacts are written.
- `--out`: Artifact output directory. Defaults to current working directory.
- `--format`: `json`, `md`, or `both` (default).

## Exit Behavior

- `0`: Extraction and validation succeeded.
- `1`: Input validation failed or no components found with errors.

## Structured Envelope

Every run writes a JSON envelope to stdout:

```json
{
  "status": "success | failure",
  "skill": "docs",
  "warnings": [
    {
      "severity": "error | warning | suggestion",
      "message": "human-readable detail"
    }
  ],
  "artifacts": ["/abs/path/docs.manifest.v1.json"]
}
```
