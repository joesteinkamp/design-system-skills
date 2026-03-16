import { readdir, readFile, stat } from "node:fs/promises";
import path from "node:path";
import type { ComponentSpec, PropDefinition, VariantInfo } from "./types.js";

export async function extractComponentSpecs(
  projectRoot: string,
  componentNames?: string[],
  options?: { componentDirectory?: string; fileExtension?: string; propsConvention?: string }
): Promise<ComponentSpec[]> {
  const compDir = options?.componentDirectory ?? "src/components";
  const ext = options?.fileExtension ?? ".tsx";
  const componentDirs = [
    path.resolve(projectRoot, compDir),
    path.resolve(projectRoot, "components")
  ];

  const tsxFiles: string[] = [];
  for (const dir of componentDirs) {
    const files = await collectTsxFiles(dir, ext);
    tsxFiles.push(...files);
  }

  const specs: ComponentSpec[] = [];
  for (const filePath of tsxFiles) {
    const content = await readFile(filePath, "utf8");
    const fileSpecs = extractFromFile(content, filePath);
    specs.push(...fileSpecs);
  }

  if (componentNames && componentNames.length > 0) {
    const nameSet = new Set(componentNames);
    return specs.filter((spec) => nameSet.has(spec.name));
  }

  return specs;
}

async function collectTsxFiles(dir: string, ext: string = ".tsx"): Promise<string[]> {
  try {
    const info = await stat(dir);
    if (!info.isDirectory()) {
      return [];
    }
  } catch {
    return [];
  }

  const results: string[] = [];
  const entries = await readdir(dir, { withFileTypes: true });
  for (const entry of entries) {
    const fullPath = path.join(dir, entry.name);
    if (entry.isDirectory()) {
      const nested = await collectTsxFiles(fullPath, ext);
      results.push(...nested);
    } else if (entry.isFile() && entry.name.endsWith(ext)) {
      results.push(fullPath);
    }
  }
  return results;
}

function extractFromFile(content: string, filePath: string): ComponentSpec[] {
  const specs: ComponentSpec[] = [];

  const exportPattern = /export\s+(?:function|const)\s+([A-Z][A-Za-z0-9]*)/g;
  let match: RegExpExecArray | null;
  while ((match = exportPattern.exec(content)) !== null) {
    const componentName = match[1]!;
    const interfaceName = `${componentName}Props`;
    const props = extractPropsFromInterface(content, interfaceName);
    const variants = extractVariantsFromCva(content);

    specs.push({
      name: componentName,
      file_path: filePath,
      props,
      variants
    });
  }

  return specs;
}

export function extractPropsFromInterface(
  content: string,
  interfaceName: string
): PropDefinition[] {
  const escaped = interfaceName.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
  const startPattern = new RegExp(
    `(?:export\\s+)?interface\\s+${escaped}(?:\\s+extends\\s+[^{]+)?\\s*\\{`,
    "s"
  );
  const startMatch = startPattern.exec(content);
  if (!startMatch) {
    // Fallback: try type alias syntax: type XProps = { ... }
    return extractPropsFromTypeAlias(content, interfaceName);
  }

  // Use brace counting to find the matching closing brace
  const bodyStart = startMatch.index + startMatch[0].length;
  let depth = 1;
  let i = bodyStart;
  while (i < content.length && depth > 0) {
    if (content[i] === "{") depth++;
    else if (content[i] === "}") depth--;
    i++;
  }

  const body = content.slice(bodyStart, i - 1);
  const props: PropDefinition[] = [];

  // Split by top-level semicolons and newlines, tracking brace depth
  const lines = splitTopLevelProps(body);

  for (const line of lines) {
    const trimmed = line.trim();
    if (!trimmed || trimmed.startsWith("//") || trimmed.startsWith("/*")) {
      continue;
    }

    const propMatch = /^(\w+)(\??)\s*:\s*(.+)$/.exec(trimmed);
    if (propMatch) {
      const name = propMatch[1]!;
      const optional = propMatch[2] === "?";
      const rawType = propMatch[3]!.replace(/;\s*$/, "").trim();

      const defaultMatch = findDefaultValue(content, name);

      props.push({
        name,
        type: rawType,
        required: !optional,
        ...(defaultMatch !== undefined ? { default_value: defaultMatch } : {})
      });
    }
  }

  return props;
}

/**
 * Split interface body into individual property declarations,
 * respecting nested braces so that object types don't cause splits.
 */
function splitTopLevelProps(body: string): string[] {
  const props: string[] = [];
  let current = "";
  let depth = 0;

  for (let i = 0; i < body.length; i++) {
    const ch = body[i]!;
    if (ch === "{" || ch === "(") {
      depth++;
      current += ch;
    } else if (ch === "}" || ch === ")") {
      depth--;
      current += ch;
    } else if (ch === "<" && /\w/.test(body[i - 1] || "")) {
      // Only count < as bracket opener when preceded by a word char (generic type)
      depth++;
      current += ch;
    } else if (ch === ">" && depth > 0 && body[i - 1] !== "=") {
      // Only count > as bracket closer when inside a bracket and not part of =>
      depth--;
      current += ch;
    } else if ((ch === ";" || ch === "\n") && depth === 0) {
      if (current.trim()) {
        props.push(current.trim());
      }
      current = "";
    } else {
      current += ch;
    }
  }

  if (current.trim()) {
    props.push(current.trim());
  }

  return props;
}

function extractPropsFromTypeAlias(
  content: string,
  typeName: string
): PropDefinition[] {
  const escaped = typeName.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
  const typePattern = new RegExp(
    `(?:export\\s+)?type\\s+${escaped}\\s*=\\s*\\{`,
    "s"
  );
  const typeMatch = typePattern.exec(content);
  if (!typeMatch) {
    return [];
  }

  const bodyStart = typeMatch.index + typeMatch[0].length;
  let depth = 1;
  let i = bodyStart;
  while (i < content.length && depth > 0) {
    if (content[i] === "{") depth++;
    else if (content[i] === "}") depth--;
    i++;
  }

  const body = content.slice(bodyStart, i - 1);
  const props: PropDefinition[] = [];
  const lines = splitTopLevelProps(body);

  for (const line of lines) {
    const trimmed = line.trim();
    if (!trimmed || trimmed.startsWith("//") || trimmed.startsWith("/*")) {
      continue;
    }

    const propMatch = /^(\w+)(\??)\s*:\s*(.+)$/.exec(trimmed);
    if (propMatch) {
      const name = propMatch[1]!;
      const optional = propMatch[2] === "?";
      const rawType = propMatch[3]!.replace(/;\s*$/, "").trim();
      const defaultMatch = findDefaultValue(content, name);

      props.push({
        name,
        type: rawType,
        required: !optional,
        ...(defaultMatch !== undefined ? { default_value: defaultMatch } : {})
      });
    }
  }

  return props;
}

function findDefaultValue(content: string, propName: string): string | undefined {
  const escaped = propName.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
  const pattern = new RegExp(`${escaped}\\s*=\\s*([^,}]+)`);
  const destructurePattern = new RegExp(
    `\\{[^}]*${escaped}\\s*=\\s*([^,}]+)[^}]*\\}\\s*:\\s*\\w+Props`,
    "s"
  );
  const match = destructurePattern.exec(content);
  if (match) {
    return match[1]!.trim().replace(/^["']|["']$/g, "");
  }

  return undefined;
}

export function extractVariantsFromCva(content: string): VariantInfo[] {
  const variantsStart = /variants\s*:\s*\{/.exec(content);
  if (!variantsStart) {
    return [];
  }

  const startIdx = variantsStart.index + variantsStart[0].length;
  let depth = 1;
  let i = startIdx;
  while (i < content.length && depth > 0) {
    if (content[i] === "{") depth++;
    else if (content[i] === "}") depth--;
    i++;
  }

  const variantsBlock = content.slice(startIdx, i - 1);
  const variants: VariantInfo[] = [];

  const variantPattern = /(\w+)\s*:\s*\{([^}]*)\}/g;
  let variantMatch: RegExpExecArray | null;
  while ((variantMatch = variantPattern.exec(variantsBlock)) !== null) {
    const name = variantMatch[1]!;
    const valuesBlock = variantMatch[2]!;

    const values: string[] = [];
    const keyPattern = /(\w+)\s*:/g;
    let keyMatch: RegExpExecArray | null;
    while ((keyMatch = keyPattern.exec(valuesBlock)) !== null) {
      values.push(keyMatch[1]!);
    }

    if (values.length > 0) {
      variants.push({ name, values });
    }
  }

  return variants;
}
