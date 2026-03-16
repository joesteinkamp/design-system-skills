import { readFile, readdir, access } from "node:fs/promises";
import path from "node:path";
import type { CoverageGap, ColorConversionCheck, SyncTarget } from "./types.js";

export async function readCodeTokens(
  projectRoot: string,
  tokenSource?: string,
  tokensDirectory: string = "tokens"
): Promise<Map<string, string>> {
  const tokensDir = tokenSource ?? path.resolve(projectRoot, tokensDirectory);
  const tokens = new Map<string, string>();

  let entries: string[];
  try {
    entries = await readdir(tokensDir);
  } catch {
    return tokens;
  }

  for (const entry of entries) {
    if (!entry.endsWith(".json")) {
      continue;
    }
    const filePath = path.resolve(tokensDir, entry);
    try {
      const raw = await readFile(filePath, "utf8");
      const parsed = JSON.parse(raw) as Record<string, unknown>;
      collectTokens(parsed, "", tokens);
    } catch {
      // skip malformed files
    }
  }

  return tokens;
}

function collectTokens(
  obj: Record<string, unknown>,
  prefix: string,
  tokens: Map<string, string>
): void {
  for (const [key, value] of Object.entries(obj)) {
    const fullPath = prefix ? `${prefix}.${key}` : key;

    if (typeof value === "string") {
      // Flat format: key -> string value
      tokens.set(fullPath, value);
    } else if (typeof value === "object" && value !== null && !Array.isArray(value)) {
      const record = value as Record<string, unknown>;
      if (typeof record.value === "string") {
        // Style Dictionary format: { value: "...", type: "..." }
        tokens.set(fullPath, record.value);
      } else {
        // Nested object, recurse
        collectTokens(record, fullPath, tokens);
      }
    }
  }
}

export async function readDesignVariables(
  target: SyncTarget,
  variablesPath?: string
): Promise<Map<string, string>> {
  const variables = new Map<string, string>();

  if (!variablesPath) {
    return variables;
  }

  try {
    const raw = await readFile(variablesPath, "utf8");
    const parsed = JSON.parse(raw) as Record<string, unknown>;
    for (const [key, value] of Object.entries(parsed)) {
      if (typeof value === "string") {
        variables.set(key, value);
      }
    }
  } catch {
    // return empty map on read failure
  }

  return variables;
}

export function computeCoverageGaps(
  codeTokens: Map<string, string>,
  designVars: Map<string, string>
): CoverageGap[] {
  const gaps: CoverageGap[] = [];
  const allKeys = new Set([...codeTokens.keys(), ...designVars.keys()]);

  for (const key of allKeys) {
    const inCode = codeTokens.has(key);
    const inDesign = designVars.has(key);

    if (inCode && inDesign) {
      continue;
    }

    gaps.push({
      token_name: key,
      present_in_code: inCode,
      present_in_design: inDesign,
      detail: inCode
        ? `Token "${key}" exists in code but missing from design variables.`
        : `Variable "${key}" exists in design but missing from code tokens.`
    });
  }

  return gaps;
}

export function validateColorConversions(
  codeTokens: Map<string, string>,
  designVars: Map<string, string>
): ColorConversionCheck[] {
  const checks: ColorConversionCheck[] = [];
  const hexPattern = /^#[0-9a-fA-F]{6}$/;
  const oklchPattern = /^oklch\(\s*[\d.]+\s+[\d.]+\s+[\d.]+(?:\s*\/\s*[\d.]+)?\s*\)$/;

  for (const [key, codeValue] of codeTokens) {
    const designValue = designVars.get(key);
    if (!designValue) {
      continue;
    }

    // Both hex
    if (hexPattern.test(codeValue) && hexPattern.test(designValue)) {
      const delta = computeHexDelta(codeValue, designValue);
      checks.push({
        token_name: key,
        code_value: codeValue,
        design_value: designValue,
        match: delta === 0,
        delta
      });
      continue;
    }

    // Both OKLCH
    if (oklchPattern.test(codeValue) && oklchPattern.test(designValue)) {
      const delta = computeOklchDelta(codeValue, designValue);
      checks.push({
        token_name: key,
        code_value: codeValue,
        design_value: designValue,
        match: delta < 0.001,
        delta
      });
      continue;
    }

    // Mixed formats (hex vs oklch or vice versa) — flag as mismatch
    if (
      (hexPattern.test(codeValue) && oklchPattern.test(designValue)) ||
      (oklchPattern.test(codeValue) && hexPattern.test(designValue))
    ) {
      checks.push({
        token_name: key,
        code_value: codeValue,
        design_value: designValue,
        match: false,
        delta: -1  // -1 indicates incomparable formats
      });
    }
  }

  return checks;
}

function computeHexDelta(hex1: string, hex2: string): number {
  const r1 = parseInt(hex1.slice(1, 3), 16);
  const g1 = parseInt(hex1.slice(3, 5), 16);
  const b1 = parseInt(hex1.slice(5, 7), 16);
  const r2 = parseInt(hex2.slice(1, 3), 16);
  const g2 = parseInt(hex2.slice(3, 5), 16);
  const b2 = parseInt(hex2.slice(5, 7), 16);
  return Math.abs(r1 - r2) + Math.abs(g1 - g2) + Math.abs(b1 - b2);
}

function computeOklchDelta(oklch1: string, oklch2: string): number {
  const parse = (s: string): [number, number, number] => {
    const match = s.match(/oklch\(\s*([\d.]+)\s+([\d.]+)\s+([\d.]+)/);
    if (!match) return [0, 0, 0];
    return [Number(match[1]), Number(match[2]), Number(match[3])];
  };
  const [l1, c1, h1] = parse(oklch1);
  const [l2, c2, h2] = parse(oklch2);
  // Euclidean distance in OKLCH space (hue normalized to 0-1 range)
  return Math.sqrt(
    (l1 - l2) ** 2 +
    (c1 - c2) ** 2 +
    ((h1 - h2) / 360) ** 2
  );
}

export async function detectTarget(projectRoot: string): Promise<SyncTarget> {
  const figmaConfig = path.resolve(projectRoot, ".figmarc");
  const pencilConfig = path.resolve(projectRoot, ".pencilrc");

  try {
    await access(figmaConfig);
    return "figma";
  } catch {
    // not found
  }

  try {
    await access(pencilConfig);
    return "pen";
  } catch {
    // not found
  }

  return "auto";
}
