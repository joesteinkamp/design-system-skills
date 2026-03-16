# Matching And Confidence Rules

## Component Matching

1. Exact-first:
   - Match by canonical component ID.
   - Match by normalized exact name/alias.
   - Detached `FRAME` names are exact/alias-only and never auto-accepted by fuzzy.
2. Fingerprint scoring (name-agnostic):
   - Build node fingerprints from structure, child composition, token categories, and text role.
   - Compare against component catalog fingerprints using weighted score:
     - structure `0.45`
     - tokens `0.30`
     - composition `0.20`
     - text-role `0.05`
   - Accept as component match only when weighted score `>= 0.78`.
3. Name fuzzy fallback:
   - Used only for non-detached candidates when no stronger fingerprint match is available.
   - Accept only `score >= 0.82`.
3. Unresolved:
   - Any fingerprint candidate below `0.78` is unresolved with `reason_code: "component_fingerprint_low_confidence"` and `evidence`.
   - Any name candidate below `0.82`.
   - Missing component references.
   - Detached component-like frames (`name` contains `/`) with no exact catalog match use `reason_code: "detached_name_no_match"` and include fuzzy diagnostics only.

## Token Matching

1. Exact-first:
   - Match by token name.
   - Match by exact token value.
2. Fuzzy fallback:
   - Apply normalized string similarity to value/name aliases.
   - Accept only `score >= 0.82`.
3. Unresolved:
   - No accepted match.

## Confidence Encoding

- `method: "exact"` with `score: 1`.
- `method: "fuzzy"` with actual score.
- `method: "unresolved"` with best attempted score or `0`.

All accepted and unresolved mappings must be reflected in:
- `manifest.components[]` / `manifest.tokens[]` (accepted)
- `manifest.unresolved[]` (unresolved)
- `manifest.confidence.mappings[]` (accepted + unresolved)
