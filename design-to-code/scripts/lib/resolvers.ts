import type {
  ComponentDefinition,
  InspectNode,
  TokenDefinition
} from "./types.js";

const MUI_CANONICAL_MAP: Record<string, string> = {
  button: "Button",
  badge: "Chip",
  chip: "Chip",
  text: "Typography",
  typography: "Typography",
  label: "Typography",
  input: "TextField",
  textfield: "TextField",
  card: "Card",
  stack: "Stack",
  grid: "Grid",
  container: "Container",
  avatar: "Avatar",
  iconbutton: "IconButton",
  checkbox: "Checkbox",
  radio: "Radio",
  switch: "Switch",
  select: "Select",
  tabs: "Tabs",
  box: "Box"
};

export interface TokenSelections {
  spacing: string;
  color: string;
  typography: string;
}

export function normalizeComponentCatalog(raw: unknown): ComponentDefinition[] {
  const candidates = extractCollection(raw, ["components", "items"]);
  const normalized: ComponentDefinition[] = [];

  for (const entry of candidates) {
    if (typeof entry !== "object" || entry === null) {
      continue;
    }
    const record = entry as Record<string, unknown>;
    const name = asString(record.name) ?? asString(record.componentName);
    if (!name) {
      continue;
    }
    normalized.push({
      id: asString(record.id) ?? asString(record.componentId),
      name,
      aliases: asStringArray(record.aliases)
    });
  }

  return normalized;
}

export function normalizeTokenCatalog(raw: unknown): TokenDefinition[] {
  const candidates = extractCollection(raw, ["tokens", "items"]);
  const normalized: TokenDefinition[] = [];

  for (const entry of candidates) {
    if (typeof entry !== "object" || entry === null) {
      continue;
    }
    const record = entry as Record<string, unknown>;
    const name = asString(record.name) ?? asString(record.token);
    const category = asString(record.category) ?? "unknown";
    const value = asString(record.value);
    if (!name || !value) {
      continue;
    }
    normalized.push({
      name,
      category,
      value,
      aliases: asStringArray(record.aliases)
    });
  }

  return normalized;
}

export function buildDesignSystemComponentLookup(
  definitions: ComponentDefinition[]
): Map<string, string> {
  const lookup = new Map<string, string>();
  for (const definition of definitions) {
    lookup.set(canonicalKey(definition.name), definition.name);
    for (const alias of definition.aliases ?? []) {
      lookup.set(canonicalKey(alias), definition.name);
    }
  }
  return lookup;
}

export function resolveDesignSystemComponentName(
  candidate: string,
  lookup: Map<string, string>
): string | undefined {
  return lookup.get(canonicalKey(candidate));
}

export function resolveMUIComponentName(candidate: string): string | undefined {
  const canonical = canonicalKey(candidate).replace(/\s+/g, "");
  if (canonical in MUI_CANONICAL_MAP) {
    return MUI_CANONICAL_MAP[canonical];
  }

  const simple = candidate
    .trim()
    .replace(/[^A-Za-z0-9]+/g, " ")
    .split(/\s+/)
    .filter(Boolean)
    .at(-1)
    ?.toLowerCase();
  if (!simple) {
    return undefined;
  }

  return MUI_CANONICAL_MAP[simple];
}

export function sanitizeComponentName(value: string): string {
  const cleaned = value
    .replace(/[^A-Za-z0-9]+/g, " ")
    .trim()
    .split(/\s+/)
    .filter(Boolean)
    .map((part) => part[0]?.toUpperCase() + part.slice(1))
    .join("");

  if (!cleaned) {
    return "Box";
  }
  if (/^[0-9]/.test(cleaned)) {
    return `Component${cleaned}`;
  }
  return cleaned;
}

export function deriveScreenName(
  explicitName: string | undefined,
  rootNode: InspectNode | undefined
): string {
  const base = explicitName ?? rootNode?.name ?? "GeneratedDesign";
  const sanitized = sanitizeComponentName(base);
  if (sanitized.endsWith("Screen")) {
    return sanitized;
  }
  return `${sanitized}Screen`;
}

export function deriveDefaultEntryPath(screenName: string): string {
  return `src/generated/${toKebabCase(screenName)}.tsx`;
}

export function pickTokenSelections(tokens: TokenDefinition[]): TokenSelections {
  const byCategory = groupByCategory(tokens);
  return {
    spacing: byCategory.get("spacing")?.[0]?.name ?? "space.4",
    color: byCategory.get("color")?.[0]?.name ?? "color.text.primary",
    typography: byCategory.get("typography")?.[0]?.name ?? "type.body.md"
  };
}

export function tokenToCssVar(tokenName: string): string {
  return `var(--${tokenName.replace(/[^a-zA-Z0-9-]+/g, "-")})`;
}

export function guessComponentNameFromNode(node: InspectNode): string {
  const upperType = node.type.toUpperCase();
  if (upperType === "TEXT") {
    return "Text";
  }
  if (node.layout?.mode === "HORIZONTAL" || node.layout?.mode === "VERTICAL") {
    return "Stack";
  }
  if (upperType === "INSTANCE" || upperType === "COMPONENT") {
    return "Card";
  }
  if (node.children.length > 0) {
    return "Container";
  }
  return "Box";
}

function groupByCategory(tokens: TokenDefinition[]): Map<string, TokenDefinition[]> {
  const map = new Map<string, TokenDefinition[]>();
  for (const token of tokens) {
    const key = token.category.toLowerCase();
    const existing = map.get(key) ?? [];
    existing.push(token);
    map.set(key, existing);
  }
  return map;
}

function toKebabCase(value: string): string {
  return value
    .replace(/([a-z0-9])([A-Z])/g, "$1-$2")
    .replace(/[^a-zA-Z0-9]+/g, "-")
    .replace(/^-+|-+$/g, "")
    .toLowerCase();
}

function canonicalKey(value: string): string {
  return value
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, " ")
    .trim();
}

function extractCollection(raw: unknown, keys: string[]): unknown[] {
  if (Array.isArray(raw)) {
    return raw;
  }

  if (typeof raw !== "object" || raw === null) {
    return [];
  }

  const record = raw as Record<string, unknown>;
  for (const key of keys) {
    const candidate = record[key];
    if (Array.isArray(candidate)) {
      return candidate;
    }
  }

  return [];
}

function asString(value: unknown): string | undefined {
  return typeof value === "string" && value.length > 0 ? value : undefined;
}

function asStringArray(value: unknown): string[] | undefined {
  if (!Array.isArray(value)) {
    return undefined;
  }
  const strings = value.filter((entry): entry is string => typeof entry === "string");
  return strings.length > 0 ? strings : undefined;
}
