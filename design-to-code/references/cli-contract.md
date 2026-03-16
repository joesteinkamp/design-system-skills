# `design-to-code` CLI Contract

## Command

```bash
design-to-code build \
  --resolved-manifest <design-map.resolved.v1.json> \
  --inspect-manifest <design-inspect.manifest.v1.json> \
  --project-root <path> \
  --target auto|figma|pen \
  --out <dir> \
  --format json|md|both \
  --component-manifest <path> \
  --docs-machine <path> \
  --screen-name <name> \
  --entry-path <relative-path> \
  --code-lint-cmd <cmd> \
  --design-lint-cmd <cmd>
```

## Required Flags

- `--resolved-manifest`: Path to `design-map.resolved.v1.json`.
- `--inspect-manifest`: Path to `design-inspect.manifest.v1.json`.
- `--project-root`: Root directory where generated code is written.

## Optional Flags

- `--target`: `auto` (default), `figma`, `pen`.
- `--out`: Artifact output directory. Defaults to current working directory.
- `--format`: `json`, `md`, or `both` (default).
- `--component-manifest`: Optional component catalog JSON.
- `--docs-machine`: Optional token catalog JSON.
- `--screen-name`: Exported React component name.
- `--entry-path`: Relative path under `--project-root` for generated TSX.
- `--code-lint-cmd`: Command executed in `--project-root` for code lint validation. If omitted, uses the local `code-lint` skill CLI.
- `--design-lint-cmd`: Command executed in `--project-root` for design lint validation. If omitted, uses the local `design-lint` skill CLI.

## Exit Behavior

- `0`: Generation and configured validations succeeded.
- `1`: Input validation failed, unsupported target, or lint failed after one auto-fix attempt.

## Structured Envelope

Every run writes a JSON envelope to stdout:

```json
{
  "status": "success | failure",
  "skill": "design-to-code",
  "warnings": [
    {
      "severity": "error | warning | suggestion",
      "message": "human-readable detail"
    }
  ],
  "artifacts": ["/abs/path/design-to-code.result.v1.json"]
}
```
