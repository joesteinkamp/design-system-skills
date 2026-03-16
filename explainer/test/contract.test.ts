import test from "node:test";
import assert from "node:assert/strict";
import { mkdtemp, readFile, writeFile } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { runExplain } from "../scripts/explainer.js";
import { validateAgainstSchema } from "../scripts/lib/schema-validator.js";

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);

function makeMachineSpec() {
  return {
    schema_version: "docs.machine-spec.v1",
    source: { project_root: "/tmp/test", generated_at: "2026-03-07T00:00:00.000Z" },
    components: [
      {
        name: "Button",
        file_path: "src/components/Button.tsx",
        props: [
          { name: "label", type: "string", required: true },
          { name: "variant", type: "\"primary\" | \"secondary\"", required: false },
          { name: "size", type: "\"sm\" | \"md\" | \"lg\"", required: false }
        ],
        variants: [
          { name: "variant", values: ["primary", "secondary"] },
          { name: "size", values: ["sm", "md", "lg"] }
        ],
        status: "stable"
      }
    ]
  };
}

function makeManifest() {
  return [
    { name: "Button", aliases: ["Btn"], status: "stable" }
  ];
}

test("generated explainer artifact validates against schema", async () => {
  const tmpDir = await mkdtemp(path.join(os.tmpdir(), "explainer-contract-"));
  const outDir = path.join(tmpDir, "out");
  const specPath = path.join(tmpDir, "machine-spec.json");
  const manifestPath = path.join(tmpDir, "manifest.json");

  await writeFile(specPath, JSON.stringify(makeMachineSpec()), "utf8");
  await writeFile(manifestPath, JSON.stringify(makeManifest()), "utf8");

  const result = await runExplain(
    [
      "explain",
      "--query",
      "component Button",
      "--docs-machine",
      specPath,
      "--component-manifest",
      manifestPath,
      "--out",
      outDir,
      "--format",
      "json"
    ],
    { now: () => new Date("2026-03-07T00:00:00.000Z") }
  );

  assert.equal(result.exitCode, 0, JSON.stringify(result.envelope.warnings));

  const artifactPath = result.envelope.artifacts.find((a) =>
    a.endsWith("explainer.result.v1.json")
  );
  assert.ok(artifactPath, "result artifact missing");

  const output = JSON.parse(await readFile(artifactPath, "utf8")) as unknown;
  const schemaPath = path.resolve(__dirname, "..", "references", "result-schema.v1.json");
  const schema = JSON.parse(await readFile(schemaPath, "utf8")) as unknown;
  const validation = validateAgainstSchema(schema, output);

  assert.equal(validation.valid, true, validation.errors.join("; "));
});
