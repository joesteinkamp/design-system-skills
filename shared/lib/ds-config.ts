import { readFile } from "node:fs/promises";
import path from "node:path";

export interface DsComponentsConfig {
  directory: string;
  fileExtension: string;
  stylingLibrary: "cva" | "tailwind" | "css-modules" | "styled-components";
  propsConvention: string;
  testFramework: "vitest" | "jest";
  storybook: boolean;
  figmaCodeConnect: boolean;
}

export interface DsTokensConfig {
  directory: string;
  tiers: string[];
  categories: string[];
}

export interface DsConfig {
  components: DsComponentsConfig;
  tokens: DsTokensConfig;
}

const DEFAULT_CONFIG: DsConfig = {
  components: {
    directory: "src/components",
    fileExtension: ".tsx",
    stylingLibrary: "cva",
    propsConvention: "{Name}Props",
    testFramework: "vitest",
    storybook: true,
    figmaCodeConnect: true,
  },
  tokens: {
    directory: "tokens",
    tiers: ["primitive", "semantic", "component"],
    categories: ["color", "spacing", "typography", "elevation", "border", "motion"],
  },
};

/**
 * Load design system config from ds-config.json in the project root.
 * Merges with defaults — zero config = current behavior preserved.
 */
export async function loadDsConfig(projectRoot: string): Promise<DsConfig> {
  const configPath = path.resolve(projectRoot, "ds-config.json");
  try {
    const raw = await readFile(configPath, "utf8");
    const parsed = JSON.parse(raw) as Partial<DsConfig>;
    return {
      components: { ...DEFAULT_CONFIG.components, ...parsed.components },
      tokens: { ...DEFAULT_CONFIG.tokens, ...parsed.tokens },
    };
  } catch {
    return { ...DEFAULT_CONFIG, components: { ...DEFAULT_CONFIG.components }, tokens: { ...DEFAULT_CONFIG.tokens } };
  }
}

export { DEFAULT_CONFIG };
