# Figma MCP Flow For `design-inspect`

`design-inspect` v1 is Figma MCP-only. Use this exact order:

1. `get_design_context` on the requested root node.
2. If output indicates truncation/oversize, call `get_metadata`.
3. Derive child node IDs from metadata and call `get_design_context` for targeted children.
4. Call `get_variable_defs` for token/style references.
5. Call `get_screenshot` for deterministic reporting context.

## Deterministic Rules

- No direct Figma REST fallback in v1.
- No design mutation calls.
- Emit failure envelope on MCP auth/connectivity failures.
- Never report partial success when required reads fail.

## Truncation Handling

- Trigger fallback when `get_design_context` reports truncation/oversize.
- Limit targeted child calls to a bounded count (default: 12) to keep runtime stable.
- If targeted calls still fail to resolve enough structure, emit unresolved entries with reasons.

## Failure Handling

- Preflight is required via MCP (`whoami` or equivalent health call).
- Retry at most once for transient read calls.
- On final failure, emit:
  - `status: "failure"`
  - `warnings[]` entries with `severity: "error"`
  - `artifacts: []`
