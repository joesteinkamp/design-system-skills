import test from "node:test";
import assert from "node:assert/strict";
import { mkdtemp, readFile } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { writeArtifacts } from "../scripts/lib/artifact-writer.js";
import type { DesignInspectManifest } from "../scripts/lib/types.js";

test("writeArtifacts writes both manifest and summary artifacts", async () => {
  const tmpDir = await mkdtemp(path.join(os.tmpdir(), "design-inspect-test-"));
  const manifest: DesignInspectManifest = {
    schema_version: "design-inspect.manifest.v1",
    source: {
      target: "figma",
      input: "https://www.figma.com/design/abc/Example?node-id=1-2",
      file_key: "abc",
      node_id: "1:2",
      inspected_at: "2026-03-07T00:00:00.000Z"
    },
    nodes: [{ id: "1:2", name: "Root", type: "FRAME", children: [] }],
    components: [],
    tokens: [],
    layout: { relationships: [], spacing: [], alignment: [] },
    unresolved: [],
    confidence: { overall: 1, mappings: [] }
  };

  const result = await writeArtifacts({
    outDir: tmpDir,
    format: "both",
    manifest,
    warnings: []
  });

  assert.equal(result.artifacts.length, 2);
  const manifestPath = result.artifacts.find((item) =>
    item.endsWith("design-inspect.manifest.v1.json")
  );
  const summaryPath = result.artifacts.find((item) =>
    item.endsWith("design-inspect.summary.md")
  );
  assert.ok(manifestPath);
  assert.ok(summaryPath);

  const manifestContent = await readFile(manifestPath!, "utf8");
  const summaryContent = await readFile(summaryPath!, "utf8");
  assert.ok(manifestContent.includes('"schema_version": "design-inspect.manifest.v1"'));
  assert.ok(summaryContent.includes("# design-inspect summary"));
});
