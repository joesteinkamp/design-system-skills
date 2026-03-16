import test from "node:test";
import assert from "node:assert/strict";
import { buildManifest } from "../scripts/lib/resolvers.js";
import type { CanonicalNode } from "../scripts/lib/types.js";

test("component resolver prioritizes exact match before fuzzy", () => {
  const nodes: CanonicalNode[] = [
    {
      id: "1:1",
      name: "Button",
      type: "INSTANCE",
      children: [],
      componentHint: { id: "cmp.button", name: "Button" }
    },
    {
      id: "1:2",
      name: "Buton",
      type: "INSTANCE",
      children: []
    },
    {
      id: "1:3",
      name: "Mystery Panel",
      type: "INSTANCE",
      children: []
    }
  ];

  const manifest = buildManifest({
    source: {
      input: "https://www.figma.com/design/abc/Example?node-id=1-1",
      file_key: "abc",
      node_id: "1:1",
      inspected_at: "2026-03-07T00:00:00.000Z"
    },
    nodes,
    componentCatalog: [
      { id: "cmp.button", name: "Button" },
      { id: "cmp.card", name: "Card" }
    ],
    tokenCatalog: []
  });

  const exact = manifest.components.find((entry) => entry.node_id === "1:1");
  const fuzzy = manifest.components.find((entry) => entry.node_id === "1:2");
  const unresolved = manifest.unresolved.find(
    (entry) => entry.kind === "component" && entry.node_id === "1:3"
  );

  assert.equal(exact?.confidence.method, "exact");
  assert.equal(exact?.confidence.score, 1);
  assert.equal(fuzzy?.confidence.method, "fuzzy");
  assert.ok((fuzzy?.confidence.score ?? 0) >= 0.82);
  assert.ok(unresolved, "expected unresolved component entry");
});

test("component resolver emits figma instance components without catalog", () => {
  const nodes: CanonicalNode[] = [
    {
      id: "3:1",
      name: "Workflow Card",
      type: "INSTANCE",
      children: [],
      componentHint: { name: "Workflow Card" }
    },
    {
      id: "3:2",
      name: "Container",
      type: "FRAME",
      children: []
    }
  ];

  const manifest = buildManifest({
    source: {
      input: "https://www.figma.com/design/abc/Example?node-id=3-1",
      file_key: "abc",
      node_id: "3:1",
      inspected_at: "2026-03-07T00:00:00.000Z"
    },
    nodes,
    componentCatalog: [],
    tokenCatalog: []
  });

  const detected = manifest.components.find((entry) => entry.node_id === "3:1");
  assert.ok(detected, "expected detected component for figma instance");
  assert.equal(detected?.name, "Workflow Card");
  assert.equal(detected?.confidence.method, "exact");
});

test("component resolver matches detached frames by exact catalog alias", () => {
  const nodes: CanonicalNode[] = [
    {
      id: "4:1",
      name: "Navigation/Item",
      type: "FRAME",
      children: []
    }
  ];

  const manifest = buildManifest({
    source: {
      input: "https://www.figma.com/design/abc/Example?node-id=4-1",
      file_key: "abc",
      node_id: "4:1",
      inspected_at: "2026-03-07T00:00:00.000Z"
    },
    nodes,
    componentCatalog: [
      { id: "cmp.nav-item", name: "Navigation Item", aliases: ["Navigation/Item"] }
    ],
    tokenCatalog: []
  });

  const match = manifest.components.find((entry) => entry.node_id === "4:1");
  assert.ok(match, "expected detached frame to match by alias");
  assert.equal(match?.confidence.method, "exact");
  assert.equal(match?.source_component_id, "cmp.nav-item");
  assert.equal(match?.props?.detached, true);
  assert.equal(
    manifest.unresolved.some((entry) => entry.node_id === "4:1"),
    false
  );
});

test("component resolver keeps detached fuzzy candidates unresolved", () => {
  const nodes: CanonicalNode[] = [
    {
      id: "4:2",
      name: "Card/Featurd",
      type: "FRAME",
      children: []
    }
  ];

  const manifest = buildManifest({
    source: {
      input: "https://www.figma.com/design/abc/Example?node-id=4-2",
      file_key: "abc",
      node_id: "4:2",
      inspected_at: "2026-03-07T00:00:00.000Z"
    },
    nodes,
    componentCatalog: [{ id: "cmp.card-featured", name: "Card/Featured" }],
    tokenCatalog: []
  });

  const detachedUnresolved = manifest.unresolved.find(
    (entry) => entry.kind === "component" && entry.node_id === "4:2"
  );

  assert.ok(detachedUnresolved, "expected detached unresolved component");
  assert.equal(detachedUnresolved?.reason_code, "detached_name_no_match");
  assert.equal(detachedUnresolved?.score, 0);
  assert.deepEqual(detachedUnresolved?.candidates, []);
  assert.equal(
    manifest.components.some((entry) => entry.node_id === "4:2"),
    false
  );
});

test("component resolver maps unnamed frames using fingerprint scoring", () => {
  const nodes: CanonicalNode[] = [
    {
      id: "5:1",
      name: "Frame 42",
      type: "FRAME",
      children: ["5:2", "5:3"],
      layout: { mode: "VERTICAL", gap: 16 },
      tokenHints: [
        { category: "color", value: "#111111" },
        { category: "spacing", value: "16" }
      ]
    },
    {
      id: "5:2",
      name: "Title",
      type: "TEXT",
      parentId: "5:1",
      children: []
    },
    {
      id: "5:3",
      name: "Primary CTA",
      type: "INSTANCE",
      parentId: "5:1",
      children: []
    }
  ];

  const manifest = buildManifest({
    source: {
      input: "https://www.figma.com/design/abc/Example?node-id=5-1",
      file_key: "abc",
      node_id: "5:1",
      inspected_at: "2026-03-07T00:00:00.000Z"
    },
    nodes,
    componentCatalog: [
      {
        id: "cmp.feature-card",
        name: "FeatureCard",
        fingerprint: {
          node_type: "FRAME",
          layout_mode: "VERTICAL",
          child_types: ["TEXT", "INSTANCE"],
          token_categories: ["color", "spacing"],
          text_roles: ["unknown"]
        }
      }
    ],
    tokenCatalog: []
  });

  const mapped = manifest.components.find((entry) => entry.node_id === "5:1");
  assert.ok(mapped, "expected fingerprint-driven component mapping");
  assert.equal(mapped?.name, "FeatureCard");
  assert.equal(mapped?.confidence.method, "fuzzy");
  assert.ok((mapped?.confidence.score ?? 0) >= 0.78);
});

test("component resolver emits fingerprint evidence when confidence is below threshold", () => {
  const nodes: CanonicalNode[] = [
    {
      id: "6:1",
      name: "Container 9",
      type: "FRAME",
      children: ["6:2", "6:3"],
      layout: { mode: "HORIZONTAL", gap: 8 }
    },
    {
      id: "6:2",
      name: "Body",
      type: "TEXT",
      parentId: "6:1",
      children: []
    },
    {
      id: "6:3",
      name: "Icon",
      type: "VECTOR",
      parentId: "6:1",
      children: []
    },
    {
      id: "6:4",
      name: "Container 10",
      type: "FRAME",
      children: ["6:5", "6:6"],
      layout: { mode: "HORIZONTAL", gap: 8 }
    },
    {
      id: "6:5",
      name: "Body",
      type: "TEXT",
      parentId: "6:4",
      children: []
    },
    {
      id: "6:6",
      name: "Icon",
      type: "VECTOR",
      parentId: "6:4",
      children: []
    }
  ];

  const manifest = buildManifest({
    source: {
      input: "https://www.figma.com/design/abc/Example?node-id=6-1",
      file_key: "abc",
      node_id: "6:1",
      inspected_at: "2026-03-07T00:00:00.000Z"
    },
    nodes,
    componentCatalog: [
      {
        id: "cmp.card-stack",
        name: "CardStack",
        fingerprint: {
          node_type: "FRAME",
          layout_mode: "VERTICAL",
          child_types: ["TEXT", "INSTANCE"],
          token_categories: ["color"],
          text_roles: ["heading"]
        }
      }
    ],
    tokenCatalog: []
  });

  const unresolved = manifest.unresolved.find(
    (entry) => entry.node_id === "6:1" && entry.kind === "component"
  );
  assert.ok(unresolved, "expected unresolved fingerprint mapping");
  assert.equal(unresolved?.reason_code, "component_fingerprint_low_confidence");
  assert.equal(unresolved?.evidence?.method, "fingerprint-weighted");
  assert.ok((unresolved?.evidence?.weighted_score ?? 1) < 0.78);
});

test("token resolver handles exact and unresolved mapping", () => {
  const nodes: CanonicalNode[] = [
    {
      id: "2:1",
      name: "Text",
      type: "TEXT",
      children: [],
      tokenHints: [{ category: "color", value: "#111111", variableName: "color.text.primary" }]
    },
    {
      id: "2:2",
      name: "Container",
      type: "FRAME",
      children: [],
      tokenHints: [{ category: "color", value: "#abcdef" }]
    }
  ];

  const manifest = buildManifest({
    source: {
      input: "https://www.figma.com/design/abc/Example?node-id=2-1",
      file_key: "abc",
      node_id: "2:1",
      inspected_at: "2026-03-07T00:00:00.000Z"
    },
    nodes,
    componentCatalog: [],
    tokenCatalog: [{ name: "color.text.primary", category: "color", value: "#111111" }]
  });

  const tokenExact = manifest.tokens.find((entry) => entry.node_id === "2:1");
  const unresolvedToken = manifest.unresolved.find(
    (entry) => entry.kind === "token" && entry.node_id === "2:2"
  );

  assert.equal(tokenExact?.confidence.method, "exact");
  assert.ok(unresolvedToken, "expected unresolved token");
});
