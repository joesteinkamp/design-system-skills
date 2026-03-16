import test from "node:test";
import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { buildManifest } from "../scripts/lib/resolvers.js";
import { validateAgainstSchema } from "../scripts/lib/schema-validator.js";
import type { CanonicalNode } from "../scripts/lib/types.js";

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);

test("generated manifest validates against schema", async () => {
  const nodes: CanonicalNode[] = [
    {
      id: "1:1",
      name: "Button",
      type: "INSTANCE",
      children: [],
      tokenHints: [{ category: "color", value: "#111111" }]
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
    componentCatalog: [{ id: "cmp.button", name: "Button" }],
    tokenCatalog: [{ name: "color.text.primary", category: "color", value: "#111111" }]
  });

  const schemaPath = path.resolve(
    __dirname,
    "..",
    "references",
    "manifest-schema.v1.json"
  );
  const schema = JSON.parse(await readFile(schemaPath, "utf8")) as unknown;
  const result = validateAgainstSchema(schema, manifest);

  assert.ok(manifest.nodes[0]?.fingerprint, "expected node fingerprint in manifest");
  assert.equal(result.valid, true, `schema errors: ${result.errors.join("; ")}`);
});

test("schema accepts unresolved reason_code for detached component detection", async () => {
  const nodes: CanonicalNode[] = [
    {
      id: "1:4",
      name: "Card/Featurd",
      type: "FRAME",
      children: []
    }
  ];

  const manifest = buildManifest({
    source: {
      input: "https://www.figma.com/design/abc/Example?node-id=1-4",
      file_key: "abc",
      node_id: "1:4",
      inspected_at: "2026-03-07T00:00:00.000Z"
    },
    nodes,
    componentCatalog: [{ id: "cmp.card-featured", name: "Card/Featured" }],
    tokenCatalog: []
  });

  const unresolved = manifest.unresolved.find(
    (entry) => entry.node_id === "1:4" && entry.kind === "component"
  );
  assert.equal(unresolved?.reason_code, "detached_name_no_match");

  const schemaPath = path.resolve(
    __dirname,
    "..",
    "references",
    "manifest-schema.v1.json"
  );
  const schema = JSON.parse(await readFile(schemaPath, "utf8")) as unknown;
  const result = validateAgainstSchema(schema, manifest);
  assert.equal(result.valid, true, `schema errors: ${result.errors.join("; ")}`);
});

test("schema accepts unresolved fingerprint evidence payload", async () => {
  const nodes: CanonicalNode[] = [
    {
      id: "1:7",
      name: "Container A",
      type: "FRAME",
      children: ["1:8", "1:9"],
      layout: { mode: "HORIZONTAL", gap: 8 }
    },
    {
      id: "1:8",
      name: "Body",
      type: "TEXT",
      parentId: "1:7",
      children: []
    },
    {
      id: "1:9",
      name: "Icon",
      type: "VECTOR",
      parentId: "1:7",
      children: []
    },
    {
      id: "1:10",
      name: "Container B",
      type: "FRAME",
      children: ["1:11", "1:12"],
      layout: { mode: "HORIZONTAL", gap: 8 }
    },
    {
      id: "1:11",
      name: "Body",
      type: "TEXT",
      parentId: "1:10",
      children: []
    },
    {
      id: "1:12",
      name: "Icon",
      type: "VECTOR",
      parentId: "1:10",
      children: []
    }
  ];

  const manifest = buildManifest({
    source: {
      input: "https://www.figma.com/design/abc/Example?node-id=1-7",
      file_key: "abc",
      node_id: "1:7",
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
    (entry) => entry.node_id === "1:7" && entry.kind === "component"
  );
  assert.ok(unresolved?.evidence, "expected evidence payload on unresolved component");

  const schemaPath = path.resolve(
    __dirname,
    "..",
    "references",
    "manifest-schema.v1.json"
  );
  const schema = JSON.parse(await readFile(schemaPath, "utf8")) as unknown;
  const result = validateAgainstSchema(schema, manifest);
  assert.equal(result.valid, true, `schema errors: ${result.errors.join("; ")}`);
});
