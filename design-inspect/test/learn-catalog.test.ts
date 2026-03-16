import test from "node:test";
import assert from "node:assert/strict";
import { access, mkdtemp, readFile, writeFile } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";
import {
  buildInspectLearnObservations,
  runInspect
} from "../scripts/design-inspect.js";
import { validateAgainstSchema } from "../scripts/lib/schema-validator.js";
import type { DesignInspectManifest } from "../scripts/lib/types.js";
import type { McpInvoker } from "../scripts/lib/figma-mcp-adapter.js";
import {
  componentEntryId,
  layoutEntryId,
  mergeComponentCatalogWithLearned,
  mergeTokenCatalogWithLearned,
  readLearnCatalog,
  tokenEntryId,
  upsertLearnCatalog,
  type LearnedCatalog
} from "../../shared/learn-catalog.js";

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);

test("learned catalog schema validates generated payload and rejects invalid payload", async () => {
  const outDir = await mkdtemp(path.join(os.tmpdir(), "design-inspect-learn-schema-"));
  const catalogPath = path.resolve(outDir, ".design-learned.catalog.v1.json");

  await upsertLearnCatalog({
    path: catalogPath,
    writer: "inspect",
    nowIso: "2026-03-07T00:00:00.000Z",
    observations: [
      {
        entry_id: componentEntryId({
          sourceComponentId: "cmp.button",
          canonicalName: "Button",
          structureSignature: "INSTANCE|NONE||c0"
        }),
        kind: "component",
        canonical_name: "Button",
        aliases: ["CTA Button"],
        confidence: 0.9,
        profile: {
          source_component_id: "cmp.button"
        }
      }
    ]
  });

  const schemaPath = path.resolve(
    __dirname,
    "..",
    "..",
    "shared",
    "references",
    "learned-catalog-schema.v1.json"
  );
  const schema = JSON.parse(await readFile(schemaPath, "utf8")) as unknown;
  const generated = JSON.parse(await readFile(catalogPath, "utf8")) as unknown;
  const generatedValidation = validateAgainstSchema(schema, generated);
  assert.equal(
    generatedValidation.valid,
    true,
    generatedValidation.errors.join("; ")
  );

  const invalid = {
    schema_version: "design-learned.catalog.v1",
    updated_at: "",
    entries: {
      "component:bad": {
        kind: "component"
      }
    }
  };
  const invalidValidation = validateAgainstSchema(schema, invalid);
  assert.equal(invalidValidation.valid, false);
});

test("inspect observation builder records component evidence and token auto-promotion", () => {
  const manifest: DesignInspectManifest = {
    schema_version: "design-inspect.manifest.v1",
    source: {
      target: "figma",
      input: "https://www.figma.com/design/abc/Example?node-id=1-1",
      file_key: "abc",
      node_id: "1:1",
      inspected_at: "2026-03-07T00:00:00.000Z"
    },
    nodes: [
      {
        id: "1:1",
        name: "Primary Button",
        type: "INSTANCE",
        children: [],
        fingerprint: {
          structure_signature: "INSTANCE|NONE||c0",
          node_type: "INSTANCE",
          child_types: [],
          child_count: 0,
          depth: 0,
          repetition_count: 1,
          token_categories: ["color"],
          text_role: "action"
        }
      },
      {
        id: "1:2",
        name: "Generated Card",
        type: "FRAME",
        children: ["1:3", "1:4"],
        fingerprint: {
          structure_signature: "FRAME|VERTICAL|TEXT,INSTANCE|c2",
          node_type: "FRAME",
          layout_mode: "VERTICAL",
          child_types: ["INSTANCE", "TEXT"],
          child_count: 2,
          depth: 0,
          repetition_count: 2,
          token_categories: ["color", "spacing"],
          text_role: "unknown"
        }
      }
    ],
    components: [
      {
        node_id: "1:1",
        name: "Button",
        source_component_id: "cmp.button",
        confidence: { method: "exact", score: 1 }
      }
    ],
    tokens: [
      {
        node_id: "1:1",
        token: "color.text.primary",
        value: "#111111",
        category: "color",
        confidence: { method: "fuzzy", score: 0.85 }
      }
    ],
    layout: {
      relationships: [],
      spacing: [],
      alignment: []
    },
    unresolved: [
      {
        kind: "component",
        node_id: "1:2",
        reason: "No component match met weighted fingerprint threshold.",
        reason_code: "component_fingerprint_low_confidence",
        score: 0.61,
        candidates: ["Card"],
        evidence: {
          method: "fingerprint-weighted",
          structure_score: 0.8,
          token_score: 0.5,
          composition_score: 0.7,
          text_role_score: 0.1,
          weighted_score: 0.61,
          threshold: 0.78
        }
      }
    ],
    confidence: {
      overall: 0.75,
      mappings: []
    }
  };

  const observations = buildInspectLearnObservations(manifest);
  const matchedComponent = observations.find(
    (entry) => entry.kind === "component" && entry.canonical_name === "Button"
  );
  assert.ok(matchedComponent, "expected component match observation");
  assert.equal(matchedComponent?.force_promote, undefined);

  const unresolvedComponent = observations.find(
    (entry) => entry.kind === "component" && entry.canonical_name === "Card"
  );
  assert.ok(unresolvedComponent, "expected unresolved component observation");
  assert.equal(unresolvedComponent?.confidence, 0.61);
  assert.equal(
    (unresolvedComponent?.profile as { reason_code?: string } | undefined)?.reason_code,
    "component_fingerprint_low_confidence"
  );

  const promotedToken = observations.find(
    (entry) =>
      entry.kind === "token" && entry.canonical_name === "color.text.primary"
  );
  assert.ok(promotedToken, "expected token observation");
  assert.equal(promotedToken?.force_promote, true);
  assert.equal(promotedToken?.confidence, 0.85);
});

test("inspect layout observation promotes after recurrence threshold", async () => {
  const outDir = await mkdtemp(path.join(os.tmpdir(), "design-inspect-layout-"));
  const catalogPath = path.resolve(outDir, ".design-learned.catalog.v1.json");
  const entryId = layoutEntryId({
    structureSignature: "FRAME|VERTICAL|TEXT,INSTANCE|c2",
    layoutMode: "VERTICAL",
    childTypes: ["TEXT", "INSTANCE"]
  });
  const observation = {
    entry_id: entryId,
    kind: "layout" as const,
    canonical_name: "Generated Card",
    confidence: 0.9,
    allow_recurrence_promotion: true,
    recurrence_min_seen: 3,
    recurrence_min_average_confidence: 0.82,
    profile: {
      fingerprint: {
        structure_signature: "FRAME|VERTICAL|TEXT,INSTANCE|c2"
      }
    }
  };

  await upsertLearnCatalog({
    path: catalogPath,
    writer: "inspect",
    nowIso: "2026-03-07T00:00:00.000Z",
    observations: [observation]
  });
  await upsertLearnCatalog({
    path: catalogPath,
    writer: "inspect",
    nowIso: "2026-03-07T00:00:01.000Z",
    observations: [observation]
  });
  await upsertLearnCatalog({
    path: catalogPath,
    writer: "inspect",
    nowIso: "2026-03-07T00:00:02.000Z",
    observations: [observation]
  });

  const catalog = await readLearnCatalog(catalogPath);
  const entry = catalog.entries[entryId];
  assert.ok(entry, "expected layout entry in learned catalog");
  assert.equal(entry?.status, "promoted");
  assert.equal(entry?.source_stats.seen_count, 3);
  assert.equal(entry?.source_stats.average_confidence, 0.9);
});

test("learned catalog upsert leaves no stale lock file and writes atomically", async () => {
  const outDir = await mkdtemp(path.join(os.tmpdir(), "design-inspect-lock-"));
  const catalogPath = path.resolve(outDir, ".design-learned.catalog.v1.json");
  const lockPath = `${catalogPath}.lock`;

  await upsertLearnCatalog({
    path: catalogPath,
    writer: "inspect",
    nowIso: "2026-03-07T00:00:00.000Z",
    observations: [
      {
        entry_id: tokenEntryId("color", "color.text.primary"),
        kind: "token",
        canonical_name: "color.text.primary",
        confidence: 0.9,
        force_promote: true,
        profile: { category: "color", value: "#111111" }
      }
    ]
  });

  const raw = await readFile(catalogPath, "utf8");
  const parsed = JSON.parse(raw) as { entries: Record<string, unknown> };
  assert.ok(parsed.entries[tokenEntryId("color", "color.text.primary")]);
  await assert.rejects(async () => access(lockPath));
});

test("merge overlay keeps curated catalog primary and appends learned entries", () => {
  const curatedComponents = [
    { id: "cmp.button", name: "Button", aliases: ["CTA Button"] }
  ];
  const curatedTokens = [
    { name: "color.text.primary", category: "color", value: "#111111" }
  ];
  const learned: LearnedCatalog = {
    schema_version: "design-learned.catalog.v1",
    updated_at: "2026-03-07T00:00:00.000Z",
    entries: {
      "component:cmp.button": {
        entry_id: "component:cmp.button",
        kind: "component",
        canonical_name: "Button",
        aliases: ["Primary CTA"],
        status: "promoted",
        confidence: 0.92,
        source_stats: {
          seen_count: 4,
          confidence_sum: 3.68,
          average_confidence: 0.92,
          inspect_writes: 1,
          map_writes: 3
        },
        last_writer: "map",
        last_seen_at: "2026-03-07T00:00:00.000Z",
        profile: {
          fingerprint: {
            node_type: "INSTANCE"
          }
        }
      },
      "component:badge:frame": {
        entry_id: "component:badge:frame",
        kind: "component",
        canonical_name: "Badge",
        aliases: [],
        status: "provisional",
        confidence: 0.8,
        source_stats: {
          seen_count: 1,
          confidence_sum: 0.8,
          average_confidence: 0.8,
          inspect_writes: 1,
          map_writes: 0
        },
        last_writer: "inspect",
        last_seen_at: "2026-03-07T00:00:00.000Z"
      },
      [tokenEntryId("color", "color.text.primary")]: {
        entry_id: tokenEntryId("color", "color.text.primary"),
        kind: "token",
        canonical_name: "color.text.primary",
        aliases: ["body.primary"],
        status: "promoted",
        confidence: 0.9,
        source_stats: {
          seen_count: 2,
          confidence_sum: 1.8,
          average_confidence: 0.9,
          inspect_writes: 1,
          map_writes: 1
        },
        last_writer: "map",
        last_seen_at: "2026-03-07T00:00:00.000Z",
        profile: {
          category: "color",
          value: "#111111"
        }
      }
    }
  };

  const mergedComponents = mergeComponentCatalogWithLearned(curatedComponents, learned);
  const button = mergedComponents.find((entry) => entry.name === "Button");
  assert.ok(button, "expected curated button entry");
  assert.deepEqual(button?.aliases, ["CTA Button", "Primary CTA"]);
  assert.equal(button?.fingerprint?.node_type, "INSTANCE");
  assert.ok(
    mergedComponents.some((entry) => entry.name === "Badge"),
    "expected learned component appended"
  );

  const mergedTokens = mergeTokenCatalogWithLearned(curatedTokens, learned);
  const token = mergedTokens.find((entry) => entry.name === "color.text.primary");
  assert.ok(token, "expected merged token");
  assert.deepEqual(token?.aliases, ["body.primary"]);
});

test("runInspect supports --learn on/off and reports learned artifact only when written", async () => {
  const outDir = await mkdtemp(path.join(os.tmpdir(), "design-inspect-cli-"));
  const componentManifestPath = path.resolve(outDir, "component-manifest.json");
  const docsMachinePath = path.resolve(outDir, "docs-machine.json");
  const learnOnPath = path.resolve(outDir, "learned-on.json");
  const learnOffPath = path.resolve(outDir, "learned-off.json");

  await writeFile(
    componentManifestPath,
    JSON.stringify({ components: [{ id: "cmp.button", name: "Button" }] }),
    "utf8"
  );
  await writeFile(
    docsMachinePath,
    JSON.stringify({ tokens: [{ name: "color.text.primary", category: "color", value: "#111111" }] }),
    "utf8"
  );

  const invoker: McpInvoker = {
    async callTool(toolName): Promise<unknown> {
      if (toolName === "whoami") {
        return { user: "ok" };
      }
      if (toolName === "get_design_context") {
        return '<frame id="1:1" name="Root"><instance id="1:2" name="Button" componentId="cmp.button" /></frame>';
      }
      if (toolName === "get_variable_defs") {
        return {};
      }
      if (toolName === "get_screenshot") {
        return {};
      }
      throw new Error(`Unexpected tool ${toolName}`);
    }
  };

  const learnOnResult = await runInspect(
    [
      "inspect",
      "https://www.figma.com/design/abc/Example?node-id=1-1",
      "--out",
      outDir,
      "--format",
      "json",
      "--component-manifest",
      componentManifestPath,
      "--docs-machine",
      docsMachinePath,
      "--learn",
      "on",
      "--learn-catalog",
      learnOnPath
    ],
    {
      invoker,
      now: () => new Date("2026-03-07T00:00:00.000Z")
    }
  );

  assert.equal(learnOnResult.exitCode, 0, JSON.stringify(learnOnResult.envelope.warnings));
  assert.ok(
    learnOnResult.envelope.artifacts.includes(learnOnPath),
    "expected learned artifact when learning is enabled"
  );
  await access(learnOnPath);

  const learnOffResult = await runInspect(
    [
      "inspect",
      "https://www.figma.com/design/abc/Example?node-id=1-1",
      "--out",
      outDir,
      "--format",
      "json",
      "--component-manifest",
      componentManifestPath,
      "--docs-machine",
      docsMachinePath,
      "--learn",
      "off",
      "--learn-catalog",
      learnOffPath
    ],
    {
      invoker,
      now: () => new Date("2026-03-07T00:00:00.000Z")
    }
  );

  assert.equal(learnOffResult.exitCode, 0, JSON.stringify(learnOffResult.envelope.warnings));
  assert.equal(
    learnOffResult.envelope.artifacts.includes(learnOffPath),
    false,
    "did not expect learned artifact when learning is disabled"
  );
  await assert.rejects(async () => access(learnOffPath));
});
