import { mkdir, readFile, writeFile } from "node:fs/promises";
import path from "node:path";
import type { DecisionRecord, DesignMapCacheEntry, DesignMapCacheFile, SkillWarning } from "./types.js";

interface CacheStats {
  hits: number;
  writes: number;
  errors: string[];
}

export class CacheStore {
  private readonly entries = new Map<string, DesignMapCacheEntry>();
  private readonly stats: CacheStats = {
    hits: 0,
    writes: 0,
    errors: []
  };

  constructor(
    private readonly cachePath: string,
    private readonly enabled: boolean
  ) {}

  static async load(
    cachePath: string,
    warnings: SkillWarning[]
  ): Promise<CacheStore> {
    const resolvedPath = path.resolve(cachePath);
    const store = new CacheStore(resolvedPath, true);

    try {
      const raw = await readFile(resolvedPath, "utf8");
      const parsed = JSON.parse(raw) as Partial<DesignMapCacheFile>;
      if (parsed.schema_version !== "design-map.cache.v1") {
        store.stats.errors.push(
          `Unexpected cache schema at ${resolvedPath}; expected design-map.cache.v1.`
        );
      } else if (parsed.entries && typeof parsed.entries === "object") {
        for (const [key, value] of Object.entries(parsed.entries)) {
          if (isCacheEntry(value)) {
            store.entries.set(key, value);
          }
        }
      }
    } catch (error) {
      if (isFileMissing(error)) {
        return store;
      }
      const message = `Failed to read cache at ${resolvedPath}: ${formatError(error)}`;
      store.stats.errors.push(message);
      warnings.push({ severity: "warning", message });
    }

    return store;
  }

  get(key: string): DesignMapCacheEntry | undefined {
    const entry = this.entries.get(key);
    if (!entry) {
      return undefined;
    }
    this.stats.hits += 1;
    entry.last_used = new Date().toISOString();
    this.entries.set(key, entry);
    return entry;
  }

  set(key: string, decision: DecisionRecord, nowIso: string): void {
    this.entries.set(key, {
      path: decision.path,
      rationale: decision.rationale,
      confidence: decision.confidence,
      human_override_required: decision.human_override_required,
      guardrail_checks: decision.guardrail_checks,
      recommended_component: decision.recommended_component,
      component_spec: decision.component_spec,
      one_off_spec: decision.one_off_spec,
      last_used: nowIso
    });
    this.stats.writes += 1;
  }

  async save(warnings: SkillWarning[]): Promise<void> {
    if (!this.enabled) {
      return;
    }

    const directory = path.dirname(this.cachePath);
    await mkdir(directory, { recursive: true });

    const serialized: DesignMapCacheFile = {
      schema_version: "design-map.cache.v1",
      entries: Object.fromEntries(this.entries.entries())
    };

    try {
      await writeFile(
        this.cachePath,
        `${JSON.stringify(serialized, null, 2)}\n`,
        "utf8"
      );
    } catch (error) {
      const message = `Failed to write cache at ${this.cachePath}: ${formatError(error)}`;
      this.stats.errors.push(message);
      warnings.push({ severity: "warning", message });
    }
  }

  getSummary(): { path: string; enabled: boolean; hits: number; writes: number; errors: string[] } {
    return {
      path: this.cachePath,
      enabled: this.enabled,
      hits: this.stats.hits,
      writes: this.stats.writes,
      errors: [...this.stats.errors]
    };
  }
}

function isFileMissing(error: unknown): boolean {
  return (
    typeof error === "object" &&
    error !== null &&
    "code" in error &&
    (error as { code?: string }).code === "ENOENT"
  );
}

function isCacheEntry(value: unknown): value is DesignMapCacheEntry {
  if (typeof value !== "object" || value === null) {
    return false;
  }
  const record = value as Partial<DesignMapCacheEntry>;
  return (
    typeof record.path === "string" &&
    typeof record.rationale === "string" &&
    typeof record.confidence === "number" &&
    typeof record.human_override_required === "boolean" &&
    Array.isArray(record.guardrail_checks) &&
    typeof record.last_used === "string"
  );
}

function formatError(error: unknown): string {
  if (error instanceof Error) {
    return error.message;
  }
  return String(error);
}
