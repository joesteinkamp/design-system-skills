import test from "node:test";
import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { buildRenderOutput } from "../scripts/lib/generator.js";
import {
  buildDesignSystemComponentLookup,
  normalizeComponentCatalog,
  normalizeTokenCatalog,
  pickTokenSelections
} from "../scripts/lib/resolvers.js";
import type { DesignInspectManifest, DesignMapManifest } from "../scripts/lib/types.js";

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);
const fixturesDir = path.resolve(__dirname, "fixtures");

async function loadJson<T>(fileName: string): Promise<T> {
  const content = await readFile(path.resolve(fixturesDir, fileName), "utf8");
  return JSON.parse(content) as T;
}

test("generator prioritizes design-system then falls back to MUI", async () => {
  const inspect = await loadJson<DesignInspectManifest>("inspect.manifest.valid.json");
  const resolved = await loadJson<DesignMapManifest>("resolved.manifest.valid.json");
  const componentManifest = await loadJson<unknown>("component-manifest.json");
  const docsMachine = await loadJson<unknown>("docs-machine.json");

  const dsLookup = buildDesignSystemComponentLookup(normalizeComponentCatalog(componentManifest));
  const tokenCatalog = normalizeTokenCatalog(docsMachine);

  const output = buildRenderOutput({
    inspectManifest: inspect,
    resolvedManifest: resolved,
    dsLookup,
    dsPackage: "design-system",
    tokens: tokenCatalog,
    tokenSelections: pickTokenSelections(tokenCatalog),
    screenName: "CheckoutScreen"
  });

  const buttonEvent = output.mappingEvents.find((event) => event.node_id === "1:2");
  assert.equal(buttonEvent?.component_source, "mui");

  const badgeEvent = output.mappingEvents.find((event) => event.node_id === "1:3");
  assert.equal(badgeEvent?.component_source, "design-system");

  assert.ok(
    output.fallbackEvents.some((event) => event.kind === "component-fallback"),
    "expected MUI component fallback"
  );
});

test("generator routes unresolved and human-override nodes to one-off", async () => {
  const inspect = await loadJson<DesignInspectManifest>("inspect.manifest.valid.json");
  const resolved = await loadJson<DesignMapManifest>("resolved.manifest.human.json");
  const componentManifest = await loadJson<unknown>("component-manifest.json");
  const docsMachine = await loadJson<unknown>("docs-machine.json");

  const dsLookup = buildDesignSystemComponentLookup(normalizeComponentCatalog(componentManifest));
  const tokenCatalog = normalizeTokenCatalog(docsMachine);

  const output = buildRenderOutput({
    inspectManifest: inspect,
    resolvedManifest: resolved,
    dsLookup,
    dsPackage: "design-system",
    tokens: tokenCatalog,
    tokenSelections: pickTokenSelections(tokenCatalog),
    screenName: "CheckoutScreen"
  });

  const humanNode = output.mappingEvents.find((event) => event.node_id === "1:3");
  assert.equal(humanNode?.component_source, "one-off");

  const unresolvedNode = output.mappingEvents.find((event) => event.node_id === "1:4");
  assert.equal(unresolvedNode?.component_source, "one-off");

  assert.ok(
    output.fallbackEvents.some((event) => event.kind === "human-override-one-off"),
    "expected human override fallback"
  );
  assert.ok(
    output.fallbackEvents.some((event) => event.kind === "unresolved-one-off"),
    "expected unresolved fallback"
  );
});
