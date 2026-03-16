# `design-lint` CLI Contract

## Command

```bash
design-lint lint [<source>] \
  [--inspect-manifest <path>] \
  [--target auto|figma|pen] \
  [--out <dir>] \
  [--format json|md|both] \
  [--spacing-scale <csv>] \
  [--type-scale <csv>] \
  [--contrast-min <number>] \
  [--max-warnings <number>] \
  [--docs-machine <path>]
```

## Input Modes

- `--inspect-manifest`: direct deterministic lint input.
- `<source>` Figma URL/node: inspected via `design-inspect`, then linted.

At least one of `<source>` or `--inspect-manifest` is required.

## Exit Behavior

- `0`: lint completed and thresholds passed.
- `1`: invalid arguments/input schema, unsupported target, or failed lint thresholds.

## Structured Envelope

Every run writes a JSON envelope to stdout:

```json
{
  "status": "success | failure",
  "skill": "design-lint",
  "warnings": [
    {
      "severity": "error | warning | suggestion",
      "message": "human-readable detail",
      "file": "optional-path",
      "line": 42
    }
  ],
  "artifacts": ["/abs/path/design-lint.report.v1.json"]
}
```
