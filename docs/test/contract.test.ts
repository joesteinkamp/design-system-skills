import test from "node:test";
import assert from "node:assert/strict";
import { mkdtemp, mkdir, readFile, writeFile } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { runDocs } from "../scripts/docs.js";
import { validateAgainstSchema } from "../scripts/lib/schema-validator.js";

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);

const BUTTON_FIXTURE = `import { cva } from "class-variance-authority";

export interface ButtonProps {
  label: string;
  variant?: "primary" | "secondary";
  size?: "sm" | "md" | "lg";
  disabled?: boolean;
}

const buttonVariants = cva("btn-base", {
  variants: {
    variant: { primary: "btn-primary", secondary: "btn-secondary" },
    size: { sm: "btn-sm", md: "btn-md", lg: "btn-lg" }
  }
});

export function Button({ label, variant = "primary", size = "md", disabled = false }: ButtonProps) {
  return <button className={buttonVariants({ variant, size })} disabled={disabled}>{label}</button>;
}
`;

test("generated machine-spec artifact validates against schema", async () => {
  const projectRoot = await mkdtemp(path.join(os.tmpdir(), "docs-contract-project-"));
  const outDir = await mkdtemp(path.join(os.tmpdir(), "docs-contract-out-"));

  const componentDir = path.resolve(projectRoot, "src", "components");
  await mkdir(componentDir, { recursive: true });
  await writeFile(path.join(componentDir, "Button.tsx"), BUTTON_FIXTURE, "utf8");

  const result = await runDocs(
    [
      "generate",
      "--project-root",
      projectRoot,
      "--target",
      "machine",
      "--out",
      outDir,
      "--format",
      "json"
    ],
    { now: () => new Date("2026-03-15T00:00:00.000Z") }
  );

  assert.equal(result.exitCode, 0, JSON.stringify(result.envelope.warnings));

  const artifactPath = result.envelope.artifacts.find((artifact) =>
    artifact.endsWith("docs.machine-spec.v1.json")
  );
  assert.ok(artifactPath, "machine-spec artifact missing");

  const output = JSON.parse(await readFile(artifactPath, "utf8")) as unknown;
  const schemaPath = path.resolve(__dirname, "..", "references", "machine-spec-schema.v1.json");
  const schema = JSON.parse(await readFile(schemaPath, "utf8")) as unknown;
  const validation = validateAgainstSchema(schema, output);

  assert.equal(validation.valid, true, validation.errors.join("; "));
});
