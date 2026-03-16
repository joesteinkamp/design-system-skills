import test from "node:test";
import assert from "node:assert/strict";
import { mkdtemp } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { buildMapLearnObservations } from "../scripts/design-map.js";
import { buildNodesById } from "../scripts/lib/decider.js";
import type { DecisionRecord, DesignInspectManifest } from "../scripts/lib/types.js";
import {
  componentEntryId,
  readLearnCatalog,
  upsertLearnCatalog
} from "../../shared/learn-catalog.js";

function createDecision(overrides?: Partial<DecisionRecord>): DecisionRecord {
  return {
    unresolved_ref: {
      kind: "component",
      node_id: "1:2",
      reason: "No component match met deterministic or fuzzy threshold."
    },
    path: "extend-existing",
    rationale: "Base rationale",
    confidence: 0.9,
    human_override_required: false,
    guardrail_checks: [
      { name: "docs-alignment", status: "pass", detail: "ok" },
      { name: "token-foundation", status: "pass", detail: "ok" },
      { name: "lint-gating", status: "pass", detail: "ok" }
    ],
    recommended_component: {
      name: "Button"
    },
    ...overrides
  };
}

test("map component learning uses balanced gate for forced promotion", () => {
  const unresolved: DesignInspectManifest["unresolved"][number] = {
    kind: "component",
    node_id: "1:2",
    reason: "No component match met deterministic or fuzzy threshold.",
    score: 0.86,
    candidates: ["Button"]
  };
  const context = {
    nodesById: buildNodesById([
      {
        id: "1:2",
        name: "Primary CTA",
        type: "INSTANCE",
        fingerprint: {
          structure_signature: "INSTANCE|NONE||c0",
          node_type: "INSTANCE",
          child_types: [],
          child_count: 0,
          depth: 1,
          repetition_count: 2,
          token_categories: ["color"],
          text_role: "action"
        }
      }
    ])
  };

  const promoted = buildMapLearnObservations(unresolved, createDecision(), context);
  assert.equal(promoted.length, 1);
  assert.equal(promoted[0]?.force_promote, true);
  assert.equal(promoted[0]?.promotion_context, "map:balanced-gate");

  const belowConfidence = buildMapLearnObservations(
    unresolved,
    createDecision({ confidence: 0.81 }),
    context
  );
  assert.equal(belowConfidence[0]?.force_promote, false);

  const guardrailFail = buildMapLearnObservations(
    unresolved,
    createDecision({
      guardrail_checks: [
        { name: "docs-alignment", status: "fail", detail: "mismatch" }
      ]
    }),
    context
  );
  assert.equal(guardrailFail[0]?.force_promote, false);
});

test("map token recurrence requires guardrail pass to promote", async () => {
  const outDir = await mkdtemp(path.join(os.tmpdir(), "design-map-token-learn-"));
  const catalogPath = path.resolve(outDir, ".design-learned.catalog.v1.json");
  const unresolved: DesignInspectManifest["unresolved"][number] = {
    kind: "token",
    node_id: "1:7",
    reason: "No token match met threshold for color value #ff0000.",
    score: 0.9,
    candidates: ["color.text.primary"]
  };
  const context = {
    nodesById: buildNodesById([{ id: "1:7", name: "Price Badge", type: "TEXT" }])
  };

  const failingDecision = createDecision({
    unresolved_ref: { kind: "token", node_id: "1:7", reason: unresolved.reason },
    path: "one-off",
    confidence: 0.9,
    recommended_component: undefined,
    one_off_spec: {
      layout_instructions: "Use token fallback",
      token_requirements: ["color.text.primary"],
      lint_required: true
    },
    guardrail_checks: [{ name: "lint-gating", status: "fail", detail: "lint missing" }]
  });
  const passingDecision = createDecision({
    unresolved_ref: { kind: "token", node_id: "1:7", reason: unresolved.reason },
    path: "one-off",
    confidence: 0.9,
    recommended_component: undefined,
    one_off_spec: {
      layout_instructions: "Use token fallback",
      token_requirements: ["color.text.primary"],
      lint_required: true
    },
    guardrail_checks: [{ name: "lint-gating", status: "pass", detail: "ok" }]
  });

  for (let i = 0; i < 3; i += 1) {
    await upsertLearnCatalog({
      path: catalogPath,
      writer: "map",
      nowIso: `2026-03-07T00:00:0${i}.000Z`,
      observations: buildMapLearnObservations(unresolved, failingDecision, context)
    });
  }

  const afterFail = await readLearnCatalog(catalogPath);
  const failEntry = Object.values(afterFail.entries).find((entry) => entry.kind === "token");
  assert.equal(failEntry?.status, "provisional");

  for (let i = 3; i < 6; i += 1) {
    await upsertLearnCatalog({
      path: catalogPath,
      writer: "map",
      nowIso: `2026-03-07T00:00:0${i}.000Z`,
      observations: buildMapLearnObservations(unresolved, passingDecision, context)
    });
  }

  const afterPass = await readLearnCatalog(catalogPath);
  const passEntry = Object.values(afterPass.entries).find((entry) => entry.kind === "token");
  assert.equal(passEntry?.status, "promoted");
  assert.ok((passEntry?.source_stats.seen_count ?? 0) >= 6);
});

test("map precedence wins conflicts and promoted status remains sticky", async () => {
  const outDir = await mkdtemp(path.join(os.tmpdir(), "design-map-dual-writer-"));
  const catalogPath = path.resolve(outDir, ".design-learned.catalog.v1.json");
  const entryId = componentEntryId({
    canonicalName: "Button",
    structureSignature: "INSTANCE|NONE||c0"
  });

  await upsertLearnCatalog({
    path: catalogPath,
    writer: "inspect",
    nowIso: "2026-03-07T00:00:00.000Z",
    observations: [
      {
        entry_id: entryId,
        kind: "component",
        canonical_name: "Button Draft",
        aliases: ["Draft Alias"],
        confidence: 0.7,
        profile: {
          fingerprint: {
            structure_signature: "INSTANCE|NONE||c0"
          }
        }
      }
    ]
  });

  await upsertLearnCatalog({
    path: catalogPath,
    writer: "map",
    nowIso: "2026-03-07T00:00:01.000Z",
    observations: [
      {
        entry_id: entryId,
        kind: "component",
        canonical_name: "Button",
        aliases: ["Primary CTA"],
        confidence: 0.92,
        force_promote: true,
        promotion_context: "map:balanced-gate",
        profile: {
          source: "map"
        }
      }
    ]
  });

  await upsertLearnCatalog({
    path: catalogPath,
    writer: "inspect",
    nowIso: "2026-03-07T00:00:02.000Z",
    observations: [
      {
        entry_id: entryId,
        kind: "component",
        canonical_name: "Button Changed",
        aliases: ["Changed Alias"],
        confidence: 0.55,
        profile: {
          source: "inspect"
        }
      }
    ]
  });

  const catalog = await readLearnCatalog(catalogPath);
  const entry = catalog.entries[entryId];
  assert.ok(entry, "expected shared component entry");
  assert.equal(entry?.status, "promoted");
  assert.equal(entry?.canonical_name, "Button");
  assert.equal(entry?.last_writer, "map");
  assert.deepEqual(entry?.aliases, ["Draft Alias", "Primary CTA"]);
  assert.equal(entry?.source_stats.inspect_writes, 2);
  assert.equal(entry?.source_stats.map_writes, 1);
});
