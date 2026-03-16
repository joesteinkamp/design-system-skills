import test from "node:test";
import assert from "node:assert/strict";
import { mkdtemp, mkdir, readFile, writeFile } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { runDocs } from "../scripts/docs.js";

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

const CARD_FIXTURE = `export interface CardProps {
  title: string;
  children?: React.ReactNode;
}

export const Card = ({ title, children }: CardProps) => {
  return <div><h2>{title}</h2>{children}</div>;
};
`;

test("runDocs extracts props and variants from component file", async () => {
  const projectRoot = await mkdtemp(path.join(os.tmpdir(), "docs-int-project-"));
  const outDir = await mkdtemp(path.join(os.tmpdir(), "docs-int-out-"));

  const componentDir = path.resolve(projectRoot, "src", "components");
  await mkdir(componentDir, { recursive: true });
  await writeFile(path.join(componentDir, "Button.tsx"), BUTTON_FIXTURE, "utf8");

  const result = await runDocs(
    [
      "generate",
      "--project-root",
      projectRoot,
      "--out",
      outDir,
      "--target",
      "machine"
    ],
    { now: () => new Date("2026-03-15T00:00:00.000Z") }
  );

  assert.equal(result.exitCode, 0, JSON.stringify(result.envelope.warnings));

  const artifactPath = result.envelope.artifacts.find((artifact) =>
    artifact.endsWith("docs.machine-spec.v1.json")
  );
  assert.ok(artifactPath);

  const payload = JSON.parse(await readFile(artifactPath, "utf8")) as {
    components: Array<{
      name: string;
      props: Array<{ name: string; type: string; required: boolean; default_value?: string }>;
      variants: Array<{ name: string; values: string[] }>;
    }>;
  };

  assert.equal(payload.components.length, 1);
  const button = payload.components[0]!;
  assert.equal(button.name, "Button");

  const labelProp = button.props.find((p) => p.name === "label");
  assert.ok(labelProp);
  assert.equal(labelProp.required, true);
  assert.equal(labelProp.type, "string");

  const variantProp = button.props.find((p) => p.name === "variant");
  assert.ok(variantProp);
  assert.equal(variantProp.required, false);

  const disabledProp = button.props.find((p) => p.name === "disabled");
  assert.ok(disabledProp);
  assert.equal(disabledProp.required, false);

  assert.ok(button.variants.length >= 2);
  const variantInfo = button.variants.find((v) => v.name === "variant");
  assert.ok(variantInfo);
  assert.deepEqual(variantInfo.values, ["primary", "secondary"]);

  const sizeInfo = button.variants.find((v) => v.name === "size");
  assert.ok(sizeInfo);
  assert.deepEqual(sizeInfo.values, ["sm", "md", "lg"]);
});

test("runDocs writes all three artifacts for --target both", async () => {
  const projectRoot = await mkdtemp(path.join(os.tmpdir(), "docs-int-both-project-"));
  const outDir = await mkdtemp(path.join(os.tmpdir(), "docs-int-both-out-"));

  const componentDir = path.resolve(projectRoot, "src", "components");
  await mkdir(componentDir, { recursive: true });
  await writeFile(path.join(componentDir, "Button.tsx"), BUTTON_FIXTURE, "utf8");

  const result = await runDocs(
    [
      "generate",
      "--project-root",
      projectRoot,
      "--out",
      outDir,
      "--target",
      "both"
    ],
    { now: () => new Date("2026-03-15T00:00:00.000Z") }
  );

  assert.equal(result.exitCode, 0, JSON.stringify(result.envelope.warnings));
  assert.equal(result.envelope.artifacts.length, 3);

  const machineSpec = result.envelope.artifacts.find((a) => a.endsWith("docs.machine-spec.v1.json"));
  const manifest = result.envelope.artifacts.find((a) => a.endsWith("docs.manifest.v1.json"));
  const summary = result.envelope.artifacts.find((a) => a.endsWith("docs.summary.md"));

  assert.ok(machineSpec, "machine-spec artifact missing");
  assert.ok(manifest, "manifest artifact missing");
  assert.ok(summary, "summary artifact missing");

  const machineContent = JSON.parse(await readFile(machineSpec, "utf8")) as { schema_version: string };
  assert.equal(machineContent.schema_version, "docs.machine-spec.v1");

  const manifestContent = JSON.parse(await readFile(manifest, "utf8")) as { schema_version: string };
  assert.equal(manifestContent.schema_version, "docs.manifest.v1");
});

test("runDocs filters to specific component with --component", async () => {
  const projectRoot = await mkdtemp(path.join(os.tmpdir(), "docs-int-filter-project-"));
  const outDir = await mkdtemp(path.join(os.tmpdir(), "docs-int-filter-out-"));

  const componentDir = path.resolve(projectRoot, "src", "components");
  await mkdir(componentDir, { recursive: true });
  await writeFile(path.join(componentDir, "Button.tsx"), BUTTON_FIXTURE, "utf8");
  await writeFile(path.join(componentDir, "Card.tsx"), CARD_FIXTURE, "utf8");

  const result = await runDocs(
    [
      "generate",
      "--project-root",
      projectRoot,
      "--out",
      outDir,
      "--target",
      "machine",
      "--component",
      "Card"
    ],
    { now: () => new Date("2026-03-15T00:00:00.000Z") }
  );

  assert.equal(result.exitCode, 0, JSON.stringify(result.envelope.warnings));

  const artifactPath = result.envelope.artifacts.find((a) => a.endsWith("docs.machine-spec.v1.json"));
  assert.ok(artifactPath);

  const payload = JSON.parse(await readFile(artifactPath, "utf8")) as {
    components: Array<{ name: string }>;
  };

  assert.equal(payload.components.length, 1);
  assert.equal(payload.components[0]!.name, "Card");
});

test("runDocs machine-spec output is valid JSON", async () => {
  const projectRoot = await mkdtemp(path.join(os.tmpdir(), "docs-int-json-project-"));
  const outDir = await mkdtemp(path.join(os.tmpdir(), "docs-int-json-out-"));

  const componentDir = path.resolve(projectRoot, "src", "components");
  await mkdir(componentDir, { recursive: true });
  await writeFile(path.join(componentDir, "Button.tsx"), BUTTON_FIXTURE, "utf8");

  const result = await runDocs(
    [
      "generate",
      "--project-root",
      projectRoot,
      "--out",
      outDir,
      "--target",
      "machine"
    ],
    { now: () => new Date("2026-03-15T00:00:00.000Z") }
  );

  assert.equal(result.exitCode, 0);

  const artifactPath = result.envelope.artifacts.find((a) => a.endsWith("docs.machine-spec.v1.json"));
  assert.ok(artifactPath);

  const raw = await readFile(artifactPath, "utf8");
  assert.doesNotThrow(() => JSON.parse(raw), "machine-spec output must be valid JSON");
});

test("extractor handles interface with nested object types", async () => {
  const tmpDir = await mkdtemp(path.join(os.tmpdir(), "docs-nested-"));
  const componentsDir = path.resolve(tmpDir, "src", "components");
  await mkdir(componentsDir, { recursive: true });

  await writeFile(path.resolve(componentsDir, "Complex.tsx"), `
export interface ComplexProps {
  label: string;
  style?: { color: string; fontSize: number };
  onChange?: (event: { target: { value: string } }) => void;
  disabled?: boolean;
}

export function Complex({ label, style, onChange, disabled = false }: ComplexProps) {
  return <div style={style}>{label}</div>;
}
`, "utf8");

  const outDir = await mkdtemp(path.join(os.tmpdir(), "docs-nested-out-"));
  const result = await runDocs(
    [
      "generate",
      "--project-root",
      tmpDir,
      "--target",
      "machine",
      "--out",
      outDir,
      "--format",
      "json"
    ],
    { now: () => new Date("2026-03-15T00:00:00.000Z") }
  );

  assert.equal(result.exitCode, 0);
  const artifactPath = result.envelope.artifacts.find((a) => a.endsWith("docs.machine-spec.v1.json"));
  assert.ok(artifactPath);
  const spec = JSON.parse(await readFile(artifactPath, "utf8")) as {
    components: Array<{
      name: string;
      props: Array<{ name: string; type: string; required: boolean }>;
    }>;
  };
  const complex = spec.components.find((c) => c.name === "Complex");
  assert.ok(complex);
  assert.equal(complex.props.length, 4); // label, style, onChange, disabled
  const styleProp = complex.props.find((p) => p.name === "style");
  assert.ok(styleProp);
  assert.ok(styleProp.type.includes("color")); // nested type preserved
});

test("extractor handles type alias props", async () => {
  const tmpDir = await mkdtemp(path.join(os.tmpdir(), "docs-type-alias-"));
  const componentsDir = path.resolve(tmpDir, "src", "components");
  await mkdir(componentsDir, { recursive: true });

  await writeFile(path.resolve(componentsDir, "Tag.tsx"), `
export type TagProps = {
  label: string;
  color?: "red" | "blue" | "green";
  removable?: boolean;
};

export const Tag = ({ label, color = "blue", removable = false }: TagProps) => {
  return <span className={color}>{label}</span>;
};
`, "utf8");

  const outDir = await mkdtemp(path.join(os.tmpdir(), "docs-type-alias-out-"));
  const result = await runDocs(
    [
      "generate",
      "--project-root",
      tmpDir,
      "--target",
      "machine",
      "--out",
      outDir,
      "--format",
      "json"
    ],
    { now: () => new Date("2026-03-15T00:00:00.000Z") }
  );

  assert.equal(result.exitCode, 0);
  const artifactPath = result.envelope.artifacts.find((a) => a.endsWith("docs.machine-spec.v1.json"));
  assert.ok(artifactPath);
  const spec = JSON.parse(await readFile(artifactPath, "utf8")) as {
    components: Array<{
      name: string;
      props: Array<{ name: string; type: string; required: boolean }>;
    }>;
  };
  const tag = spec.components.find((c) => c.name === "Tag");
  assert.ok(tag);
  assert.equal(tag.props.length, 3); // label, color, removable
});

test("runDocs returns success with warning when no components found", async () => {
  const projectRoot = await mkdtemp(path.join(os.tmpdir(), "docs-int-empty-project-"));
  const outDir = await mkdtemp(path.join(os.tmpdir(), "docs-int-empty-out-"));

  const result = await runDocs(
    [
      "generate",
      "--project-root",
      projectRoot,
      "--out",
      outDir,
      "--target",
      "machine"
    ],
    { now: () => new Date("2026-03-15T00:00:00.000Z") }
  );

  assert.equal(result.exitCode, 0);
  assert.equal(result.envelope.status, "success");
  assert.ok(
    result.envelope.warnings.some((w) => w.message.includes("No components found")),
    "expected warning about no components"
  );
});
