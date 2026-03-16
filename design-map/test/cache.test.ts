import test from "node:test";
import assert from "node:assert/strict";
import { mkdtemp, writeFile } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { CacheStore } from "../scripts/lib/cache-store.js";
import type { SkillWarning } from "../scripts/lib/types.js";

test("cache store persists and reloads decisions", async () => {
  const tempDir = await mkdtemp(path.join(os.tmpdir(), "design-map-cache-"));
  const cachePath = path.resolve(tempDir, "cache.json");
  const warnings: SkillWarning[] = [];

  const store = await CacheStore.load(cachePath, warnings);
  assert.equal(warnings.length, 0);

  store.set(
    "component:1:2:reason",
    {
      unresolved_ref: { kind: "component", node_id: "1:2", reason: "reason" },
      path: "extend-existing",
      rationale: "cache test",
      confidence: 0.9,
      human_override_required: false,
      guardrail_checks: [],
      recommended_component: { name: "Button" }
    },
    "2026-03-07T00:00:00.000Z"
  );
  await store.save(warnings);

  const secondStore = await CacheStore.load(cachePath, warnings);
  const cached = secondStore.get("component:1:2:reason");

  assert.equal(cached?.path, "extend-existing");
  assert.equal(cached?.recommended_component?.name, "Button");
  assert.equal(secondStore.getSummary().hits, 1);
});

test("cache store warns on corrupt cache file", async () => {
  const tempDir = await mkdtemp(path.join(os.tmpdir(), "design-map-cache-corrupt-"));
  const cachePath = path.resolve(tempDir, "cache.json");
  await writeFile(cachePath, "not-json", "utf8");

  const warnings: SkillWarning[] = [];
  const store = await CacheStore.load(cachePath, warnings);

  assert.ok(warnings.some((warning) => warning.severity === "warning"));
  assert.ok(store.getSummary().errors.length > 0);
});
