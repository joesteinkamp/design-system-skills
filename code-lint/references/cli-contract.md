# `code-lint` CLI Contract

## Command

```bash
code-lint lint \
  --project-root <path> \
  [--entry-path <relative-path>] \
  [--out <dir>] \
  [--format json|md|both] \
  [--component-manifest <path>] \
  [--docs-machine <path>] \
  [--size-limit-config <path>] \
  [--max-warnings <number>]
```

## Required Flags

- `--project-root`: root directory to scan.

## Optional Flags

- `--entry-path`: limits lint scope to one component entry file while still checking sibling test/story files.
- `--out`: artifact output directory. Defaults to current working directory.
- `--format`: `json`, `md`, or `both` (default).
- `--component-manifest`: optional component catalog file used to improve naming diagnostics.
- `--docs-machine`: optional token catalog file used to improve token diagnostics.
- `--size-limit-config`: explicit size-limit config path. If omitted, CLI searches common defaults.
- `--max-warnings`: fail when warning count exceeds this number. Default is unlimited.

## Exit Behavior

- `0`: Successful lint run and failure thresholds not exceeded.
- `1`: Parsing/IO failure, schema failure, or lint thresholds exceeded.

## Structured Envelope

Every run writes a JSON envelope to stdout:

```json
{
  "status": "success | failure",
  "skill": "code-lint",
  "warnings": [
    {
      "severity": "error | warning | suggestion",
      "message": "human-readable detail",
      "file": "optional-path",
      "line": 42
    }
  ],
  "artifacts": ["/abs/path/code-lint.report.v1.json"]
}
```
