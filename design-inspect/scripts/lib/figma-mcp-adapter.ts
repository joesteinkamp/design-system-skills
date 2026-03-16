import { readFile } from "node:fs/promises";
import type { CanonicalNode, SkillWarning } from "./types.js";

export interface McpInvoker {
  callTool(toolName: string, args: Record<string, unknown>): Promise<unknown>;
}

export interface ParsedFigmaSource {
  fileKey: string;
  nodeId: string;
}

export interface FigmaReadResult {
  parsed: ParsedFigmaSource;
  designContexts: unknown[];
  metadata?: unknown;
  variables?: unknown;
  screenshot?: unknown;
  nodes: CanonicalNode[];
}

interface ParsedNodeMetadata {
  id: string;
  name: string;
  type: string;
  parentId?: string;
  componentId?: string;
}

const DEFAULT_MAX_TARGETED_CONTEXT_CALLS = 12;

export class FigmaMcpAdapter {
  private readonly maxTargetedContextCalls: number;

  public constructor(
    private readonly invoker: McpInvoker,
    options?: { maxTargetedContextCalls?: number }
  ) {
    this.maxTargetedContextCalls =
      options?.maxTargetedContextCalls ?? DEFAULT_MAX_TARGETED_CONTEXT_CALLS;
  }

  public async preflight(): Promise<{ ok: boolean; warnings: SkillWarning[] }> {
    try {
      await this.invoker.callTool("whoami", {});
      return { ok: true, warnings: [] };
    } catch (error) {
      return {
        ok: false,
        warnings: [
          {
            severity: "error",
            message: `Figma MCP preflight failed: ${formatError(error)}`
          }
        ]
      };
    }
  }

  public async inspect(source: string): Promise<FigmaReadResult> {
    const parsed = parseFigmaSource(source);
    const designContexts: unknown[] = [];
    const metadataResponses: unknown[] = [];
    const visitedTargetNodeIds = new Set<string>();
    const contextQueue: string[] = [];
    let targetedContextCalls = 0;

    const rootContext = await this.invoker.callTool("get_design_context", {
      fileKey: parsed.fileKey,
      nodeId: parsed.nodeId
    });
    designContexts.push(rootContext);

    if (isTruncatedResult(rootContext)) {
      const rootMetadata = await this.invoker.callTool("get_metadata", {
        fileKey: parsed.fileKey,
        nodeId: parsed.nodeId
      });
      metadataResponses.push(rootMetadata);

      const rootChildIds = extractDirectChildNodeIdsFromMetadata(
        rootMetadata,
        parsed.nodeId
      ).filter((id) => id !== parsed.nodeId);
      enqueueUniqueNodeIds(contextQueue, rootChildIds);
    }

    while (
      contextQueue.length > 0 &&
      targetedContextCalls < this.maxTargetedContextCalls
    ) {
      const targetNodeId = contextQueue.shift();
      if (!targetNodeId || visitedTargetNodeIds.has(targetNodeId)) {
        continue;
      }
      visitedTargetNodeIds.add(targetNodeId);

      const childContext = await this.invoker.callTool("get_design_context", {
        fileKey: parsed.fileKey,
        nodeId: targetNodeId
      });
      designContexts.push(childContext);
      targetedContextCalls += 1;

      if (isTruncatedResult(childContext)) {
        const childMetadata = await this.invoker.callTool("get_metadata", {
          fileKey: parsed.fileKey,
          nodeId: targetNodeId
        });
        metadataResponses.push(childMetadata);

        const childIds = extractDirectChildNodeIdsFromMetadata(
          childMetadata,
          targetNodeId
        ).filter((id) => !visitedTargetNodeIds.has(id) && id !== targetNodeId);
        enqueueUniqueNodeIds(contextQueue, childIds);
      }
    }

    const variables = await this.invoker.callTool("get_variable_defs", {
      fileKey: parsed.fileKey,
      nodeId: parsed.nodeId
    });
    const screenshot = await this.invoker.callTool("get_screenshot", {
      fileKey: parsed.fileKey,
      nodeId: parsed.nodeId
    });

    const nodes = buildCanonicalNodes(parsed, metadataResponses, designContexts);
    return {
      parsed,
      designContexts,
      metadata: metadataResponses.length > 0 ? metadataResponses : undefined,
      variables,
      screenshot,
      nodes
    };
  }
}

export function parseFigmaSource(source: string): ParsedFigmaSource {
  const trimmed = source.trim();
  if (!trimmed) {
    throw new Error("Missing Figma source.");
  }

  if (trimmed.startsWith("http://") || trimmed.startsWith("https://")) {
    const url = new URL(trimmed);
    const pathParts = url.pathname.split("/").filter(Boolean);
    const designIdx = pathParts.findIndex((part) => part === "design");
    const makeIdx = pathParts.findIndex((part) => part === "make");
    const fileKeyIdx = designIdx >= 0 ? designIdx + 1 : makeIdx >= 0 ? makeIdx + 1 : -1;
    if (fileKeyIdx < 0 || !pathParts[fileKeyIdx]) {
      throw new Error("Unable to parse file key from Figma URL.");
    }

    const rawNodeId = url.searchParams.get("node-id");
    if (!rawNodeId) {
      throw new Error("Figma URL is missing node-id.");
    }

    return {
      fileKey: pathParts[fileKeyIdx],
      nodeId: normalizeNodeId(rawNodeId)
    };
  }

  const pairMatch = trimmed.match(/^([A-Za-z0-9]+)[/:]([0-9]+[:\-][0-9]+)$/);
  if (pairMatch?.[1] && pairMatch[2]) {
    return {
      fileKey: pairMatch[1],
      nodeId: normalizeNodeId(pairMatch[2])
    };
  }

  throw new Error(
    "Unsupported source format. Provide a Figma URL with node-id or fileKey/nodeId."
  );
}

export function isLikelyFigmaSource(source: string): boolean {
  const lowered = source.toLowerCase();
  return (
    lowered.includes("figma.com/design/") ||
    lowered.includes("figma.com/make/") ||
    /^[A-Za-z0-9]+[/:][0-9]+[:\-][0-9]+$/.test(source.trim())
  );
}

export async function createFixtureInvoker(
  fixturePath: string
): Promise<McpInvoker> {
  const raw = await readFile(fixturePath, "utf8");
  const fixture = JSON.parse(raw) as Record<string, unknown>;
  const callCountByTool = new Map<string, number>();

  return {
    async callTool(toolName: string): Promise<unknown> {
      const count = callCountByTool.get(toolName) ?? 0;
      callCountByTool.set(toolName, count + 1);

      const entry = fixture[toolName];
      if (Array.isArray(entry)) {
        return entry[Math.min(count, entry.length - 1)];
      }
      if (entry !== undefined) {
        return entry;
      }
      throw new Error(`Fixture does not define response for tool: ${toolName}`);
    }
  };
}

function normalizeNodeId(rawNodeId: string): string {
  return rawNodeId.replace("-", ":");
}

function isTruncatedResult(value: unknown): boolean {
  if (typeof value === "object" && value !== null) {
    const maybeRecord = value as Record<string, unknown>;
    if (maybeRecord.truncated === true) {
      return true;
    }
    if (maybeRecord.code && typeof maybeRecord.code === "string") {
      return maybeRecord.code.toLowerCase().includes("truncated");
    }
  }

  if (typeof value === "string") {
    const lowered = value.toLowerCase();
    return lowered.includes("truncated") || lowered.includes("too large");
  }
  return false;
}

function extractDirectChildNodeIdsFromMetadata(
  metadata: unknown,
  parentNodeId: string
): string[] {
  const parsedNodes = parseNodesFromXml(metadata);
  const directChildIds = parsedNodes
    .filter((node) => node.parentId === parentNodeId)
    .map((node) => node.id);

  if (directChildIds.length > 0) {
    return [...new Set(directChildIds)];
  }

  return [
    ...new Set(
      parsedNodes
        .map((node) => node.id)
        .filter((nodeId) => nodeId !== parentNodeId)
    )
  ];
}

function buildCanonicalNodes(
  parsed: ParsedFigmaSource,
  metadataResponses: unknown[],
  designContexts: unknown[]
): CanonicalNode[] {
  const metadataNodes = parseNodesFromXml(
    metadataResponses.map((entry) => stringifyUnknown(entry)).join("\n")
  );
  const contextNodes = parseNodesFromXml(
    designContexts.map((entry) => stringifyUnknown(entry)).join("\n")
  );
  const parsedNodes = mergeParsedNodeSets(metadataNodes, contextNodes);

  if (parsedNodes.length > 0) {
    const byId = new Map<string, CanonicalNode>();
    for (const entry of parsedNodes) {
      const isInstance = entry.type.toUpperCase() === "INSTANCE";
      const existing = byId.get(entry.id);
      if (!existing) {
        const next: CanonicalNode = {
          id: entry.id,
          name: entry.name || entry.id,
          type: entry.type || "UNKNOWN",
          parentId: entry.parentId,
          children: []
        };
        if (isInstance || entry.componentId) {
          next.componentHint = {
            id: entry.componentId,
            name: entry.name
          };
        }
        byId.set(entry.id, next);
      } else {
        if ((!existing.name || existing.name === existing.id) && entry.name) {
          existing.name = entry.name;
        }
        if (existing.type === "UNKNOWN" && entry.type) {
          existing.type = entry.type;
        }
        if (!existing.parentId && entry.parentId) {
          existing.parentId = entry.parentId;
        }
        if ((isInstance || entry.componentId) && !existing.componentHint) {
          existing.componentHint = {
            id: entry.componentId,
            name: entry.name
          };
        } else if (existing.componentHint) {
          if (!existing.componentHint.id && entry.componentId) {
            existing.componentHint.id = entry.componentId;
          }
          if (!existing.componentHint.name && entry.name) {
            existing.componentHint.name = entry.name;
          }
        }
      }
    }

    for (const node of byId.values()) {
      if (node.parentId && byId.has(node.parentId)) {
        const parent = byId.get(node.parentId);
        if (parent && !parent.children.includes(node.id)) {
          parent.children.push(node.id);
        }
      }
    }
    return [...byId.values()];
  }

  const fallbackRoot: CanonicalNode = {
    id: parsed.nodeId,
    name: inferNodeNameFromContexts(designContexts) ?? parsed.nodeId,
    type: "UNKNOWN",
    children: []
  };
  return [fallbackRoot];
}

function enqueueUniqueNodeIds(queue: string[], nodeIds: string[]): void {
  for (const nodeId of nodeIds) {
    if (!queue.includes(nodeId)) {
      queue.push(nodeId);
    }
  }
}

function mergeParsedNodeSets(
  left: ParsedNodeMetadata[],
  right: ParsedNodeMetadata[]
): ParsedNodeMetadata[] {
  const merged = new Map<string, ParsedNodeMetadata>();
  for (const entry of [...left, ...right]) {
    const existing = merged.get(entry.id);
    if (!existing) {
      merged.set(entry.id, { ...entry });
      continue;
    }
    if (!existing.name && entry.name) {
      existing.name = entry.name;
    }
    if ((!existing.type || existing.type === "UNKNOWN") && entry.type) {
      existing.type = entry.type;
    }
    if (!existing.parentId && entry.parentId) {
      existing.parentId = entry.parentId;
    }
    if (!existing.componentId && entry.componentId) {
      existing.componentId = entry.componentId;
    }
  }
  return [...merged.values()];
}

function parseNodesFromXml(input: unknown): ParsedNodeMetadata[] {
  const raw = stringifyUnknown(input);
  if (!raw) {
    return [];
  }

  const nodesById = new Map<string, ParsedNodeMetadata>();
  const stack: Array<{ tag: string; id?: string }> = [];
  const tokenRegex = /<\/?([a-zA-Z][a-zA-Z0-9_-]*)([^>]*)>/g;
  let token: RegExpExecArray | null;

  while ((token = tokenRegex.exec(raw))) {
    const fullMatch = token[0] ?? "";
    const tagName = (token[1] ?? "").toLowerCase();
    const attrText = token[2] ?? "";
    const isClosing = fullMatch.startsWith("</");
    const isSelfClosing = fullMatch.endsWith("/>");

    if (isClosing) {
      popToTag(stack, tagName);
      continue;
    }

    const attrs = parseXmlAttributes(attrText);
    const rawId = attrs.id ?? attrs["node-id"];
    const id = rawId ? normalizeNodeId(rawId) : undefined;
    const parentId = findParentId(stack);
    if (id) {
      const existing = nodesById.get(id);
      const type = attrs.type ?? tagName.toUpperCase();
      const componentId = attrs.componentId ?? attrs["component-id"];
      if (!existing) {
        nodesById.set(id, {
          id,
          name: attrs.name ?? id,
          type,
          parentId,
          componentId
        });
      } else {
        if (!existing.parentId && parentId) {
          existing.parentId = parentId;
        }
        if (!existing.name && attrs.name) {
          existing.name = attrs.name;
        }
        if (!existing.componentId && componentId) {
          existing.componentId = componentId;
        }
      }
    }

    if (!isSelfClosing) {
      stack.push({ tag: tagName, id });
    }
  }

  return [...nodesById.values()];
}

function findParentId(stack: Array<{ tag: string; id?: string }>): string | undefined {
  for (let i = stack.length - 1; i >= 0; i -= 1) {
    const id = stack[i]?.id;
    if (id) {
      return id;
    }
  }
  return undefined;
}

function popToTag(stack: Array<{ tag: string; id?: string }>, tagName: string): void {
  for (let i = stack.length - 1; i >= 0; i -= 1) {
    const frame = stack[i];
    if (frame?.tag === tagName) {
      stack.splice(i, 1);
      return;
    }
  }
}

function parseXmlAttributes(input: string): Record<string, string> {
  const attrs: Record<string, string> = {};
  const attrRegex = /([a-zA-Z_:\-]+)=["']([^"']*)["']/g;
  let match: RegExpExecArray | null;
  while ((match = attrRegex.exec(input))) {
    const key = match[1];
    const value = match[2];
    if (key) {
      attrs[key] = value ?? "";
    }
  }
  return attrs;
}

function inferNodeNameFromContexts(designContexts: unknown[]): string | undefined {
  for (const entry of designContexts) {
    if (typeof entry === "object" && entry !== null) {
      const maybeName = (entry as Record<string, unknown>).name;
      if (typeof maybeName === "string" && maybeName.length > 0) {
        return maybeName;
      }
    }
  }
  return undefined;
}

function stringifyUnknown(value: unknown): string {
  if (typeof value === "string") {
    return value;
  }
  if (value === undefined || value === null) {
    return "";
  }
  try {
    return JSON.stringify(value);
  } catch {
    return "";
  }
}

function formatError(error: unknown): string {
  if (error instanceof Error) {
    return error.message;
  }
  return String(error);
}
