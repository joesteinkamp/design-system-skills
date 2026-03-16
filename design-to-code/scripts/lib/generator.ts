import type {
  ComponentMatch,
  DesignInspectManifest,
  DesignMapManifest,
  FallbackEvent,
  InspectNode,
  MappingEvent,
  NodeRenderPlan,
  RenderOutput,
  TokenDefinition
} from "./types.js";
import {
  guessComponentNameFromNode,
  resolveMUIComponentName,
  resolveDesignSystemComponentName,
  sanitizeComponentName,
  tokenToCssVar,
  type TokenSelections
} from "./resolvers.js";

interface BuildRenderOutputInput {
  inspectManifest: DesignInspectManifest;
  resolvedManifest: DesignMapManifest;
  dsLookup: Map<string, string>;
  dsPackage: string;
  tokens: TokenDefinition[];
  tokenSelections: TokenSelections;
  screenName: string;
}

interface NodeDecisionContext {
  decisionsByNode: Map<string, DesignMapManifest["decisions"][number]>;
  unresolvedRemainingByNode: Map<string, string>;
  componentByNode: Map<string, ComponentMatch>;
  humanOverrideNodeIds: Set<string>;
}

export function buildRenderOutput(input: BuildRenderOutputInput): RenderOutput {
  const nodesById = new Map(input.inspectManifest.nodes.map((node) => [node.id, node]));
  const rootNode =
    nodesById.get(input.inspectManifest.source.node_id) ??
    input.inspectManifest.nodes[0];

  if (!rootNode) {
    throw new Error("Inspect manifest has no nodes to generate from.");
  }

  const context = buildDecisionContext(input.inspectManifest, input.resolvedManifest);

  const mappingEvents: MappingEvent[] = [];
  const fallbackEvents: FallbackEvent[] = [];
  const plansByNodeId = new Map<string, NodeRenderPlan>();

  for (const node of input.inspectManifest.nodes) {
    const plan = buildNodeRenderPlan(node, input, context, fallbackEvents);
    plansByNodeId.set(node.id, plan);
    mappingEvents.push({
      node_id: plan.nodeId,
      path: plan.path,
      component_source: plan.source,
      detail: plan.detail
    });
  }

  for (const unresolved of input.inspectManifest.unresolved) {
    if (unresolved.kind === "token") {
      fallbackEvents.push({
        kind: "token-fallback",
        node_id: unresolved.node_id,
        detail: unresolved.reason
      });
    }
  }

  const code = renderCode({
    screenName: input.screenName,
    rootNode,
    nodesById,
    plansByNodeId,
    tokenSelections: input.tokenSelections,
    dsPackage: input.dsPackage
  });

  return {
    code,
    mappingEvents,
    fallbackEvents: dedupeFallbackEvents(fallbackEvents)
  };
}

function buildDecisionContext(
  inspectManifest: DesignInspectManifest,
  resolvedManifest: DesignMapManifest
): NodeDecisionContext {
  const decisionsByNode = new Map(
    resolvedManifest.decisions.map((decision) => [
      decision.unresolved_ref.node_id,
      decision
    ])
  );

  const unresolvedRemainingByNode = new Map(
    resolvedManifest.unresolved_remaining.map((entry) => [entry.node_id, entry.reason])
  );

  const componentByNode = new Map(
    inspectManifest.components.map((component) => [component.node_id, component])
  );

  const humanOverrideNodeIds = new Set(
    resolvedManifest.decisions
      .filter((decision) => decision.human_override_required)
      .map((decision) => decision.unresolved_ref.node_id)
  );

  return {
    decisionsByNode,
    unresolvedRemainingByNode,
    componentByNode,
    humanOverrideNodeIds
  };
}

function buildNodeRenderPlan(
  node: InspectNode,
  input: BuildRenderOutputInput,
  context: NodeDecisionContext,
  fallbackEvents: FallbackEvent[]
): NodeRenderPlan {
  const decision = context.decisionsByNode.get(node.id);
  const inspectComponent = context.componentByNode.get(node.id);
  const unresolvedReason = context.unresolvedRemainingByNode.get(node.id);

  const path = decision?.path ?? "implicit";

  const candidateName =
    decision?.recommended_component?.name ??
    inspectComponent?.name ??
    guessComponentNameFromNode(node);

  if (unresolvedReason) {
    fallbackEvents.push({
      kind: "unresolved-one-off",
      node_id: node.id,
      detail: unresolvedReason
    });
    return {
      nodeId: node.id,
      componentName: "OneOffBlock",
      source: "one-off",
      path,
      detail: "Unresolved node auto-routed to one-off output."
    };
  }

  if (context.humanOverrideNodeIds.has(node.id)) {
    fallbackEvents.push({
      kind: "human-override-one-off",
      node_id: node.id,
      detail: decision?.rationale ?? "Human override threshold triggered"
    });
    return {
      nodeId: node.id,
      componentName: "OneOffBlock",
      source: "one-off",
      path,
      detail: "Human-override-required node routed to one-off output."
    };
  }

  if (decision?.path === "create-component") {
    fallbackEvents.push({
      kind: "create-component-one-off",
      node_id: node.id,
      detail: "Rendered as one-off with promotion annotation for add-component workflow."
    });
    return {
      nodeId: node.id,
      componentName: "OneOffBlock",
      source: "one-off",
      path,
      detail: "Create-component recommendation rendered as one-off for v1."
    };
  }

  if (decision?.path === "one-off") {
    return {
      nodeId: node.id,
      componentName: "OneOffBlock",
      source: "one-off",
      path,
      detail: "Explicit one-off decision from design-map."
    };
  }

  const dsName = resolveDesignSystemComponentName(candidateName, input.dsLookup);
  if (dsName) {
    return {
      nodeId: node.id,
      componentName: sanitizeComponentName(dsName),
      source: "design-system",
      path,
      detail: `Resolved to design-system component ${dsName}.`,
      variant: decision?.recommended_component?.variant ?? inspectComponent?.variant
    };
  }

  const muiName = resolveMUIComponentName(candidateName);
  if (muiName) {
    fallbackEvents.push({
      kind: "component-fallback",
      node_id: node.id,
      detail: `Missing design-system match for ${candidateName}; used @mui/material ${muiName}.`
    });
    return {
      nodeId: node.id,
      componentName: muiName,
      source: "mui",
      path,
      detail: `Fallback to @mui/material ${muiName}.`,
      variant: decision?.recommended_component?.variant ?? inspectComponent?.variant
    };
  }

  fallbackEvents.push({
    kind: "component-fallback",
    node_id: node.id,
    detail: `No design-system or MUI match for ${candidateName}; rendered as tokenized one-off.`
  });

  return {
    nodeId: node.id,
    componentName: "OneOffBlock",
    source: "one-off",
    path,
    detail: "No available component mapping."
  };
}

function renderCode(input: {
  screenName: string;
  rootNode: InspectNode;
  nodesById: Map<string, InspectNode>;
  plansByNodeId: Map<string, NodeRenderPlan>;
  tokenSelections: TokenSelections;
  dsPackage: string;
}): string {
  const dsImports = new Set<string>();
  const muiImports = new Set<string>();
  let usesOneOff = false;

  for (const plan of input.plansByNodeId.values()) {
    if (plan.source === "design-system") {
      dsImports.add(plan.componentName);
    } else if (plan.source === "mui") {
      muiImports.add(plan.componentName);
    } else {
      usesOneOff = true;
    }
  }

  const lines: string[] = [];
  lines.push('import React from "react";');

  if (dsImports.size > 0) {
    lines.push(
      `import { ${[...dsImports].sort().join(", ")} } from "${input.dsPackage}";`
    );
  }

  if (muiImports.size > 0) {
    const imports = [...muiImports]
      .sort()
      .map((name) => `${name} as Mui${name}`)
      .join(", ");
    lines.push(`import { ${imports} } from "@mui/material";`);
  }

  lines.push("");
  lines.push(
    `const TOKEN_VARS = { spacing: "${input.tokenSelections.spacing}", color: "${input.tokenSelections.color}", typography: "${input.tokenSelections.typography}" } as const;`
  );
  lines.push("const tokenVar = (token: string): string => `var(--${token.replace(/[^a-zA-Z0-9-]+/g, \"-\")})`; ");
  lines.push(
    "const muiTokenSx = { p: tokenVar(TOKEN_VARS.spacing), color: tokenVar(TOKEN_VARS.color), fontSize: tokenVar(TOKEN_VARS.typography) } as const;"
  );
  lines.push("");

  if (usesOneOff) {
    lines.push("interface OneOffBlockProps {");
    lines.push("  nodeId: string;");
    lines.push("  label: string;");
    lines.push("}");
    lines.push("");
    lines.push("function OneOffBlock({ nodeId, label }: OneOffBlockProps): JSX.Element {");
    lines.push("  return (");
    lines.push("    <div");
    lines.push("      style={{ padding: tokenVar(TOKEN_VARS.spacing), color: tokenVar(TOKEN_VARS.color), fontSize: tokenVar(TOKEN_VARS.typography) }}");
    lines.push("      data-node-id={nodeId}");
    lines.push("      data-source=\"one-off\"");
    lines.push("    >");
    lines.push("      {label}");
    lines.push("    </div>");
    lines.push("  );");
    lines.push("}");
    lines.push("");
  }

  lines.push(`export function ${input.screenName}(): JSX.Element {`);
  lines.push("  return (");
  lines.push(renderNode(input.rootNode.id, input.nodesById, input.plansByNodeId, 2));
  lines.push("  );");
  lines.push("}");
  lines.push("");
  lines.push(`export default ${input.screenName};`);

  return `${lines.join("\n")}\n`;
}

function renderNode(
  nodeId: string,
  nodesById: Map<string, InspectNode>,
  plansByNodeId: Map<string, NodeRenderPlan>,
  indentLevel: number
): string {
  const indent = "  ".repeat(indentLevel);
  const node = nodesById.get(nodeId);
  const plan = plansByNodeId.get(nodeId);

  if (!node || !plan) {
    return `${indent}<></>`;
  }

  const children = node.children
    .filter((childId) => nodesById.has(childId))
    .map((childId) => renderNode(childId, nodesById, plansByNodeId, indentLevel + 1));

  if (plan.source === "one-off") {
    return `${indent}<OneOffBlock nodeId="${escapeString(node.id)}" label="${escapeString(node.name)}" />`;
  }

  const tagName =
    plan.source === "mui"
      ? `Mui${sanitizeComponentName(plan.componentName)}`
      : sanitizeComponentName(plan.componentName);

  if (children.length === 0) {
    const leafContent = node.type.toUpperCase() === "TEXT" ? escapeString(node.name) : "";
    if (plan.source === "mui") {
      if (leafContent) {
        return `${indent}<${tagName} sx={muiTokenSx}>${leafContent}</${tagName}>`;
      }
      return `${indent}<${tagName} sx={muiTokenSx} />`;
    }

    if (leafContent) {
      return `${indent}<${tagName}>${leafContent}</${tagName}>`;
    }
    return `${indent}<${tagName} />`;
  }

  const openTag = plan.source === "mui" ? `<${tagName} sx={muiTokenSx}>` : `<${tagName}>`;
  const closeTag = `</${tagName}>`;

  return [
    `${indent}${openTag}`,
    ...children,
    `${indent}${closeTag}`
  ].join("\n");
}

function dedupeFallbackEvents(events: FallbackEvent[]): FallbackEvent[] {
  const seen = new Set<string>();
  const deduped: FallbackEvent[] = [];

  for (const event of events) {
    const key = `${event.kind}:${event.node_id}:${event.detail}`;
    if (seen.has(key)) {
      continue;
    }
    seen.add(key);
    deduped.push(event);
  }

  return deduped;
}

function escapeString(value: string): string {
  return value.replace(/\\/g, "\\\\").replace(/\"/g, '\\"');
}

export function previewTokenVar(token: string): string {
  return tokenToCssVar(token);
}
