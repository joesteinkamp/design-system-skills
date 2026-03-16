# `design-sync` CLI Contract

## Command

```bash
design-sync report|push|pull \
  --project-root <path> \
  --target auto|pen|figma \
  --token-source <path> \
  --variables-path <path> \
  --out <dir> \
  --format json|md|both
```

## Required Flags

- `--project-root`: Root directory of the project containing code tokens.

## Optional Flags

- `--target`: `auto` (default), `pen`, `figma`.
- `--token-source`: Path to the directory containing code token JSON files. Defaults to `<project-root>/tokens/`.
- `--variables-path`: Path to the design tool variables JSON file.
- `--out`: Artifact output directory. Defaults to current working directory.
- `--format`: `json`, `md`, or `both` (default).

## Subcommands

- `report`: Read code tokens and design variables, compute coverage gaps and color checks, write report artifacts.
- `push`: Produce a report, then attempt to push code tokens to the design tool. Returns guarded not-implemented failure in v1.
- `pull`: Produce a report, then attempt to pull design variables into code tokens. Returns guarded not-implemented failure in v1.

## Exit Behavior

- `0`: Report generated successfully.
- `1`: Input validation failed, unsupported operation, or push/pull attempted in v1.

## Structured Envelope

Every run writes a JSON envelope to stdout:

```json
{
  "status": "success | failure",
  "skill": "design-sync",
  "warnings": [
    {
      "severity": "error | warning | suggestion",
      "message": "human-readable detail"
    }
  ],
  "artifacts": ["/abs/path/design-sync.report.v1.json"]
}
```
