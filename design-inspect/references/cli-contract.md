# `design-inspect` CLI Contract

## Command

```bash
design-inspect inspect <figma-url-or-id> \
  --target auto|figma|pen \
  --out <dir> \
  --format json|md|both \
  --component-manifest <path> \
  --docs-machine <path> \
  --learn on|off \
  --learn-catalog <path>
```

## Flags

- `--target`: Target platform. `auto` resolves to `figma` for Figma URLs/IDs.
- `--out`: Output directory for artifacts. Defaults to current working directory.
- `--format`: Output type. `json`, `md`, or `both` (default).
- `--component-manifest`: Optional JSON input for deterministic component matching.
- `--docs-machine`: Optional JSON input for token and component catalog enrichment.
- `--learn`: Enable/disable self-learning writes. `on` by default.
- `--learn-catalog`: Learned catalog file path. Defaults to `<cwd>/.design-learned.catalog.v1.json`.

## Exit Behavior

- `0`: Success. Artifacts written according to `--format`.
- `1`: Failure. Emits structured envelope with actionable warnings.

## Structured Envelope

Every run writes a JSON envelope to stdout:

```json
{
  "status": "success | failure",
  "skill": "design-inspect",
  "warnings": [
    {
      "severity": "error | warning | suggestion",
      "message": "human-readable detail"
    }
  ],
  "artifacts": ["/abs/path/design-inspect.manifest.v1.json"]
}
```
