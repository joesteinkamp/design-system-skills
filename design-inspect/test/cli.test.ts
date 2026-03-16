import test from "node:test";
import assert from "node:assert/strict";
import { parseCliArgs, runInspect } from "../scripts/design-inspect.js";
import type { McpInvoker } from "../scripts/lib/figma-mcp-adapter.js";

test("parseCliArgs parses target auto and expected flags", () => {
  const parsed = parseCliArgs([
    "inspect",
    "https://www.figma.com/design/abc/Example?node-id=1-2",
    "--target",
    "auto",
    "--out",
    "/tmp/out",
    "--format",
    "both",
    "--learn",
    "off",
    "--learn-catalog",
    "/tmp/learned.json"
  ]);

  assert.equal(parsed.target, "auto");
  assert.equal(parsed.format, "both");
  assert.ok(parsed.outDir.endsWith("/tmp/out"));
  assert.equal(parsed.learn, false);
  assert.ok(parsed.learnCatalogPath.endsWith("/tmp/learned.json"));
});

test("runInspect returns structured failure envelope on preflight failure", async () => {
  const failingInvoker: McpInvoker = {
    async callTool(): Promise<unknown> {
      throw new Error("auth failed");
    }
  };

  const result = await runInspect(
    ["inspect", "https://www.figma.com/design/abc/Example?node-id=1-2", "--target", "auto"],
    { invoker: failingInvoker }
  );

  assert.equal(result.exitCode, 1);
  assert.equal(result.envelope.status, "failure");
  assert.equal(result.envelope.skill, "design-inspect");
  assert.ok(Array.isArray(result.envelope.warnings));
  assert.ok(Array.isArray(result.envelope.artifacts));
  assert.equal(result.envelope.artifacts.length, 0);
});
