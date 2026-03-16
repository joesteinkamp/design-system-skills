import test from "node:test";
import assert from "node:assert/strict";
import {
  applyGuardrails,
  buildNodesById,
  DeterministicDecider
} from "../scripts/lib/decider.js";
import type { DeciderContext, InspectUnresolvedEntry } from "../scripts/lib/types.js";

const context: DeciderContext = {
  nodesById: buildNodesById([
    { id: "1:1", name: "Hero Card", type: "FRAME" },
    { id: "1:2", name: "Primary CTA", type: "INSTANCE" },
    { id: "1:3", name: "Price Badge", type: "TEXT" }
  ]),
  componentCatalog: [{ name: "Button" }],
  tokenCatalog: [
    { name: "color.text.primary", category: "color", value: "#111111" },
    { name: "space.4", category: "spacing", value: "16px" },
    { name: "type.body.md", category: "typography", value: "16/24" }
  ]
};

test("deterministic decider returns extend-existing for strong component candidate", () => {
  const unresolved: InspectUnresolvedEntry = {
    kind: "component",
    node_id: "1:2",
    reason: "No match",
    score: 0.9,
    candidates: ["Button"]
  };

  const decision = new DeterministicDecider().decide(unresolved, context);
  assert.equal(decision.decision.path, "extend-existing");
  assert.equal(decision.decision.recommended_component?.name, "Button");
});

test("deterministic decider returns create-component when no candidate exists", () => {
  const unresolved: InspectUnresolvedEntry = {
    kind: "component",
    node_id: "1:1",
    reason: "No match",
    score: 0.1
  };

  const decision = new DeterministicDecider().decide(unresolved, context);
  assert.equal(decision.decision.path, "create-component");
  assert.ok(decision.decision.component_spec?.name.endsWith("Component"));
});

test("deterministic decider returns one-off for token unresolved entries", () => {
  const unresolved: InspectUnresolvedEntry = {
    kind: "token",
    node_id: "1:3",
    reason: "No token match",
    score: 0.3
  };

  const decision = new DeterministicDecider().decide(unresolved, context);
  assert.equal(decision.decision.path, "one-off");
  assert.equal(decision.decision.one_off_spec?.lint_required, true);
});

test("guardrails force human override when confidence is below threshold", () => {
  const unresolved: InspectUnresolvedEntry = {
    kind: "component",
    node_id: "1:2",
    reason: "No match",
    score: 0.5,
    candidates: ["Button"]
  };

  const deterministic = new DeterministicDecider().decide(unresolved, context);
  const guarded = applyGuardrails(deterministic.decision, context, 0.75);

  assert.equal(guarded.human_override_required, true);
});

test("detached unresolved component uses extend-existing at 0.60 score boundary", () => {
  const unresolved: InspectUnresolvedEntry = {
    kind: "component",
    node_id: "1:2",
    reason: "Detached frame name looked component-like but did not exactly match catalog names or aliases.",
    reason_code: "detached_name_no_match",
    score: 0.6,
    candidates: ["Button"]
  };

  const decision = new DeterministicDecider().decide(unresolved, context);
  assert.equal(decision.decision.path, "extend-existing");
  assert.equal(decision.ambiguous, true);
  assert.match(decision.decision.rationale, /Detached frame name/i);
});

test("detached unresolved component uses create-component below 0.60 score boundary", () => {
  const unresolved: InspectUnresolvedEntry = {
    kind: "component",
    node_id: "1:2",
    reason: "Detached frame name looked component-like but did not exactly match catalog names or aliases.",
    reason_code: "detached_name_no_match",
    score: 0.59,
    candidates: ["Button"]
  };

  const decision = new DeterministicDecider().decide(unresolved, context);
  assert.equal(decision.decision.path, "create-component");
  assert.equal(decision.ambiguous, true);
  assert.match(decision.decision.rationale, /Detached frame appears component-like/i);
});

test("fingerprint evidence prefers extend-existing at high confidence", () => {
  const unresolved: InspectUnresolvedEntry = {
    kind: "component",
    node_id: "1:2",
    reason: "No component match met weighted fingerprint threshold.",
    reason_code: "component_fingerprint_low_confidence",
    score: 0.82,
    candidates: ["Button"],
    evidence: {
      method: "fingerprint-weighted",
      structure_score: 1,
      token_score: 0.8,
      composition_score: 0.9,
      text_role_score: 0.4,
      weighted_score: 0.82,
      threshold: 0.78
    }
  };

  const decision = new DeterministicDecider().decide(unresolved, context);
  assert.equal(decision.decision.path, "extend-existing");
  assert.match(decision.decision.rationale, /Fingerprint evidence strongly supports/i);
});

test("fingerprint evidence keeps extend-existing but ambiguous in mid band", () => {
  const unresolved: InspectUnresolvedEntry = {
    kind: "component",
    node_id: "1:2",
    reason: "No component match met weighted fingerprint threshold.",
    reason_code: "component_fingerprint_low_confidence",
    score: 0.63,
    candidates: ["Button"],
    evidence: {
      method: "fingerprint-weighted",
      structure_score: 0.9,
      token_score: 0.45,
      composition_score: 0.7,
      text_role_score: 0.2,
      weighted_score: 0.63,
      threshold: 0.78
    }
  };

  const decision = new DeterministicDecider().decide(unresolved, context);
  assert.equal(decision.decision.path, "extend-existing");
  assert.equal(decision.ambiguous, true);
  assert.match(decision.decision.rationale, /moderately supports/i);
});

test("fingerprint evidence falls back to create-component at low confidence", () => {
  const unresolved: InspectUnresolvedEntry = {
    kind: "component",
    node_id: "1:1",
    reason: "No component match met weighted fingerprint threshold.",
    reason_code: "component_fingerprint_low_confidence",
    score: 0.41,
    candidates: ["Button"],
    evidence: {
      method: "fingerprint-weighted",
      structure_score: 0.55,
      token_score: 0.2,
      composition_score: 0.3,
      text_role_score: 0,
      weighted_score: 0.41,
      threshold: 0.78
    }
  };

  const decision = new DeterministicDecider().decide(unresolved, context);
  assert.equal(decision.decision.path, "create-component");
  assert.match(decision.decision.rationale, /Fingerprint evidence is below extension threshold/i);
});
