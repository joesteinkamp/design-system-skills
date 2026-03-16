# `design-map` CLI Contract

## Command

```bash
design-map map <inspect-manifest-path> \
  --out <dir> \
  --format json|md|both \
  --component-manifest <path> \
  --docs-machine <path> \
  --cache <path> \
  --learn on|off \
  --learn-catalog <path>
```

## Flags

- `--out`: Output directory for artifacts. Defaults to current working directory.
- `--format`: Output type. `json`, `md`, or `both` (default).
- `--component-manifest`: Optional JSON input for component alignment checks.
- `--docs-machine`: Optional JSON input for token alignment checks.
- `--cache`: Optional cache path. Defaults to `<cwd>/.design-map-cache.v1.json`.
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
  "skill": "design-map",
  "warnings": [
    {
      "severity": "error | warning | suggestion",
      "message": "human-readable detail"
    }
  ],
  "artifacts": ["/abs/path/design-map.resolved.v1.json"]
}
```
