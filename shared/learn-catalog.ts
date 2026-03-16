import { mkdir, open, readFile, rename, rm, writeFile } from "node:fs/promises";
import path from "node:path";

export const LEARN_CATALOG_SCHEMA_VERSION = "design-learned.catalog.v1";
export const DEFAULT_LEARN_CATALOG_FILENAME = ".design-learned.catalog.v1.json";

export type LearnedKind = "component" | "token" | "layout";
export type LearnedStatus = "provisional" | "promoted";
export type LearnWriter = "inspect" | "map";

export interface MergeableComponentDefinition {
  id?: string;
  name: string;
  aliases?: string[];
  fingerprint?: {
    node_type?: string;
    layout_mode?: string;
    child_types?: string[];
    token_categories?: string[];
    text_roles?: string[];
  };
}

export interface MergeableTokenDefinition {
  name: string;
  category: string;
  value: string;
  aliases?: string[];
}

export interface LearnedCatalogEntry {
  entry_id: string;
  kind: LearnedKind;
  canonical_name: string;
  aliases: string[];
  profile?: Record<string, unknown>;
  status: LearnedStatus;
  confidence: number;
  source_stats: {
    seen_count: number;
    confidence_sum: number;
    average_confidence: number;
    inspect_writes: number;
    map_writes: number;
  };
  last_writer: LearnWriter;
  last_seen_at: string;
  promotion_context?: string;
}

export interface LearnedCatalog {
  schema_version: typeof LEARN_CATALOG_SCHEMA_VERSION;
  updated_at: string;
  entries: Record<string, LearnedCatalogEntry>;
}

export interface LearningWarningSink {
  severity: "error" | "warning" | "suggestion";
  message: string;
}

export interface LearnObservation {
  entry_id: string;
  kind: LearnedKind;
  canonical_name: string;
  aliases?: string[];
  profile?: Record<string, unknown>;
  confidence: number;
  force_promote?: boolean;
  allow_recurrence_promotion?: boolean;
  recurrence_min_seen?: number;
  recurrence_min_average_confidence?: number;
  guard_ok?: boolean;
  promotion_context?: string;
}

export interface UpsertLearnCatalogInput {
  path: string;
  writer: LearnWriter;
  observations: LearnObservation[];
  nowIso: string;
}

export interface UpsertLearnCatalogResult {
  changed: boolean;
  entriesChanged: number;
}

interface AcquireLockResult {
  lockPath: string;
  unlock: () => Promise<void>;
}

const DEFAULT_RECURRENCE_MIN_SEEN = 3;
const DEFAULT_RECURRENCE_MIN_AVERAGE_CONFIDENCE = 0.82;
const LOCK_RETRY_COUNT = 40;
const LOCK_RETRY_DELAY_MS = 50;

export function defaultLearnCatalogPath(cwd: string): string {
  return path.resolve(cwd, DEFAULT_LEARN_CATALOG_FILENAME);
}

export async function readLearnCatalog(
  catalogPath: string,
  warnings?: LearningWarningSink[]
): Promise<LearnedCatalog> {
  try {
    const raw = await readFile(catalogPath, "utf8");
    const parsed = JSON.parse(raw) as Partial<LearnedCatalog>;
    if (
      parsed.schema_version !== LEARN_CATALOG_SCHEMA_VERSION ||
      typeof parsed.updated_at !== "string" ||
      typeof parsed.entries !== "object" ||
      parsed.entries === null
    ) {
      warnings?.push({
        severity: "warning",
        message: `Invalid learned catalog schema at ${catalogPath}; starting fresh.`
      });
      return createEmptyCatalog(new Date().toISOString());
    }
    const entries: Record<string, LearnedCatalogEntry> = {};
    for (const [entryId, entry] of Object.entries(parsed.entries)) {
      const normalized = normalizeEntry(entryId, entry);
      if (normalized) {
        entries[entryId] = normalized;
      }
    }
    return {
      schema_version: LEARN_CATALOG_SCHEMA_VERSION,
      updated_at: parsed.updated_at,
      entries
    };
  } catch (error) {
    const maybeNode = error as NodeJS.ErrnoException;
    if (maybeNode?.code === "ENOENT") {
      return createEmptyCatalog(new Date().toISOString());
    }
    warnings?.push({
      severity: "warning",
      message: `Failed to read learned catalog at ${catalogPath}: ${formatError(error)}`
    });
    return createEmptyCatalog(new Date().toISOString());
  }
}

export async function upsertLearnCatalog(
  input: UpsertLearnCatalogInput
): Promise<UpsertLearnCatalogResult> {
  if (input.observations.length === 0) {
    return { changed: false, entriesChanged: 0 };
  }

  const lock = await acquireLock(input.path);
  try {
    const catalog = await readLearnCatalog(input.path);
    let entriesChanged = 0;

    for (const observation of input.observations) {
      const updated = upsertSingleObservation(catalog, observation, input.writer, input.nowIso);
      if (updated) {
        entriesChanged += 1;
      }
    }

    if (entriesChanged === 0) {
      return { changed: false, entriesChanged: 0 };
    }

    catalog.updated_at = input.nowIso;
    await writeCatalogAtomic(input.path, catalog);
    return { changed: true, entriesChanged };
  } finally {
    await lock.unlock();
  }
}

export function mergeComponentCatalogWithLearned(
  curated: MergeableComponentDefinition[],
  catalog: LearnedCatalog
): MergeableComponentDefinition[] {
  const merged: MergeableComponentDefinition[] = curated.map((entry) => ({
    ...entry,
    aliases: [...(entry.aliases ?? [])]
  }));
  const byName = new Map(
    merged.map((entry, index) => [normalizeText(entry.name), index])
  );

  for (const entry of Object.values(catalog.entries)) {
    if (entry.kind !== "component") {
      continue;
    }

    const targetIdx = byName.get(normalizeText(entry.canonical_name));
    const learnedFingerprint = extractComponentFingerprint(entry.profile);
    if (targetIdx !== undefined) {
      const target = merged[targetIdx];
      if (!target) {
        continue;
      }
      target.aliases = unionStrings(target.aliases ?? [], entry.aliases);
      if (!target.fingerprint && learnedFingerprint) {
        target.fingerprint = learnedFingerprint;
      }
      continue;
    }

    const next: MergeableComponentDefinition = {
      id: `learned:${entry.entry_id}`,
      name: entry.canonical_name
    };
    if (entry.aliases.length > 0) {
      next.aliases = [...entry.aliases];
    }
    if (learnedFingerprint) {
      next.fingerprint = learnedFingerprint;
    }
    byName.set(normalizeText(next.name), merged.push(next) - 1);
  }

  return merged;
}

export function mergeTokenCatalogWithLearned(
  curated: MergeableTokenDefinition[],
  catalog: LearnedCatalog
): MergeableTokenDefinition[] {
  const merged: MergeableTokenDefinition[] = curated.map((entry) => ({
    ...entry,
    aliases: [...(entry.aliases ?? [])]
  }));
  const byKey = new Map(
    merged.map((entry, index) => [tokenIdentity(entry.category, entry.name), index])
  );

  for (const entry of Object.values(catalog.entries)) {
    if (entry.kind !== "token") {
      continue;
    }

    const tokenProfile = entry.profile ?? {};
    const category = asString(tokenProfile.category) ?? "unknown";
    const value = asString(tokenProfile.value) ?? entry.canonical_name;
    const lookup = tokenIdentity(category, entry.canonical_name);
    const targetIdx = byKey.get(lookup);
    if (targetIdx !== undefined) {
      const target = merged[targetIdx];
      if (!target) {
        continue;
      }
      target.aliases = unionStrings(target.aliases ?? [], entry.aliases);
      continue;
    }

    const next: MergeableTokenDefinition = {
      name: entry.canonical_name,
      category,
      value
    };
    if (entry.aliases.length > 0) {
      next.aliases = [...entry.aliases];
    }
    byKey.set(lookup, merged.push(next) - 1);
  }

  return merged;
}

export function componentEntryId(input: {
  sourceComponentId?: string;
  canonicalName?: string;
  structureSignature?: string;
}): string {
  if (input.sourceComponentId) {
    return `component:${normalizeText(input.sourceComponentId)}`;
  }
  const namePart = normalizeText(input.canonicalName ?? "unknown-component");
  const structurePart = normalizeText(input.structureSignature ?? "unknown-structure");
  return `component:${namePart}:${structurePart}`;
}

export function tokenEntryId(
  category: string,
  canonicalNameOrValueSignature: string
): string {
  return `token:${normalizeText(category)}:${normalizeText(canonicalNameOrValueSignature)}`;
}

export function layoutEntryId(input: {
  structureSignature: string;
  layoutMode?: string;
  childTypes?: string[];
}): string {
  const mode = normalizeText(input.layoutMode ?? "none");
  const childTypes = (input.childTypes ?? []).map((value) => normalizeText(value)).join(",") || "none";
  return `layout:${normalizeText(input.structureSignature)}:${mode}:${childTypes}`;
}

function createEmptyCatalog(nowIso: string): LearnedCatalog {
  return {
    schema_version: LEARN_CATALOG_SCHEMA_VERSION,
    updated_at: nowIso,
    entries: {}
  };
}

function normalizeEntry(
  entryId: string,
  raw: unknown
): LearnedCatalogEntry | undefined {
  if (typeof raw !== "object" || raw === null) {
    return undefined;
  }
  const record = raw as Record<string, unknown>;
  const kind = asKind(record.kind);
  const canonicalName = asString(record.canonical_name);
  const status = asStatus(record.status);
  const confidence = clamp01(asNumber(record.confidence) ?? 0);
  const sourceStats = normalizeSourceStats(record.source_stats);
  const lastWriter = asWriter(record.last_writer);
  const lastSeenAt = asString(record.last_seen_at);
  if (!kind || !canonicalName || !status || !sourceStats || !lastWriter || !lastSeenAt) {
    return undefined;
  }

  const normalized: LearnedCatalogEntry = {
    entry_id: entryId,
    kind,
    canonical_name: canonicalName,
    aliases: asStringArray(record.aliases) ?? [],
    status,
    confidence,
    source_stats: sourceStats,
    last_writer: lastWriter,
    last_seen_at: lastSeenAt
  };

  if (typeof record.profile === "object" && record.profile !== null) {
    normalized.profile = record.profile as Record<string, unknown>;
  }
  const promotionContext = asString(record.promotion_context);
  if (promotionContext) {
    normalized.promotion_context = promotionContext;
  }
  return normalized;
}

function normalizeSourceStats(raw: unknown): LearnedCatalogEntry["source_stats"] | undefined {
  if (typeof raw !== "object" || raw === null) {
    return undefined;
  }
  const record = raw as Record<string, unknown>;
  const seen = asNumber(record.seen_count);
  const sum = asNumber(record.confidence_sum);
  const avg = asNumber(record.average_confidence);
  const inspectWrites = asNumber(record.inspect_writes);
  const mapWrites = asNumber(record.map_writes);
  if (
    seen === undefined ||
    sum === undefined ||
    avg === undefined ||
    inspectWrites === undefined ||
    mapWrites === undefined
  ) {
    return undefined;
  }
  return {
    seen_count: Math.max(0, Math.round(seen)),
    confidence_sum: Math.max(0, sum),
    average_confidence: clamp01(avg),
    inspect_writes: Math.max(0, Math.round(inspectWrites)),
    map_writes: Math.max(0, Math.round(mapWrites))
  };
}

function upsertSingleObservation(
  catalog: LearnedCatalog,
  observation: LearnObservation,
  writer: LearnWriter,
  nowIso: string
): boolean {
  const existing = catalog.entries[observation.entry_id];
  const confidence = clamp01(observation.confidence);

  if (!existing) {
    const initialSeen = 1;
    const initialSum = confidence;
    const initialAvg = clamp01(initialSum / initialSeen);
    const next: LearnedCatalogEntry = {
      entry_id: observation.entry_id,
      kind: observation.kind,
      canonical_name: observation.canonical_name,
      aliases: Array.from(new Set(observation.aliases ?? [])),
      profile: observation.profile ? { ...observation.profile } : undefined,
      status: "provisional",
      confidence: initialAvg,
      source_stats: {
        seen_count: initialSeen,
        confidence_sum: initialSum,
        average_confidence: initialAvg,
        inspect_writes: writer === "inspect" ? 1 : 0,
        map_writes: writer === "map" ? 1 : 0
      },
      last_writer: writer,
      last_seen_at: nowIso
    };
    maybePromoteEntry(next, observation, writer);
    catalog.entries[observation.entry_id] = stripUndefined(next);
    return true;
  }

  const nextSeen = existing.source_stats.seen_count + 1;
  const nextSum = existing.source_stats.confidence_sum + confidence;
  const nextAvg = clamp01(nextSum / nextSeen);
  const previousWriter = existing.last_writer;
  const mapIsAuthoritative = writer === "inspect" && previousWriter === "map";

  if (!mapIsAuthoritative) {
    existing.aliases = unionStrings(existing.aliases, observation.aliases ?? []);
  }
  existing.source_stats.seen_count = nextSeen;
  existing.source_stats.confidence_sum = nextSum;
  existing.source_stats.average_confidence = nextAvg;
  existing.source_stats.inspect_writes += writer === "inspect" ? 1 : 0;
  existing.source_stats.map_writes += writer === "map" ? 1 : 0;
  existing.confidence = nextAvg;
  existing.last_seen_at = nowIso;
  if (!mapIsAuthoritative) {
    existing.last_writer = writer;
  }

  if (!mapIsAuthoritative || existing.canonical_name.length === 0) {
    if (writer === "map" || previousWriter !== "map") {
      existing.canonical_name = observation.canonical_name;
    }
  }

  if (!mapIsAuthoritative && observation.profile) {
    if (writer === "map" || !existing.profile) {
      existing.profile = { ...observation.profile };
    }
  }

  maybePromoteEntry(existing, observation, writer);
  catalog.entries[observation.entry_id] = stripUndefined(existing);
  return true;
}

function maybePromoteEntry(
  entry: LearnedCatalogEntry,
  observation: LearnObservation,
  writer: LearnWriter
): void {
  if (entry.status === "promoted") {
    return;
  }

  const shouldForcePromote = observation.force_promote === true;
  const recurrenceSeen = observation.recurrence_min_seen ?? DEFAULT_RECURRENCE_MIN_SEEN;
  const recurrenceAvg =
    observation.recurrence_min_average_confidence ?? DEFAULT_RECURRENCE_MIN_AVERAGE_CONFIDENCE;
  const guardOk = observation.guard_ok !== false;
  const shouldRecurrencePromote =
    observation.allow_recurrence_promotion === true &&
    guardOk &&
    entry.source_stats.seen_count >= recurrenceSeen &&
    entry.source_stats.average_confidence >= recurrenceAvg;

  if (!shouldForcePromote && !shouldRecurrencePromote) {
    return;
  }

  entry.status = "promoted";
  entry.promotion_context =
    observation.promotion_context ??
    (shouldForcePromote
      ? `${writer}:force`
      : `${writer}:recurrence:${entry.source_stats.seen_count}`);
}

function stripUndefined(entry: LearnedCatalogEntry): LearnedCatalogEntry {
  if (entry.profile === undefined) {
    delete entry.profile;
  }
  if (entry.promotion_context === undefined) {
    delete entry.promotion_context;
  }
  return entry;
}

async function writeCatalogAtomic(
  catalogPath: string,
  catalog: LearnedCatalog
): Promise<void> {
  const directory = path.dirname(catalogPath);
  await mkdir(directory, { recursive: true });
  const tmpPath = `${catalogPath}.tmp.${process.pid}.${Date.now()}`;
  await writeFile(tmpPath, `${JSON.stringify(catalog, null, 2)}\n`, "utf8");
  await rename(tmpPath, catalogPath);
}

async function acquireLock(catalogPath: string): Promise<AcquireLockResult> {
  const lockPath = `${catalogPath}.lock`;
  for (let attempt = 0; attempt <= LOCK_RETRY_COUNT; attempt += 1) {
    try {
      const handle = await open(lockPath, "wx");
      await handle.close();
      return {
        lockPath,
        unlock: async () => {
          await rm(lockPath, { force: true });
        }
      };
    } catch (error) {
      const maybeNode = error as NodeJS.ErrnoException;
      if (maybeNode?.code !== "EEXIST" || attempt === LOCK_RETRY_COUNT) {
        throw new Error(`Failed to acquire learned catalog lock: ${formatError(error)}`);
      }
      await wait(LOCK_RETRY_DELAY_MS);
    }
  }
  throw new Error(`Failed to acquire learned catalog lock: ${lockPath}`);
}

function extractComponentFingerprint(
  profile: Record<string, unknown> | undefined
): MergeableComponentDefinition["fingerprint"] | undefined {
  if (!profile) {
    return undefined;
  }
  const maybeFingerprint =
    (profile.fingerprint as Record<string, unknown> | undefined) ?? profile;
  if (typeof maybeFingerprint !== "object" || maybeFingerprint === null) {
    return undefined;
  }
  const normalized: NonNullable<MergeableComponentDefinition["fingerprint"]> = {};
  const nodeType = asString(maybeFingerprint.node_type) ?? asString(maybeFingerprint.nodeType);
  if (nodeType) {
    normalized.node_type = nodeType.toUpperCase();
  }
  const layoutMode =
    asString(maybeFingerprint.layout_mode) ?? asString(maybeFingerprint.layoutMode);
  if (layoutMode) {
    normalized.layout_mode = layoutMode.toUpperCase();
  }
  const childTypes =
    asStringArray(maybeFingerprint.child_types) ?? asStringArray(maybeFingerprint.childTypes);
  if (childTypes && childTypes.length > 0) {
    normalized.child_types = childTypes.map((value) => value.toUpperCase());
  }
  const tokenCategories =
    asStringArray(maybeFingerprint.token_categories) ??
    asStringArray(maybeFingerprint.tokenCategories);
  if (tokenCategories && tokenCategories.length > 0) {
    normalized.token_categories = tokenCategories.map((value) => normalizeText(value));
  }
  const textRoles =
    asStringArray(maybeFingerprint.text_roles) ?? asStringArray(maybeFingerprint.textRoles);
  if (textRoles && textRoles.length > 0) {
    normalized.text_roles = textRoles.map((value) => normalizeText(value));
  }
  return Object.keys(normalized).length > 0 ? normalized : undefined;
}

function unionStrings(left: string[], right: string[]): string[] {
  return Array.from(
    new Set([...left, ...right].map((value) => value.trim()).filter((value) => value.length > 0))
  );
}

function tokenIdentity(category: string, name: string): string {
  return `${normalizeText(category)}:${normalizeText(name)}`;
}

function normalizeText(value: string): string {
  return value.trim().toLowerCase().replace(/\s+/g, " ");
}

function asString(value: unknown): string | undefined {
  return typeof value === "string" && value.length > 0 ? value : undefined;
}

function asStringArray(value: unknown): string[] | undefined {
  if (!Array.isArray(value)) {
    return undefined;
  }
  const values = value.filter((entry): entry is string => typeof entry === "string");
  return values.length > 0 ? values : undefined;
}

function asNumber(value: unknown): number | undefined {
  return typeof value === "number" && Number.isFinite(value) ? value : undefined;
}

function asKind(value: unknown): LearnedKind | undefined {
  return value === "component" || value === "token" || value === "layout" ? value : undefined;
}

function asStatus(value: unknown): LearnedStatus | undefined {
  return value === "provisional" || value === "promoted" ? value : undefined;
}

function asWriter(value: unknown): LearnWriter | undefined {
  return value === "inspect" || value === "map" ? value : undefined;
}

function clamp01(value: number): number {
  if (value < 0) {
    return 0;
  }
  if (value > 1) {
    return 1;
  }
  return value;
}

function formatError(error: unknown): string {
  if (error instanceof Error) {
    return error.message;
  }
  return String(error);
}

function wait(ms: number): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, ms));
}
