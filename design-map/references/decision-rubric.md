# Design-Map Decision Rubric

## Path Selection

- `extend-existing`: Use when unresolved component candidates have strong confidence or deterministic name fit.
- `create-component`: Use when no viable existing component fit exists and pattern appears reusable.
- `one-off`: Use when unresolved token/layout needs can be implemented with foundation tokens without adding DS surface.

## Human Override Rules

Mark `human_override_required: true` when either condition is met:

- Confidence is below `0.75`.
- Any guardrail check returns `fail`.

## Guardrails

1. `docs-alignment`: Ensure recommended existing component exists in provided component manifest when available.
2. `token-foundation`: Ensure one-off/component specs reference token requirements and avoid literal values.
3. `lint-gating`: Ensure one-off specs explicitly require lint/accessibility validation.
