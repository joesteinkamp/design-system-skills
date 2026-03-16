import test from "node:test";
import assert from "node:assert/strict";
import {
  FigmaMcpAdapter,
  type McpInvoker
} from "../scripts/lib/figma-mcp-adapter.js";

test("preflight returns warning when whoami fails", async () => {
  const invoker: McpInvoker = {
    async callTool(): Promise<unknown> {
      throw new Error("no auth");
    }
  };

  const adapter = new FigmaMcpAdapter(invoker);
  const result = await adapter.preflight();
  assert.equal(result.ok, false);
  assert.equal(result.warnings.length, 1);
  assert.equal(result.warnings[0]?.severity, "error");
});

test("inspect uses truncation fallback and preserves call order", async () => {
  const calls: string[] = [];
  let designContextCallCount = 0;

  const invoker: McpInvoker = {
    async callTool(toolName: string): Promise<unknown> {
      calls.push(toolName);
      if (toolName === "get_design_context") {
        designContextCallCount += 1;
        if (designContextCallCount === 1) {
          return { truncated: true, name: "Root" };
        }
        return { truncated: false, name: `Child${designContextCallCount}` };
      }
      if (toolName === "get_metadata") {
        return '<frame id="1:2" name="Root"><instance id="1:3" name="Child A" /><instance id="1:4" name="Child B" /></frame>';
      }
      if (toolName === "get_variable_defs") {
        return { variables: [] };
      }
      if (toolName === "get_screenshot") {
        return { url: "http://localhost/fake.png" };
      }
      if (toolName === "whoami") {
        return { user: "ok" };
      }
      throw new Error(`unexpected tool ${toolName}`);
    }
  };

  const adapter = new FigmaMcpAdapter(invoker);
  const result = await adapter.inspect(
    "https://www.figma.com/design/abc/Example?node-id=1-2"
  );

  assert.equal(result.parsed.fileKey, "abc");
  assert.equal(result.parsed.nodeId, "1:2");
  assert.deepEqual(calls.slice(0, 6), [
    "get_design_context",
    "get_metadata",
    "get_design_context",
    "get_design_context",
    "get_variable_defs",
    "get_screenshot"
  ]);
  assert.ok(result.nodes.length >= 2);
  const instanceNode = result.nodes.find((node) => node.id === "1:3");
  assert.equal(instanceNode?.parentId, "1:2");
  assert.equal(instanceNode?.componentHint?.name, "Child A");
});

test("inspect merges metadata and child design-context nodes", async () => {
  let designContextCallCount = 0;
  const invoker: McpInvoker = {
    async callTool(toolName: string): Promise<unknown> {
      if (toolName === "get_design_context") {
        designContextCallCount += 1;
        if (designContextCallCount === 1) {
          return "IMPORTANT: truncated";
        }
        if (designContextCallCount === 2) {
          return '<frame id="1:8" name="Panel"><instance id="1:9" name="Workflow Card" /></frame>';
        }
        return '<instance id="1:10" name="Navigation Item" />';
      }
      if (toolName === "get_metadata") {
        return '<frame id="1:2" name="Root"><frame id="1:8" name="Panel" /><frame id="1:11" name="Sidebar" /></frame>';
      }
      if (toolName === "get_variable_defs") {
        return {};
      }
      if (toolName === "get_screenshot") {
        return {};
      }
      if (toolName === "whoami") {
        return { user: "ok" };
      }
      throw new Error(`unexpected tool ${toolName}`);
    }
  };

  const adapter = new FigmaMcpAdapter(invoker);
  const result = await adapter.inspect(
    "https://www.figma.com/design/abc/Example?node-id=1-2"
  );

  const nested = result.nodes.find((node) => node.id === "1:9");
  const sibling = result.nodes.find((node) => node.id === "1:10");
  assert.ok(nested, "expected nested node from child design context");
  assert.ok(sibling, "expected sibling node from additional child context call");
  assert.equal(nested?.parentId, "1:8");
  assert.equal(nested?.componentHint?.name, "Workflow Card");
});

test("inspect recursively expands truncated child nodes", async () => {
  const calls: string[] = [];
  const invoker: McpInvoker = {
    async callTool(
      toolName: string,
      args: Record<string, unknown>
    ): Promise<unknown> {
      calls.push(`${toolName}:${String(args.nodeId ?? "root")}`);
      if (toolName === "get_design_context") {
        const nodeId = String(args.nodeId ?? "");
        if (nodeId === "1:2") {
          return "IMPORTANT: truncated";
        }
        if (nodeId === "1:8") {
          return "IMPORTANT: truncated";
        }
        if (nodeId === "1:9") {
          return '<instance id="1:9" name="Workflow Card" />';
        }
        return '<frame id="1:11" name="Sidebar" />';
      }
      if (toolName === "get_metadata") {
        const nodeId = String(args.nodeId ?? "");
        if (nodeId === "1:2") {
          return '<frame id="1:2" name="Root"><frame id="1:8" name="Panel" /></frame>';
        }
        if (nodeId === "1:8") {
          return '<frame id="1:8" name="Panel"><instance id="1:9" name="Workflow Card" /></frame>';
        }
        return "<frame />";
      }
      if (toolName === "get_variable_defs") {
        return {};
      }
      if (toolName === "get_screenshot") {
        return {};
      }
      if (toolName === "whoami") {
        return { user: "ok" };
      }
      throw new Error(`unexpected tool ${toolName}`);
    }
  };

  const adapter = new FigmaMcpAdapter(invoker);
  const result = await adapter.inspect(
    "https://www.figma.com/design/abc/Example?node-id=1-2"
  );

  const deepNode = result.nodes.find((node) => node.id === "1:9");
  assert.ok(deepNode, "expected deep node from recursive truncation expansion");
  assert.equal(deepNode?.componentHint?.name, "Workflow Card");
  assert.ok(
    calls.includes("get_metadata:1:8"),
    "expected recursive metadata read for truncated child"
  );
  assert.ok(
    calls.includes("get_design_context:1:9"),
    "expected recursive targeted context read for grandchild"
  );
});
