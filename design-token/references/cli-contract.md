# `design-token` CLI Contract

## Command

```bash
design-token <create|modify|list> \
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

## Subcommands

### `create`

Create a new design token. Requires `--project-root`, `--tier`, `--token-name`, `--value`, and `--category`.

### `modify`

Modify an existing design token value. Requires `--project-root`, `--tier`, `--token-name`, `--value`, and `--category`.

### `list`

List all tokens found under `<project-root>/tokens/`. Requires `--project-root`.

## Required Flags

- `--project-root`: Root directory of the design token project.

## Optional Flags

- `--tier`: `primitive`, `semantic`, or `component`.
- `--token-name`: Dot-separated token name (e.g. `color.primary.500`).
- `--value`: Token value (e.g. `oklch(0.7 0.15 200)`).
- `--category`: `color`, `spacing`, `typography`, `elevation`, `border`, or `motion`.
- `--description`: Human-readable description of the token.
- `--references`: Name of the token this one references (for semantic/component tiers).
- `--contrast-against`: Name of another color token to check contrast ratio against.
- `--out`: Artifact output directory. Defaults to current working directory.
- `--format`: `json`, `md`, or `both` (default).

## Exit Behavior

- `0`: Operation succeeded and manifest validated.
- `1`: Input validation failed, missing flags, or manifest schema validation failed.

## Structured Envelope

Every run writes a JSON envelope to stdout:

```json
{
  "status": "success | failure",
  "skill": "design-token",
  "warnings": [
    {
      "severity": "error | warning | suggestion",
      "message": "human-readable detail"
    }
  ],
  "artifacts": ["/abs/path/design-token.manifest.v1.json"]
}
```
