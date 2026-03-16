import { readFile, writeFile, mkdir } from "node:fs/promises";
import path from "node:path";
import type { TokenEntry } from "./types.js";

/**
 * Read a JSON token file and return its parsed contents.
 */
export async function readTokenFile(
  filePath: string
): Promise<Record<string, unknown>> {
  const raw = await readFile(filePath, "utf8");
  return JSON.parse(raw) as Record<string, unknown>;
}

/**
 * Write a JSON token file with pretty formatting.
 */
export async function writeTokenFile(
  filePath: string,
  data: Record<string, unknown>
): Promise<void> {
  await mkdir(path.dirname(filePath), { recursive: true });
  await writeFile(filePath, `${JSON.stringify(data, null, 2)}\n`, "utf8");
}

/**
 * Build a Style Dictionary entry from a TokenEntry.
 */
export function buildStyleDictionaryEntry(
  token: TokenEntry
): Record<string, unknown> {
  const entry: Record<string, unknown> = {
    value: token.value.raw,
    type: token.category,
    description: token.description ?? "",
    $extensions: {
      tier: token.tier,
      category: token.category
    }
  };

  if (token.references) {
    (entry.$extensions as Record<string, unknown>).references = token.references;
  }

  return entry;
}

/**
 * Nest tokens into a hierarchical object by their dot-separated name.
 * For example, "color.primary.500" becomes { color: { primary: { "500": { value, ... } } } }.
 */
export function nestByPath(
  tokens: TokenEntry[]
): Record<string, unknown> {
  const root: Record<string, unknown> = {};

  for (const token of tokens) {
    const parts = token.name.split(".");
    let current = root;

    for (let i = 0; i < parts.length - 1; i++) {
      const part = parts[i]!;
      if (!(part in current) || typeof current[part] !== "object" || current[part] === null) {
        current[part] = {};
      }
      current = current[part] as Record<string, unknown>;
    }

    const leaf = parts[parts.length - 1]!;
    current[leaf] = buildStyleDictionaryEntry(token);
  }

  return root;
}
