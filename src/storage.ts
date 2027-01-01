/**
 * @innovatorved/code-lab — Cascading Multi-Project Durable Workspace Storage
 * ============================================================================
 * Provides durable multi-project workspace persistence with automatic tiered
 * fallback:
 *   1. IndexedDB (`indexeddb`) — high-capacity asynchronous browser store
 *   2. LocalStorage (`localstorage`) — synchronous key-value fallback
 *   3. In-Memory Map (`memory`) — guaranteed zero-dependency fallback for
 *      headless tests, SSR, or restricted/incognito sandboxes
 *
 * Strict leaf module: fully typed, zero explicit any, zero empty catches.
 */

export type StorageBackendType = 'indexeddb' | 'localstorage' | 'memory';

export interface SaveProjectResult {
  ok: boolean;
  backend: StorageBackendType;
  reason?: string;
}

export interface StoredProject {
  id: string;
  name: string;
  files: Record<string, string>;
  binaryFiles?: Record<string, Uint8Array | string>;
  gitFiles?: Record<string, Uint8Array | string>;
  gitMeta?: Record<string, unknown>;
  updatedAt: number;
  createdAt?: number;
  entry?: string;
  testEntry?: string;
  version?: number;
}

export interface ProjectSummary {
  id: string;
  name: string;
  updatedAt: number;
  fileCount: number;
}

export interface WorkspaceStorageOptions {
  dbName?: string;
  storeName?: string;
  storagePrefix?: string;
  preferredBackend?: StorageBackendType;
}

export interface SaveProjectOptions {
  isolated?: boolean;
}

export interface ForkWorkspaceOptions {
  targetLabId?: string;
  title?: string;
  projectSnapshot?: Partial<StoredProject>;
  kind?: WorkspaceKind;
  repo?: string;
}

export interface ForkWorkspaceResult {
  ok: boolean;
  sourceLabId: string;
  labId?: string;
  title?: string;
  meta?: WorkspaceMeta;
  backend?: StorageBackendType;
  reason?: string;
}

export interface RenameWorkspaceResult {
  ok: boolean;
  labId: string;
  title?: string;
  previousTitle?: string;
  meta?: WorkspaceMeta;
  reason?: string;
}

export type WorkspaceKind = 'blank' | 'repo' | 'demo' | 'custom';

export interface WorkspaceMeta {
  labId: string;
  title: string;
  kind: WorkspaceKind;
  repo?: string;
  updatedAt: number;
  fileCount?: number;
}

export interface StoredDirectoryHandleRecord {
  labId: string;
  handle: unknown;
  name?: string;
  savedAt: number;
}

export type LocalHistorySource = 'save' | 'autosave' | 'restore';

export interface LocalHistoryEntry {
  id: string;
  workspaceId: string;
  filePath: string;
  content: string;
  timestamp: number;
  label?: string;
  source?: LocalHistorySource;
  size: number;
}

export interface SaveLocalHistoryInput {
  id?: string;
  workspaceId: string;
  filePath: string;
  content: string;
  timestamp?: number;
  label?: string;
  source?: LocalHistorySource;
}

export interface SaveLocalHistoryResult {
  ok: boolean;
  recorded: boolean;
  entry?: LocalHistoryEntry;
  backend: 'indexeddb' | 'memory';
  reason?: string;
}

interface StoredLocalHistoryRecord {
  key: string;
  workspaceId: string;
  filePath: string;
  entries: LocalHistoryEntry[];
  updatedAt: number;
}

export const WORKSPACE_REGISTRY_KEY = 'codelab:workspace-registry:v1';
export const MAX_WORKSPACE_TITLE_LENGTH = 80;
export const LOCAL_HISTORY_MAX_ENTRIES = 50;
export const LOCAL_HISTORY_MAX_BYTES = 256 * 1024;

const DEFAULT_DB_NAME = 'codelab_workspace_db';
const DEFAULT_STORE_NAME = 'projects';
const DEFAULT_SUMMARY_STORE_NAME = 'project_summaries';
const DEFAULT_DIRECTORY_HANDLES_STORE_NAME = 'directory_handles';
const DEFAULT_LOCAL_HISTORY_STORE_NAME = 'local_history';
const DEFAULT_LS_PREFIX = 'codelab:project:';
const DEFAULT_LS_SUMMARY_PREFIX = 'codelab:project-summaries:';
const IDB_SCHEMA_VERSION = 4;
const WORKBENCH_STATE_PREFIX = 'sd-codelab-v1:';
const LEGACY_WORKBENCH_PREFIX = 'codelab_';
const HOST_MIRROR_PREFIX = 'sd_codelab_';
const PROGRESS_PREFIX = 'codelab_progress_';

const memoryRegistry: Map<string, WorkspaceMeta> = new Map();
const memoryOrIdbNonEmptyProjects: Set<string> = new Set();
let registryWriteFailed = false;
let lastBlankTs = 0;
let blankSeq = 0;
let lastForkTs = 0;
let forkSeq = 0;

function getSafeLocalStorage(): Storage | null {
  try {
    if (!('localStorage' in globalThis)) {
      return null;
    }
    const ls = globalThis.localStorage;
    if (
      !ls ||
      typeof ls.getItem !== 'function' ||
      typeof ls.setItem !== 'function' ||
      typeof ls.removeItem !== 'function'
    ) {
      return null;
    }
    return ls;
  } catch (err) {
    const _ignored = err;
    void _ignored;
    return null;
  }
}

function isPlainRecord(val: unknown): val is Record<string, unknown> {
  return Boolean(val && typeof val === 'object' && !Array.isArray(val));
}

export function normalizeWorkspaceTitle(title: unknown): string | null {
  if (typeof title !== 'string') return null;
  const trimmed = title.trim();
  if (!trimmed) return null;
  const capped = trimmed.slice(0, MAX_WORKSPACE_TITLE_LENGTH).trim();
  return capped || null;
}

function buildForkedWorkspaceTitle(sourceTitle: string, existingTitles?: Iterable<string>): string {
  const baseNormalized = normalizeWorkspaceTitle(sourceTitle) || 'Workspace';
  const existing = new Set<string>();
  if (existingTitles) {
    for (const t of existingTitles) {
      if (typeof t === 'string' && t.trim()) {
        existing.add(t.trim().toLowerCase());
      }
    }
  }
  const makeCandidate = (suffix: string): string => {
    const maxBaseLen = Math.max(1, MAX_WORKSPACE_TITLE_LENGTH - suffix.length);
    const trimmedBase = baseNormalized.slice(0, maxBaseLen).trimEnd() || 'Workspace';
    return `${trimmedBase}${suffix}`;
  };
  const first = makeCandidate(' (Copy)');
  if (!existing.has(first.toLowerCase())) {
    return first;
  }
  for (let i = 2; i < 1000; i++) {
    const candidate = makeCandidate(` (Copy ${i})`);
    if (!existing.has(candidate.toLowerCase())) {
      return candidate;
    }
  }
  return first;
}

function deepCloneJsonSafe<T>(value: T): T {
  if (value === null || typeof value !== 'object') {
    return value;
  }
  if (value instanceof Uint8Array) {
    return new Uint8Array(value) as unknown as T;
  }
  if (ArrayBuffer.isView(value)) {
    return new Uint8Array(value.buffer, value.byteOffset, value.byteLength) as unknown as T;
  }
  if (Array.isArray(value)) {
    return value.map((item) => deepCloneJsonSafe(item)) as unknown as T;
  }
  const out: Record<string, unknown> = {};
  for (const [k, v] of Object.entries(value as Record<string, unknown>)) {
    out[k] = deepCloneJsonSafe(v);
  }
  return out as T;
}

function normalizeWorkspaceMeta(raw: unknown, existing?: WorkspaceMeta): WorkspaceMeta | null {
  if (!isPlainRecord(raw)) return null;
  const labId = typeof raw.labId === 'string' ? raw.labId.trim() : '';
  if (!labId) return null;

  const rawKind = raw.kind;
  const kind: WorkspaceKind =
    rawKind === 'blank' || rawKind === 'repo' || rawKind === 'demo' || rawKind === 'custom'
      ? rawKind
      : (existing?.kind ?? 'custom');

  const title =
    typeof raw.title === 'string' && raw.title.trim() ? raw.title.trim() : existing?.title || labId;

  const updatedAt =
    typeof raw.updatedAt === 'number' && Number.isFinite(raw.updatedAt)
      ? raw.updatedAt
      : Date.now();

  const repo = typeof raw.repo === 'string' ? raw.repo.trim() || undefined : existing?.repo;

  const fileCount =
    typeof raw.fileCount === 'number' && Number.isFinite(raw.fileCount) && raw.fileCount >= 0
      ? Math.floor(raw.fileCount)
      : existing?.fileCount;

  return {
    labId,
    title,
    kind,
    updatedAt,
    ...(repo !== undefined ? { repo } : {}),
    ...(fileCount !== undefined ? { fileCount } : {})
  };
}

function readRegistryEntries(): Map<string, WorkspaceMeta> {
  const ls = getSafeLocalStorage();
  if (ls && !registryWriteFailed) {
    try {
      const raw = ls.getItem(WORKSPACE_REGISTRY_KEY);
      if (raw === null) {
        memoryRegistry.clear();
        return new Map();
      }
      const parsed = JSON.parse(raw) as unknown;
      if (!Array.isArray(parsed)) {
        return new Map();
      }
      const map = new Map<string, WorkspaceMeta>();
      for (const entry of parsed) {
        const normalized = normalizeWorkspaceMeta(entry);
        if (!normalized) continue;
        const prev = map.get(normalized.labId);
        if (!prev || normalized.updatedAt >= prev.updatedAt) {
          map.set(normalized.labId, normalized);
        }
      }
      memoryRegistry.clear();
      for (const [k, v] of map.entries()) {
        memoryRegistry.set(k, { ...v });
      }
      return map;
    } catch (err) {
      const _ignored = err;
      void _ignored;
      return new Map();
    }
  }

  const out = new Map<string, WorkspaceMeta>();
  for (const [k, v] of memoryRegistry.entries()) {
    out.set(k, { ...v });
  }
  return out;
}

function persistRegistryEntries(map: Map<string, WorkspaceMeta>): void {
  const sorted = Array.from(map.values()).sort((a, b) => b.updatedAt - a.updatedAt);
  memoryRegistry.clear();
  for (const item of sorted) {
    memoryRegistry.set(item.labId, { ...item });
  }
  const ls = getSafeLocalStorage();
  if (ls) {
    try {
      ls.setItem(WORKSPACE_REGISTRY_KEY, JSON.stringify(sorted));
      registryWriteFailed = false;
    } catch (err) {
      const _ignored = err;
      void _ignored;
      registryWriteFailed = true;
    }
  }
}

export function listWorkspaces(): WorkspaceMeta[] {
  return Array.from(readRegistryEntries().values()).sort((a, b) => b.updatedAt - a.updatedAt);
}

export function getWorkspaceMeta(labId: string): WorkspaceMeta | null {
  if (typeof labId !== 'string') return null;
  const trimmed = labId.trim();
  if (!trimmed) return null;
  const found = readRegistryEntries().get(trimmed);
  return found ? { ...found } : null;
}

export function upsertWorkspaceMeta(meta: WorkspaceMeta): void {
  if (!isPlainRecord(meta)) return;
  const trimmedId = typeof meta.labId === 'string' ? meta.labId.trim() : '';
  if (!trimmedId) return;
  const map = readRegistryEntries();
  const normalized = normalizeWorkspaceMeta(meta, map.get(trimmedId));
  if (!normalized) return;
  map.set(normalized.labId, normalized);
  persistRegistryEntries(map);
}

export function removeWorkspaceMeta(labId: string): void {
  if (typeof labId !== 'string') return;
  const trimmed = labId.trim();
  if (!trimmed) return;
  const map = readRegistryEntries();
  if (map.delete(trimmed)) {
    persistRegistryEntries(map);
  } else {
    memoryRegistry.delete(trimmed);
  }
}

function payloadHasSavedFiles(rawJson: string | null): boolean {
  if (!rawJson) return false;
  try {
    const parsed = JSON.parse(rawJson) as unknown;
    if (!isPlainRecord(parsed)) return false;

    if (isPlainRecord(parsed.files) && Object.keys(parsed.files).length > 0) {
      return true;
    }

    if (isPlainRecord(parsed.customFiles)) {
      for (const val of Object.values(parsed.customFiles)) {
        if (typeof val === 'string') {
          return true;
        }
        if (isPlainRecord(val) && Object.keys(val).length > 0) {
          return true;
        }
      }
    }
  } catch (err) {
    const _ignored = err;
    void _ignored;
  }
  return false;
}

function checkHasWorkspaceData(
  labId: string,
  extraPrefix?: string,
  instanceMemory?: ReadonlyMap<string, StoredProject>
): boolean {
  if (typeof labId !== 'string') return false;
  const trimmed = labId.trim();
  if (!trimmed) return false;

  if (instanceMemory) {
    const proj = instanceMemory.get(trimmed);
    if (proj && isPlainRecord(proj.files) && Object.keys(proj.files).length > 0) {
      return true;
    }
  }

  if (memoryOrIdbNonEmptyProjects.has(trimmed)) {
    return true;
  }

  const ls = getSafeLocalStorage();
  if (ls) {
    try {
      if (payloadHasSavedFiles(ls.getItem(`${WORKBENCH_STATE_PREFIX}${trimmed}`))) {
        return true;
      }
      if (payloadHasSavedFiles(ls.getItem(`${LEGACY_WORKBENCH_PREFIX}${trimmed}`))) {
        return true;
      }
      if (payloadHasSavedFiles(ls.getItem(`${DEFAULT_LS_PREFIX}${trimmed}`))) {
        return true;
      }
      if (
        typeof extraPrefix === 'string' &&
        extraPrefix &&
        extraPrefix !== DEFAULT_LS_PREFIX &&
        payloadHasSavedFiles(ls.getItem(`${extraPrefix}${trimmed}`))
      ) {
        return true;
      }
    } catch (err) {
      const _ignored = err;
      void _ignored;
    }
  }

  return false;
}

export function hasWorkspaceData(labId: string): boolean {
  return checkHasWorkspaceData(labId);
}

export function createBlankWorkspaceId(): string {
  const now = Date.now();
  if (now === lastBlankTs) {
    blankSeq += 1;
  } else {
    lastBlankTs = now;
    blankSeq = 0;
  }
  const rand = Math.random().toString(36).slice(2, 6).padEnd(4, '0');
  const suffix = blankSeq > 0 ? `${blankSeq.toString(36)}${rand}` : rand;
  return `blank-workspace-${now}-${suffix}`;
}

export function createForkWorkspaceId(): string {
  const now = Date.now();
  if (now === lastForkTs) {
    forkSeq += 1;
  } else {
    lastForkTs = now;
    forkSeq = 0;
  }
  const rand = Math.random().toString(36).slice(2, 6).padEnd(4, '0');
  const suffix = forkSeq > 0 ? `${forkSeq.toString(36)}${rand}` : rand;
  return `fork-${now}-${suffix}`;
}

export function encodeBase64Bytes(bytes: Uint8Array): string {
  if (typeof Buffer !== 'undefined') {
    return Buffer.from(bytes).toString('base64');
  }
  let binary = '';
  const chunk = 0x8000;
  for (let i = 0; i < bytes.length; i += chunk) {
    binary += String.fromCharCode(...bytes.subarray(i, i + chunk));
  }
  return typeof btoa === 'function' ? btoa(binary) : binary;
}

export function decodeBase64Bytes(b64: string): Uint8Array {
  if (typeof Buffer !== 'undefined') {
    const buf = Buffer.from(b64, 'base64');
    return new Uint8Array(buf.buffer, buf.byteOffset, buf.byteLength);
  }
  if (typeof atob === 'function') {
    const bin = atob(b64);
    const out = new Uint8Array(bin.length);
    for (let i = 0; i < bin.length; i++) {
      out[i] = bin.charCodeAt(i);
    }
    return out;
  }
  return new Uint8Array(0);
}

function cloneByteMap(
  map: Record<string, Uint8Array | string> | undefined,
  serializeBase64 = false
): Record<string, Uint8Array | string> | undefined {
  if (!map || typeof map !== 'object') return undefined;
  const out: Record<string, Uint8Array | string> = {};
  let count = 0;
  for (const [k, v] of Object.entries(map)) {
    if (v instanceof Uint8Array) {
      out[k] = serializeBase64 ? encodeBase64Bytes(v) : new Uint8Array(v);
      count++;
    } else if (ArrayBuffer.isView(v)) {
      const view = new Uint8Array(v.buffer, v.byteOffset, v.byteLength);
      out[k] = serializeBase64 ? encodeBase64Bytes(view) : new Uint8Array(view);
      count++;
    } else if (typeof v === 'string') {
      out[k] = serializeBase64 ? v : decodeBase64Bytes(v);
      count++;
    }
  }
  return count > 0 ? out : undefined;
}

function toProjectSummary(project: StoredProject): ProjectSummary {
  return {
    id: String(project.id),
    name: String(project.name || project.id),
    updatedAt:
      typeof project.updatedAt === 'number' && Number.isFinite(project.updatedAt)
        ? project.updatedAt
        : Date.now(),
    fileCount:
      project.files && typeof project.files === 'object' ? Object.keys(project.files).length : 0
  };
}

function normalizeProjectSummary(raw: unknown): ProjectSummary | null {
  if (!isPlainRecord(raw)) return null;
  const id = typeof raw.id === 'string' ? raw.id : '';
  if (!id.trim()) return null;
  const name = typeof raw.name === 'string' && raw.name ? raw.name : id;
  const updatedAt =
    typeof raw.updatedAt === 'number' && Number.isFinite(raw.updatedAt)
      ? raw.updatedAt
      : Date.now();
  const fileCount =
    typeof raw.fileCount === 'number' && Number.isFinite(raw.fileCount) && raw.fileCount >= 0
      ? Math.floor(raw.fileCount)
      : 0;
  return { id, name, updatedAt, fileCount };
}

function normalizeIsolatedProject(project: StoredProject): StoredProject {
  const files = project.files && typeof project.files === 'object' ? project.files : {};
  const binaryFiles =
    project.binaryFiles &&
    typeof project.binaryFiles === 'object' &&
    Object.keys(project.binaryFiles).length > 0
      ? project.binaryFiles
      : undefined;
  const gitFiles =
    project.gitFiles &&
    typeof project.gitFiles === 'object' &&
    Object.keys(project.gitFiles).length > 0
      ? project.gitFiles
      : undefined;
  const gitMeta = isPlainRecord(project.gitMeta) ? project.gitMeta : undefined;
  return {
    id: String(project.id),
    name: String(project.name || project.id),
    files,
    ...(binaryFiles ? { binaryFiles } : {}),
    ...(gitFiles ? { gitFiles } : {}),
    ...(gitMeta ? { gitMeta } : {}),
    updatedAt: typeof project.updatedAt === 'number' ? project.updatedAt : Date.now(),
    ...(project.createdAt !== undefined ? { createdAt: project.createdAt } : {}),
    ...(project.entry !== undefined ? { entry: project.entry } : {}),
    ...(project.testEntry !== undefined ? { testEntry: project.testEntry } : {}),
    ...(project.version !== undefined ? { version: project.version } : {})
  };
}

function serializeProjectForLocalStorage(project: StoredProject): StoredProject {
  const files = project.files && typeof project.files === 'object' ? project.files : {};
  const binaryCopy = cloneByteMap(project.binaryFiles, true);
  const gitCopy = cloneByteMap(project.gitFiles, true);
  const gitMeta = isPlainRecord(project.gitMeta) ? project.gitMeta : undefined;
  return {
    id: String(project.id),
    name: String(project.name || project.id),
    files,
    ...(binaryCopy ? { binaryFiles: binaryCopy } : {}),
    ...(gitCopy ? { gitFiles: gitCopy } : {}),
    ...(gitMeta ? { gitMeta } : {}),
    updatedAt: typeof project.updatedAt === 'number' ? project.updatedAt : Date.now(),
    ...(project.createdAt !== undefined ? { createdAt: project.createdAt } : {}),
    ...(project.entry !== undefined ? { entry: project.entry } : {}),
    ...(project.testEntry !== undefined ? { testEntry: project.testEntry } : {}),
    ...(project.version !== undefined ? { version: project.version } : {})
  };
}

function cloneProject(project: StoredProject, serializeBase64 = false): StoredProject {
  const filesCopy: Record<string, string> = {};
  if (project.files && typeof project.files === 'object') {
    for (const [k, v] of Object.entries(project.files)) {
      filesCopy[k] = String(v);
    }
  }
  const binaryCopy = cloneByteMap(project.binaryFiles, serializeBase64);
  const gitCopy = cloneByteMap(project.gitFiles, serializeBase64);
  const gitMetaCopy = isPlainRecord(project.gitMeta)
    ? deepCloneJsonSafe(project.gitMeta)
    : undefined;
  return {
    id: String(project.id),
    name: String(project.name || project.id),
    files: filesCopy,
    ...(binaryCopy ? { binaryFiles: binaryCopy } : {}),
    ...(gitCopy ? { gitFiles: gitCopy } : {}),
    ...(gitMetaCopy ? { gitMeta: gitMetaCopy } : {}),
    updatedAt: typeof project.updatedAt === 'number' ? project.updatedAt : Date.now(),
    ...(project.createdAt !== undefined ? { createdAt: project.createdAt } : {}),
    ...(project.entry !== undefined ? { entry: project.entry } : {}),
    ...(project.testEntry !== undefined ? { testEntry: project.testEntry } : {}),
    ...(project.version !== undefined ? { version: project.version } : {})
  };
}

function isLocalStorageAvailable(prefix: string): boolean {
  try {
    if (!('localStorage' in globalThis)) {
      return false;
    }
    const ls = globalThis.localStorage;
    if (!ls || typeof ls.getItem !== 'function' || typeof ls.setItem !== 'function') {
      return false;
    }
    const probeKey = `${prefix}__probe__`;
    ls.setItem(probeKey, '1');
    ls.removeItem(probeKey);
    return true;
  } catch (err) {
    const _ignored = err;
    void _ignored;
    return false;
  }
}

function isIndexedDbAvailable(): boolean {
  try {
    if (!('indexedDB' in globalThis)) {
      return false;
    }
    return Boolean(globalThis.indexedDB && typeof globalThis.indexedDB.open === 'function');
  } catch (err) {
    const _ignored = err;
    void _ignored;
    return false;
  }
}

function formatStorageError(err: unknown, fallback: string): string {
  if (err instanceof Error) {
    const name = err.name ? err.name.trim() : '';
    const msg = err.message ? err.message.trim() : '';
    if (name && msg) {
      return msg.includes(name) ? msg : `${name}: ${msg}`;
    }
    return msg || name || fallback;
  }
  if (typeof err === 'string' && err.trim()) {
    return err.trim();
  }
  if (isPlainRecord(err)) {
    const name = typeof err.name === 'string' ? err.name.trim() : '';
    const msg = typeof err.message === 'string' ? err.message.trim() : '';
    if (name && msg) {
      return msg.includes(name) ? msg : `${name}: ${msg}`;
    }
    if (msg || name) return msg || name;
  }
  return fallback;
}

export class WorkspaceStorage {
  public static readonly WORKSPACE_REGISTRY_KEY = WORKSPACE_REGISTRY_KEY;
  public static readonly MAX_WORKSPACE_TITLE_LENGTH = MAX_WORKSPACE_TITLE_LENGTH;
  public static readonly listWorkspaces = listWorkspaces;
  public static readonly getWorkspaceMeta = getWorkspaceMeta;
  public static readonly upsertWorkspaceMeta = upsertWorkspaceMeta;
  public static readonly removeWorkspaceMeta = removeWorkspaceMeta;
  public static readonly hasWorkspaceData = hasWorkspaceData;
  public static readonly createBlankWorkspaceId = createBlankWorkspaceId;
  public static readonly createForkWorkspaceId = createForkWorkspaceId;
  public static readonly normalizeWorkspaceTitle = normalizeWorkspaceTitle;

  private readonly dbName: string;
  private readonly storeName: string;
  private readonly summaryStoreName: string;
  private readonly directoryHandlesStoreName: string;
  private readonly localHistoryStoreName: string;
  private readonly storagePrefix: string;
  private readonly summaryIndexKey: string;
  private readonly preferredBackend?: StorageBackendType;
  private backendType: StorageBackendType;
  private hadStorageDegradation = false;
  private readonly memoryStore: Map<string, StoredProject> = new Map();
  private readonly memoryDirectoryHandles: Map<string, StoredDirectoryHandleRecord> = new Map();
  private readonly memoryLocalHistory: Map<string, LocalHistoryEntry[]> = new Map();
  private dbPromise: Promise<IDBDatabase | null> | null = null;
  private localHistorySeq = 0;

  constructor(options: WorkspaceStorageOptions = {}) {
    this.dbName = options.dbName || DEFAULT_DB_NAME;
    this.storeName = options.storeName || DEFAULT_STORE_NAME;
    this.summaryStoreName = DEFAULT_SUMMARY_STORE_NAME;
    this.directoryHandlesStoreName = DEFAULT_DIRECTORY_HANDLES_STORE_NAME;
    this.localHistoryStoreName = DEFAULT_LOCAL_HISTORY_STORE_NAME;
    this.storagePrefix = options.storagePrefix || DEFAULT_LS_PREFIX;
    this.summaryIndexKey = `${DEFAULT_LS_SUMMARY_PREFIX}${this.storagePrefix}`;
    this.preferredBackend = options.preferredBackend;

    if (options.preferredBackend) {
      this.backendType = options.preferredBackend;
    } else if (isIndexedDbAvailable()) {
      this.backendType = 'indexeddb';
    } else if (isLocalStorageAvailable(this.storagePrefix)) {
      this.backendType = 'localstorage';
    } else {
      this.backendType = 'memory';
    }
  }

  public getBackendType(): StorageBackendType {
    return this.backendType;
  }

  private openIdb(): Promise<IDBDatabase | null> {
    if (this.dbPromise) return this.dbPromise;
    this.dbPromise = new Promise<IDBDatabase | null>((resolve) => {
      try {
        const req = globalThis.indexedDB.open(this.dbName, IDB_SCHEMA_VERSION);
        req.onupgradeneeded = () => {
          const db = req.result;
          if (!db.objectStoreNames.contains(this.storeName)) {
            db.createObjectStore(this.storeName, { keyPath: 'id' });
          }
          if (!db.objectStoreNames.contains(this.summaryStoreName)) {
            db.createObjectStore(this.summaryStoreName, { keyPath: 'id' });
          }
          if (!db.objectStoreNames.contains(this.directoryHandlesStoreName)) {
            db.createObjectStore(this.directoryHandlesStoreName, { keyPath: 'labId' });
          }
          if (!db.objectStoreNames.contains(this.localHistoryStoreName)) {
            db.createObjectStore(this.localHistoryStoreName, { keyPath: 'key' });
          }
        };
        req.onsuccess = () => {
          resolve(req.result);
        };
        req.onerror = () => {
          resolve(null);
        };
      } catch (err) {
        const _ignored = err;
        void _ignored;
        resolve(null);
      }
    });
    return this.dbPromise;
  }

  private hasSummaryStore(db: IDBDatabase): boolean {
    try {
      return Boolean(
        db.objectStoreNames &&
        typeof db.objectStoreNames.contains === 'function' &&
        db.objectStoreNames.contains(this.summaryStoreName)
      );
    } catch (err) {
      const _ignored = err;
      void _ignored;
      return false;
    }
  }

  private hasDirectoryHandlesStore(db: IDBDatabase): boolean {
    try {
      return Boolean(
        db.objectStoreNames &&
        typeof db.objectStoreNames.contains === 'function' &&
        db.objectStoreNames.contains(this.directoryHandlesStoreName)
      );
    } catch (err) {
      const _ignored = err;
      void _ignored;
      return false;
    }
  }

  private hasLocalHistoryStore(db: IDBDatabase): boolean {
    try {
      return Boolean(
        db.objectStoreNames &&
        typeof db.objectStoreNames.contains === 'function' &&
        db.objectStoreNames.contains(this.localHistoryStoreName)
      );
    } catch (err) {
      const _ignored = err;
      void _ignored;
      return false;
    }
  }

  private readLocalStorageSummaryIndex(): Map<string, ProjectSummary> | null {
    try {
      const raw = globalThis.localStorage.getItem(this.summaryIndexKey);
      if (raw === null) return null;
      const parsed = JSON.parse(raw) as unknown;
      if (!Array.isArray(parsed)) return null;
      const map = new Map<string, ProjectSummary>();
      for (const entry of parsed) {
        const summary = normalizeProjectSummary(entry);
        if (summary) {
          map.set(summary.id, summary);
        }
      }
      return map;
    } catch (err) {
      const _ignored = err;
      void _ignored;
      return null;
    }
  }

  private writeLocalStorageSummaryIndex(map: Map<string, ProjectSummary>): void {
    try {
      globalThis.localStorage.setItem(
        this.summaryIndexKey,
        JSON.stringify(Array.from(map.values()))
      );
    } catch (err) {
      const _ignored = err;
      void _ignored;
    }
  }

  private scanLocalStorageProjects(): Map<string, ProjectSummary> {
    const scanned = new Map<string, ProjectSummary>();
    try {
      const ls = globalThis.localStorage;
      for (let i = 0; i < ls.length; i++) {
        const key = ls.key(i);
        if (key && key.startsWith(this.storagePrefix)) {
          const raw = ls.getItem(key);
          if (raw) {
            try {
              const parsed = JSON.parse(raw) as StoredProject;
              if (parsed && typeof parsed.id === 'string') {
                scanned.set(parsed.id, toProjectSummary(parsed));
              }
            } catch (parseErr) {
              const _ignored = parseErr;
              void _ignored;
            }
          }
        }
      }
    } catch (err) {
      const _ignored = err;
      void _ignored;
    }
    return scanned;
  }

  private downgradeFromIdb(): void {
    if (isLocalStorageAvailable(this.storagePrefix)) {
      this.backendType = 'localstorage';
    } else {
      this.backendType = 'memory';
    }
  }

  private tryRestoreDurableBackend(): void {
    if (this.preferredBackend === 'memory') return;
    if (!this.hadStorageDegradation && this.backendType !== 'memory') return;
    if (this.preferredBackend !== 'localstorage' && isIndexedDbAvailable()) {
      if (this.backendType !== 'indexeddb') {
        this.dbPromise = null;
        this.backendType = 'indexeddb';
      }
      return;
    }
    if (isLocalStorageAvailable(this.storagePrefix)) {
      this.backendType = 'localstorage';
    }
  }

  public async saveProject(
    project: StoredProject,
    options?: SaveProjectOptions
  ): Promise<SaveProjectResult> {
    if (!project || typeof project.id !== 'string' || !project.id.trim()) {
      return { ok: false, backend: this.backendType, reason: 'Invalid project id' };
    }
    const isolated = Boolean(options && options.isolated);
    const summary = toProjectSummary(project);
    const hasFiles = summary.fileCount > 0;

    this.tryRestoreDurableBackend();
    let failureReason: string | undefined;

    if (this.backendType === 'indexeddb') {
      const normalized = isolated ? normalizeIsolatedProject(project) : cloneProject(project);
      // Always keep memory mirror hot for resilience
      this.memoryStore.set(normalized.id, normalized);
      const db = await this.openIdb();
      if (!db) {
        failureReason = 'IndexedDB unavailable';
        this.hadStorageDegradation = true;
        this.downgradeFromIdb();
      } else {
        const includeSummaries = this.hasSummaryStore(db);
        const idbResult = await new Promise<{ ok: boolean; reason?: string }>((resolve) => {
          try {
            if (includeSummaries) {
              const tx = db.transaction([this.storeName, this.summaryStoreName], 'readwrite');
              const store = tx.objectStore(this.storeName);
              const summaryStore = tx.objectStore(this.summaryStoreName);
              let remaining = 2;
              let settled = false;
              const onDone = () => {
                if (settled) return;
                remaining -= 1;
                if (remaining <= 0) {
                  settled = true;
                  resolve({ ok: true });
                }
              };
              const onFail = (reqErr: unknown) => {
                if (settled) return;
                settled = true;
                resolve({
                  ok: false,
                  reason: formatStorageError(reqErr, 'IndexedDB write failed')
                });
              };
              const req = store.put(normalized);
              req.onsuccess = onDone;
              req.onerror = () => onFail(req.error);
              const summaryReq = summaryStore.put(summary);
              summaryReq.onsuccess = onDone;
              summaryReq.onerror = () => onFail(summaryReq.error);
            } else {
              const tx = db.transaction(this.storeName, 'readwrite');
              const store = tx.objectStore(this.storeName);
              const req = store.put(normalized);
              req.onsuccess = () => resolve({ ok: true });
              req.onerror = () =>
                resolve({
                  ok: false,
                  reason: formatStorageError(req.error, 'IndexedDB write failed')
                });
            }
          } catch (err) {
            resolve({
              ok: false,
              reason: formatStorageError(err, 'IndexedDB write failed')
            });
          }
        });
        if (idbResult.ok) {
          this.hadStorageDegradation = false;
          if (hasFiles) memoryOrIdbNonEmptyProjects.add(normalized.id);
          else memoryOrIdbNonEmptyProjects.delete(normalized.id);
          return { ok: true, backend: 'indexeddb' };
        }
        failureReason = idbResult.reason;
        this.hadStorageDegradation = true;
        this.downgradeFromIdb();
      }
    }

    if (this.backendType === 'localstorage') {
      try {
        const key = `${this.storagePrefix}${summary.id}`;
        const serializable = serializeProjectForLocalStorage(project);
        globalThis.localStorage.setItem(key, JSON.stringify(serializable));
        let indexMap = this.readLocalStorageSummaryIndex();
        if (!indexMap) {
          indexMap = this.scanLocalStorageProjects();
        }
        indexMap.set(summary.id, summary);
        this.writeLocalStorageSummaryIndex(indexMap);
        if (isolated) {
          this.memoryStore.set(summary.id, normalizeIsolatedProject(project));
        } else {
          this.memoryStore.delete(summary.id);
        }
        this.hadStorageDegradation = false;
        memoryOrIdbNonEmptyProjects.delete(summary.id);
        return { ok: true, backend: 'localstorage' };
      } catch (err) {
        // QuotaExceededError or disabled storage -> fallback to memory
        failureReason = formatStorageError(err, 'localStorage write failed');
        this.hadStorageDegradation = true;
        this.backendType = 'memory';
      }
    }

    const memRecord = isolated ? normalizeIsolatedProject(project) : cloneProject(project);
    this.memoryStore.set(memRecord.id, memRecord);
    if (hasFiles) memoryOrIdbNonEmptyProjects.add(memRecord.id);
    else memoryOrIdbNonEmptyProjects.delete(memRecord.id);
    return {
      ok: false,
      backend: 'memory',
      reason: failureReason || 'Durable storage unavailable; saved in memory only'
    };
  }

  public async loadProject(id: string): Promise<StoredProject | null> {
    if (!id || typeof id !== 'string') return null;

    if (this.backendType === 'indexeddb') {
      const db = await this.openIdb();
      if (!db) {
        this.downgradeFromIdb();
      } else {
        const found = await new Promise<StoredProject | null>((resolve) => {
          try {
            const tx = db.transaction(this.storeName, 'readonly');
            const store = tx.objectStore(this.storeName);
            const req = store.get(id);
            req.onsuccess = () => {
              const res = req.result as StoredProject | undefined;
              resolve(res ? cloneProject(res) : null);
            };
            req.onerror = () => resolve(null);
          } catch (err) {
            const _ignored = err;
            void _ignored;
            resolve(null);
          }
        });
        if (found) return found;
      }
    }

    if (this.backendType === 'localstorage') {
      try {
        const raw = globalThis.localStorage.getItem(`${this.storagePrefix}${id}`);
        if (raw) {
          const parsed = JSON.parse(raw) as StoredProject;
          if (
            parsed &&
            typeof parsed.id === 'string' &&
            parsed.files &&
            typeof parsed.files === 'object'
          ) {
            return cloneProject(parsed);
          }
        }
      } catch (err) {
        // Corrupted JSON entry in localStorage: remove corrupt key and check memory
        try {
          globalThis.localStorage.removeItem(`${this.storagePrefix}${id}`);
        } catch (removeErr) {
          void removeErr;
        }
        void err;
      }
    }

    const fromMem = this.memoryStore.get(id);
    return fromMem ? cloneProject(fromMem) : null;
  }

  public async listProjects(): Promise<ProjectSummary[]> {
    const byId = new Map<string, ProjectSummary>();

    const recordSummary = (proj: StoredProject): void => {
      if (!proj || typeof proj.id !== 'string') return;
      byId.set(proj.id, toProjectSummary(proj));
    };

    for (const p of this.memoryStore.values()) {
      recordSummary(p);
    }

    if (this.backendType === 'indexeddb') {
      const db = await this.openIdb();
      if (db) {
        const hasSummaries = this.hasSummaryStore(db);
        let usedSummaries = false;
        if (hasSummaries) {
          const summaryItems = await new Promise<ProjectSummary[]>((resolve) => {
            try {
              const tx = db.transaction(this.summaryStoreName, 'readonly');
              const summaryStore = tx.objectStore(this.summaryStoreName);
              const req = summaryStore.getAll();
              req.onsuccess = () => {
                const rawItems = Array.isArray(req.result) ? (req.result as unknown[]) : [];
                const out: ProjectSummary[] = [];
                for (const item of rawItems) {
                  const normalized = normalizeProjectSummary(item);
                  if (normalized) out.push(normalized);
                }
                resolve(out);
              };
              req.onerror = () => resolve([]);
            } catch (err) {
              const _ignored = err;
              void _ignored;
              resolve([]);
            }
          });

          if (summaryItems.length > 0) {
            for (const s of summaryItems) {
              byId.set(s.id, s);
            }
            usedSummaries = true;
          } else {
            // Check whether the projects store is also empty to avoid store.getAll() on empty DBs
            const projectCount = await new Promise<number | null>((resolve) => {
              try {
                const tx = db.transaction(this.storeName, 'readonly');
                const store = tx.objectStore(this.storeName);
                if (typeof store.count !== 'function') {
                  resolve(null);
                  return;
                }
                const req = store.count();
                req.onsuccess = () => resolve(typeof req.result === 'number' ? req.result : null);
                req.onerror = () => resolve(null);
              } catch (err) {
                const _ignored = err;
                void _ignored;
                resolve(null);
              }
            });
            if (projectCount === 0) {
              usedSummaries = true;
            }
          }
        }

        if (!usedSummaries) {
          const fallbackSummaries: ProjectSummary[] = [];
          await new Promise<void>((resolve) => {
            try {
              const tx = db.transaction(this.storeName, 'readonly');
              const store = tx.objectStore(this.storeName);
              const req = store.getAll();
              req.onsuccess = () => {
                const items = Array.isArray(req.result) ? (req.result as StoredProject[]) : [];
                for (const item of items) {
                  if (item && typeof item.id === 'string') {
                    const summary = toProjectSummary(item);
                    byId.set(summary.id, summary);
                    fallbackSummaries.push(summary);
                  }
                }
                resolve();
              };
              req.onerror = () => resolve();
            } catch (err) {
              const _ignored = err;
              void _ignored;
              resolve();
            }
          });

          // Best-effort backfill of project_summaries for upgraded databases
          if (hasSummaries && fallbackSummaries.length > 0) {
            try {
              const tx = db.transaction(this.summaryStoreName, 'readwrite');
              const summaryStore = tx.objectStore(this.summaryStoreName);
              for (const s of fallbackSummaries) {
                summaryStore.put(s);
              }
            } catch (err) {
              const _ignored = err;
              void _ignored;
            }
          }
        }
      }
    } else if (this.backendType === 'localstorage') {
      const indexMap = this.readLocalStorageSummaryIndex();
      if (indexMap !== null) {
        for (const [id, summary] of indexMap.entries()) {
          byId.set(id, summary);
        }
      } else {
        const scanned = this.scanLocalStorageProjects();
        for (const [id, summary] of scanned.entries()) {
          byId.set(id, summary);
        }
        if (scanned.size > 0) {
          this.writeLocalStorageSummaryIndex(scanned);
        }
      }
    }

    return Array.from(byId.values()).sort((a, b) => b.updatedAt - a.updatedAt);
  }

  public async deleteProject(id: string): Promise<boolean> {
    if (!id || typeof id !== 'string') return false;
    memoryOrIdbNonEmptyProjects.delete(id);
    let existed = this.memoryStore.delete(id);

    if (this.backendType === 'indexeddb') {
      const db = await this.openIdb();
      if (db) {
        const includeSummaries = this.hasSummaryStore(db);
        const idbDeleted = await new Promise<boolean>((resolve) => {
          try {
            const tx = includeSummaries
              ? db.transaction([this.storeName, this.summaryStoreName], 'readwrite')
              : db.transaction(this.storeName, 'readwrite');
            const store = tx.objectStore(this.storeName);
            const summaryStore = includeSummaries ? tx.objectStore(this.summaryStoreName) : null;
            const checkReq = store.get(id);
            checkReq.onsuccess = () => {
              if (summaryStore) {
                try {
                  summaryStore.delete(id);
                } catch (sumErr) {
                  const _ignored = sumErr;
                  void _ignored;
                }
              }
              if (!checkReq.result) {
                resolve(false);
                return;
              }
              const delReq = store.delete(id);
              delReq.onsuccess = () => resolve(true);
              delReq.onerror = () => resolve(false);
            };
            checkReq.onerror = () => resolve(false);
          } catch (err) {
            const _ignored = err;
            void _ignored;
            resolve(false);
          }
        });
        existed = existed || idbDeleted;
      }
    }

    if (this.backendType === 'localstorage') {
      try {
        const key = `${this.storagePrefix}${id}`;
        if (globalThis.localStorage.getItem(key) !== null) {
          globalThis.localStorage.removeItem(key);
          existed = true;
        }
        const indexMap = this.readLocalStorageSummaryIndex();
        if (indexMap && indexMap.delete(id)) {
          this.writeLocalStorageSummaryIndex(indexMap);
        }
      } catch (err) {
        const _ignored = err;
        void _ignored;
      }
    }

    return existed;
  }

  public listWorkspaces(): WorkspaceMeta[] {
    return listWorkspaces();
  }

  public getWorkspaceMeta(labId: string): WorkspaceMeta | null {
    return getWorkspaceMeta(labId);
  }

  public upsertWorkspaceMeta(meta: WorkspaceMeta): void {
    upsertWorkspaceMeta(meta);
  }

  public removeWorkspaceMeta(labId: string): void {
    removeWorkspaceMeta(labId);
  }

  public hasWorkspaceData(labId: string): boolean {
    return checkHasWorkspaceData(labId, this.storagePrefix, this.memoryStore);
  }

  public createBlankWorkspaceId(): string {
    return createBlankWorkspaceId();
  }

  public createForkWorkspaceId(): string {
    return createForkWorkspaceId();
  }

  private extractFilesFromWorkbenchState(labId: string): Record<string, string> | null {
    const ls = getSafeLocalStorage();
    if (!ls) return null;
    try {
      const raw =
        ls.getItem(`${WORKBENCH_STATE_PREFIX}${labId}`) ||
        ls.getItem(`${LEGACY_WORKBENCH_PREFIX}${labId}`);
      if (!raw) return null;
      const parsed = JSON.parse(raw) as unknown;
      if (!isPlainRecord(parsed)) return null;
      if (isPlainRecord(parsed.customFiles)) {
        const mode = typeof parsed.mode === 'string' ? parsed.mode : 'sandbox';
        const lang = typeof parsed.lang === 'string' ? parsed.lang : 'js';
        const slotKey = `${mode}:${lang}`;
        const slot = parsed.customFiles[slotKey];
        if (isPlainRecord(slot)) {
          const out: Record<string, string> = {};
          for (const [k, v] of Object.entries(slot)) {
            if (typeof v === 'string') out[k] = v;
          }
          return out;
        }
        for (const val of Object.values(parsed.customFiles)) {
          if (isPlainRecord(val)) {
            const out: Record<string, string> = {};
            for (const [k, v] of Object.entries(val)) {
              if (typeof v === 'string') out[k] = v;
            }
            if (Object.keys(out).length > 0) return out;
          }
        }
      }
      if (isPlainRecord(parsed.files)) {
        const out: Record<string, string> = {};
        for (const [k, v] of Object.entries(parsed.files)) {
          if (typeof v === 'string') out[k] = v;
        }
        return out;
      }
    } catch (err) {
      const _ignored = err;
      void _ignored;
    }
    return null;
  }

  private cleanupForkArtifacts(targetLabId: string): void {
    removeWorkspaceMeta(targetLabId);
    const ls = getSafeLocalStorage();
    if (ls) {
      for (const key of [
        `${WORKBENCH_STATE_PREFIX}${targetLabId}`,
        `${HOST_MIRROR_PREFIX}${targetLabId}`,
        `${PROGRESS_PREFIX}${targetLabId}`,
        `${LEGACY_WORKBENCH_PREFIX}${targetLabId}`
      ]) {
        try {
          ls.removeItem(key);
        } catch (err) {
          const _ignored = err;
          void _ignored;
        }
      }
    }
  }

  public async forkWorkspace(
    sourceLabId: string,
    options: ForkWorkspaceOptions = {}
  ): Promise<ForkWorkspaceResult> {
    const cleanSourceId = typeof sourceLabId === 'string' ? sourceLabId.trim() : '';
    if (!cleanSourceId) {
      return { ok: false, sourceLabId: cleanSourceId, reason: 'Invalid source workspace id' };
    }

    const sourceMeta = getWorkspaceMeta(cleanSourceId);
    const loadedProject = await this.loadProject(cleanSourceId);
    const snapOverride = options.projectSnapshot;

    let baseProject: StoredProject | null = null;
    if (snapOverride && typeof snapOverride === 'object') {
      const filesObj =
        snapOverride.files && typeof snapOverride.files === 'object'
          ? snapOverride.files
          : loadedProject?.files || {};
      baseProject = {
        id: cleanSourceId,
        name:
          (typeof snapOverride.name === 'string' && snapOverride.name.trim()) ||
          sourceMeta?.title ||
          loadedProject?.name ||
          cleanSourceId,
        files: filesObj,
        ...(snapOverride.binaryFiles !== undefined
          ? { binaryFiles: snapOverride.binaryFiles }
          : loadedProject?.binaryFiles
            ? { binaryFiles: loadedProject.binaryFiles }
            : {}),
        ...(snapOverride.gitFiles !== undefined
          ? { gitFiles: snapOverride.gitFiles }
          : loadedProject?.gitFiles
            ? { gitFiles: loadedProject.gitFiles }
            : {}),
        ...(snapOverride.gitMeta !== undefined
          ? { gitMeta: snapOverride.gitMeta }
          : loadedProject?.gitMeta
            ? { gitMeta: loadedProject.gitMeta }
            : {}),
        updatedAt: Date.now(),
        ...(snapOverride.entry !== undefined
          ? { entry: snapOverride.entry }
          : loadedProject?.entry !== undefined
            ? { entry: loadedProject.entry }
            : {}),
        ...(snapOverride.testEntry !== undefined
          ? { testEntry: snapOverride.testEntry }
          : loadedProject?.testEntry !== undefined
            ? { testEntry: loadedProject.testEntry }
            : {}),
        ...(snapOverride.version !== undefined
          ? { version: snapOverride.version }
          : loadedProject?.version !== undefined
            ? { version: loadedProject.version }
            : {})
      };
    } else if (loadedProject) {
      baseProject = loadedProject;
    } else {
      const fallbackFiles = this.extractFilesFromWorkbenchState(cleanSourceId);
      if (fallbackFiles !== null || sourceMeta) {
        baseProject = {
          id: cleanSourceId,
          name: sourceMeta?.title || cleanSourceId,
          files: fallbackFiles || {},
          updatedAt: Date.now()
        };
      }
    }

    if (!baseProject) {
      return {
        ok: false,
        sourceLabId: cleanSourceId,
        reason: `Source workspace "${cleanSourceId}" not found`
      };
    }

    const requestedTargetId =
      typeof options.targetLabId === 'string' ? options.targetLabId.trim() : '';
    let targetLabId = requestedTargetId || createForkWorkspaceId();
    if (targetLabId === cleanSourceId) {
      targetLabId = createForkWorkspaceId();
    }

    const existingTitles = listWorkspaces().map((w) => w.title);
    const sourceTitle = sourceMeta?.title || baseProject.name || cleanSourceId;
    const requestedTitle =
      options.title !== undefined ? normalizeWorkspaceTitle(options.title) : null;
    const targetTitle = requestedTitle || buildForkedWorkspaceTitle(sourceTitle, existingTitles);

    const now = Date.now();
    const cloned = cloneProject(baseProject);
    const forkedProject: StoredProject = {
      ...cloned,
      id: targetLabId,
      name: targetTitle,
      createdAt: now,
      updatedAt: now
    };

    const prevBackend = this.backendType;
    const prevDegraded = this.hadStorageDegradation;
    const expectedDurable = this.preferredBackend !== 'memory' && this.backendType !== 'memory';
    const saveRes = await this.saveProject(forkedProject, { isolated: true });

    if (expectedDurable && !saveRes.ok) {
      await this.deleteProject(targetLabId);
      this.cleanupForkArtifacts(targetLabId);
      this.backendType = prevBackend;
      this.hadStorageDegradation = prevDegraded;
      return {
        ok: false,
        sourceLabId: cleanSourceId,
        backend: saveRes.backend,
        reason: saveRes.reason || 'Storage quota exceeded while forking workspace'
      };
    }

    // Clone workbench UI/state snapshot in localStorage when present (excluding directory handles)
    const ls = getSafeLocalStorage();
    if (ls) {
      try {
        const sourceStateRaw = ls.getItem(`${WORKBENCH_STATE_PREFIX}${cleanSourceId}`);
        if (sourceStateRaw) {
          const parsedState = JSON.parse(sourceStateRaw) as unknown;
          if (isPlainRecord(parsedState)) {
            const clonedState = deepCloneJsonSafe(parsedState);
            clonedState.updatedAt = now;
            ls.setItem(`${WORKBENCH_STATE_PREFIX}${targetLabId}`, JSON.stringify(clonedState));
          } else {
            ls.setItem(`${WORKBENCH_STATE_PREFIX}${targetLabId}`, sourceStateRaw);
          }
        }
        const sourceMirror = ls.getItem(`${HOST_MIRROR_PREFIX}${cleanSourceId}`);
        if (sourceMirror) {
          ls.setItem(`${HOST_MIRROR_PREFIX}${targetLabId}`, sourceMirror);
        }
        const sourceProgress = ls.getItem(`${PROGRESS_PREFIX}${cleanSourceId}`);
        if (sourceProgress) {
          ls.setItem(`${PROGRESS_PREFIX}${targetLabId}`, sourceProgress);
        }
      } catch (err) {
        await this.deleteProject(targetLabId);
        this.cleanupForkArtifacts(targetLabId);
        return {
          ok: false,
          sourceLabId: cleanSourceId,
          backend: saveRes.backend,
          reason: formatStorageError(err, 'Storage quota exceeded while cloning workspace settings')
        };
      }
    }

    const nextKind: WorkspaceKind = options.kind ?? sourceMeta?.kind ?? 'custom';
    const nextRepo =
      typeof options.repo === 'string' && options.repo.trim()
        ? options.repo.trim()
        : sourceMeta?.repo;
    const nextMeta: WorkspaceMeta = {
      labId: targetLabId,
      title: targetTitle,
      kind: nextKind,
      ...(nextRepo ? { repo: nextRepo } : {}),
      updatedAt: now,
      fileCount: Object.keys(forkedProject.files || {}).length
    };

    const hadLs = Boolean(ls);
    const prevRegistryFailed = registryWriteFailed;
    upsertWorkspaceMeta(nextMeta);
    if (expectedDurable && hadLs && !prevRegistryFailed && registryWriteFailed) {
      await this.deleteProject(targetLabId);
      this.cleanupForkArtifacts(targetLabId);
      return {
        ok: false,
        sourceLabId: cleanSourceId,
        backend: saveRes.backend,
        reason: 'Storage quota exceeded while updating workspace registry'
      };
    }

    return {
      ok: true,
      sourceLabId: cleanSourceId,
      labId: targetLabId,
      title: targetTitle,
      meta: nextMeta,
      backend: saveRes.backend
    };
  }

  public async renameWorkspace(labId: string, newTitle: string): Promise<RenameWorkspaceResult> {
    const cleanId = typeof labId === 'string' ? labId.trim() : '';
    if (!cleanId) {
      return { ok: false, labId: cleanId, reason: 'Invalid workspace id' };
    }
    const normalizedTitle = normalizeWorkspaceTitle(newTitle);
    if (!normalizedTitle) {
      return { ok: false, labId: cleanId, reason: 'Workspace title must not be empty' };
    }

    const existingMeta = getWorkspaceMeta(cleanId);
    const existingProject = await this.loadProject(cleanId);
    const previousTitle = existingMeta?.title || existingProject?.name || cleanId;
    const now = Date.now();

    const updatedMeta: WorkspaceMeta = {
      labId: cleanId,
      title: normalizedTitle,
      kind: existingMeta?.kind ?? 'custom',
      ...(existingMeta?.repo ? { repo: existingMeta.repo } : {}),
      updatedAt: now,
      fileCount:
        existingProject && existingProject.files
          ? Object.keys(existingProject.files).length
          : existingMeta?.fileCount
    };

    upsertWorkspaceMeta(updatedMeta);

    if (existingProject) {
      const updatedProject: StoredProject = {
        ...existingProject,
        name: normalizedTitle,
        updatedAt: now
      };
      await this.saveProject(updatedProject, { isolated: true });
    } else if (this.backendType === 'indexeddb') {
      const db = await this.openIdb();
      if (db && this.hasSummaryStore(db)) {
        await new Promise<void>((resolve) => {
          try {
            const tx = db.transaction(this.summaryStoreName, 'readwrite');
            const summaryStore = tx.objectStore(this.summaryStoreName);
            const getReq = summaryStore.get(cleanId);
            getReq.onsuccess = () => {
              const existingSummary = normalizeProjectSummary(getReq.result);
              if (existingSummary) {
                summaryStore.put({
                  ...existingSummary,
                  name: normalizedTitle,
                  updatedAt: now
                });
              }
              resolve();
            };
            getReq.onerror = () => resolve();
          } catch (err) {
            const _ignored = err;
            void _ignored;
            resolve();
          }
        });
      }
    } else if (this.backendType === 'localstorage') {
      const indexMap = this.readLocalStorageSummaryIndex();
      if (indexMap && indexMap.has(cleanId)) {
        const cur = indexMap.get(cleanId);
        if (cur) {
          indexMap.set(cleanId, { ...cur, name: normalizedTitle, updatedAt: now });
          this.writeLocalStorageSummaryIndex(indexMap);
        }
      }
    }

    return {
      ok: true,
      labId: cleanId,
      title: normalizedTitle,
      previousTitle,
      meta: updatedMeta
    };
  }

  public async saveDirectoryHandle(
    labId: string,
    handle: unknown,
    name?: string
  ): Promise<boolean> {
    if (!labId || typeof labId !== 'string' || !handle) return false;
    const inferredName =
      typeof name === 'string' && name.trim()
        ? name.trim()
        : isPlainRecord(handle) && typeof handle.name === 'string' && handle.name.trim()
          ? handle.name.trim()
          : undefined;
    const record: StoredDirectoryHandleRecord = {
      labId,
      handle,
      ...(inferredName ? { name: inferredName } : {}),
      savedAt: Date.now()
    };
    this.memoryDirectoryHandles.set(labId, record);

    if (this.preferredBackend !== 'memory' && isIndexedDbAvailable()) {
      const db = await this.openIdb();
      if (db && this.hasDirectoryHandlesStore(db)) {
        const saved = await new Promise<boolean>((resolve) => {
          try {
            const tx = db.transaction(this.directoryHandlesStoreName, 'readwrite');
            const store = tx.objectStore(this.directoryHandlesStoreName);
            const req = store.put(record);
            req.onsuccess = () => resolve(true);
            req.onerror = () => resolve(false);
          } catch (err) {
            const _ignored = err;
            void _ignored;
            resolve(false);
          }
        });
        if (saved) return true;
      }
    }
    return true;
  }

  public async loadDirectoryHandle(labId: string): Promise<StoredDirectoryHandleRecord | null> {
    if (!labId || typeof labId !== 'string') return null;

    if (this.preferredBackend !== 'memory' && isIndexedDbAvailable()) {
      const db = await this.openIdb();
      if (db && this.hasDirectoryHandlesStore(db)) {
        const loaded = await new Promise<StoredDirectoryHandleRecord | null>((resolve) => {
          try {
            const tx = db.transaction(this.directoryHandlesStoreName, 'readonly');
            const store = tx.objectStore(this.directoryHandlesStoreName);
            const req = store.get(labId);
            req.onsuccess = () => {
              const raw = req.result as StoredDirectoryHandleRecord | undefined;
              if (raw && typeof raw.labId === 'string' && raw.handle) {
                resolve(raw);
              } else {
                resolve(null);
              }
            };
            req.onerror = () => resolve(null);
          } catch (err) {
            const _ignored = err;
            void _ignored;
            resolve(null);
          }
        });
        if (loaded) {
          this.memoryDirectoryHandles.set(labId, loaded);
          return loaded;
        }
      }
    }

    return this.memoryDirectoryHandles.get(labId) ?? null;
  }

  public async deleteDirectoryHandle(labId: string): Promise<boolean> {
    if (!labId || typeof labId !== 'string') return false;
    let existed = this.memoryDirectoryHandles.delete(labId);

    if (this.preferredBackend !== 'memory' && isIndexedDbAvailable()) {
      const db = await this.openIdb();
      if (db && this.hasDirectoryHandlesStore(db)) {
        const idbDeleted = await new Promise<boolean>((resolve) => {
          try {
            const tx = db.transaction(this.directoryHandlesStoreName, 'readwrite');
            const store = tx.objectStore(this.directoryHandlesStoreName);
            const req = store.delete(labId);
            req.onsuccess = () => resolve(true);
            req.onerror = () => resolve(false);
          } catch (err) {
            const _ignored = err;
            void _ignored;
            resolve(false);
          }
        });
        existed = existed || idbDeleted;
      }
    }

    return existed;
  }

  private makeLocalHistoryKey(workspaceId: string, filePath: string): string {
    return `${workspaceId}\0${filePath}`;
  }

  private measureUtf8Bytes(text: string): number {
    try {
      if (typeof TextEncoder !== 'undefined') {
        return new TextEncoder().encode(text).byteLength;
      }
    } catch (err) {
      const _ignored = err;
      void _ignored;
    }
    return text.length * 2;
  }

  private normalizeLocalHistoryEntries(
    raw: unknown,
    workspaceId: string,
    filePath: string
  ): LocalHistoryEntry[] {
    if (!Array.isArray(raw)) return [];
    const normalized: LocalHistoryEntry[] = [];
    for (const item of raw) {
      if (!isPlainRecord(item)) continue;
      if (typeof item.id !== 'string' || !item.id.trim()) continue;
      if (typeof item.content !== 'string') continue;
      const ts =
        typeof item.timestamp === 'number' && Number.isFinite(item.timestamp) ? item.timestamp : 0;
      const size =
        typeof item.size === 'number' && Number.isFinite(item.size) && item.size >= 0
          ? item.size
          : this.measureUtf8Bytes(item.content);
      const source: LocalHistorySource =
        item.source === 'autosave' || item.source === 'restore' ? item.source : 'save';
      normalized.push({
        id: item.id,
        workspaceId:
          typeof item.workspaceId === 'string' && item.workspaceId.trim()
            ? item.workspaceId
            : workspaceId,
        filePath:
          typeof item.filePath === 'string' && item.filePath.trim() ? item.filePath : filePath,
        content: item.content,
        timestamp: ts,
        ...(typeof item.label === 'string' && item.label.trim() ? { label: item.label } : {}),
        source,
        size
      });
    }
    normalized.sort((a, b) => b.timestamp - a.timestamp);
    return normalized.slice(0, LOCAL_HISTORY_MAX_ENTRIES);
  }

  public async listLocalHistory(
    workspaceId: string,
    filePath: string
  ): Promise<LocalHistoryEntry[]> {
    const cleanWs = typeof workspaceId === 'string' ? workspaceId.trim() : '';
    const cleanPath = typeof filePath === 'string' ? filePath.trim().replace(/^\/+/, '') : '';
    if (!cleanWs || !cleanPath) return [];
    const key = this.makeLocalHistoryKey(cleanWs, cleanPath);

    if (this.preferredBackend !== 'memory' && isIndexedDbAvailable()) {
      const db = await this.openIdb();
      if (db && this.hasLocalHistoryStore(db)) {
        const loaded = await new Promise<LocalHistoryEntry[] | null>((resolve) => {
          try {
            const tx = db.transaction(this.localHistoryStoreName, 'readonly');
            const store = tx.objectStore(this.localHistoryStoreName);
            const req = store.get(key);
            req.onsuccess = () => {
              const raw = req.result as StoredLocalHistoryRecord | undefined;
              if (raw && Array.isArray(raw.entries)) {
                resolve(this.normalizeLocalHistoryEntries(raw.entries, cleanWs, cleanPath));
              } else {
                resolve(null);
              }
            };
            req.onerror = () => resolve(null);
          } catch (err) {
            const _ignored = err;
            void _ignored;
            resolve(null);
          }
        });
        if (loaded) {
          this.memoryLocalHistory.set(key, loaded.slice());
          return loaded.map((entry) => ({ ...entry }));
        }
      }
    }

    const mem = this.memoryLocalHistory.get(key) ?? [];
    return mem.map((entry) => ({ ...entry }));
  }

  public async saveLocalHistoryEntry(
    input: SaveLocalHistoryInput
  ): Promise<SaveLocalHistoryResult> {
    const cleanWs = input && typeof input.workspaceId === 'string' ? input.workspaceId.trim() : '';
    const cleanPath =
      input && typeof input.filePath === 'string' ? input.filePath.trim().replace(/^\/+/, '') : '';
    if (!cleanWs || !cleanPath || typeof input.content !== 'string') {
      return {
        ok: false,
        recorded: false,
        backend: 'memory',
        reason: 'Invalid local history entry parameters'
      };
    }

    const size = this.measureUtf8Bytes(input.content);
    const canUseIdb = this.preferredBackend !== 'memory' && isIndexedDbAvailable();
    if (size > LOCAL_HISTORY_MAX_BYTES) {
      return {
        ok: true,
        recorded: false,
        backend: canUseIdb ? 'indexeddb' : 'memory',
        reason: `File exceeds ${LOCAL_HISTORY_MAX_BYTES} byte Local History limit`
      };
    }

    const existing = await this.listLocalHistory(cleanWs, cleanPath);
    if (existing.length > 0 && existing[0].content === input.content) {
      return {
        ok: true,
        recorded: false,
        entry: { ...existing[0] },
        backend: canUseIdb ? 'indexeddb' : 'memory',
        reason: 'Identical to latest snapshot'
      };
    }

    const timestamp =
      typeof input.timestamp === 'number' && Number.isFinite(input.timestamp)
        ? input.timestamp
        : Date.now();
    this.localHistorySeq += 1;
    const source: LocalHistorySource =
      input.source === 'autosave' || input.source === 'restore' ? input.source : 'save';
    const entry: LocalHistoryEntry = {
      id:
        typeof input.id === 'string' && input.id.trim()
          ? input.id.trim()
          : `lh_${timestamp}_${this.localHistorySeq}`,
      workspaceId: cleanWs,
      filePath: cleanPath,
      content: input.content,
      timestamp,
      ...(typeof input.label === 'string' && input.label.trim()
        ? { label: input.label.trim() }
        : {}),
      source,
      size
    };

    const nextEntries = [entry, ...existing]
      .sort((a, b) => b.timestamp - a.timestamp)
      .slice(0, LOCAL_HISTORY_MAX_ENTRIES);
    const key = this.makeLocalHistoryKey(cleanWs, cleanPath);
    this.memoryLocalHistory.set(key, nextEntries.slice());

    if (canUseIdb) {
      const db = await this.openIdb();
      if (db && this.hasLocalHistoryStore(db)) {
        const record: StoredLocalHistoryRecord = {
          key,
          workspaceId: cleanWs,
          filePath: cleanPath,
          entries: nextEntries,
          updatedAt: timestamp
        };
        const idbResult = await new Promise<{ ok: boolean; reason?: string }>((resolve) => {
          try {
            const tx = db.transaction(this.localHistoryStoreName, 'readwrite');
            const store = tx.objectStore(this.localHistoryStoreName);
            const req = store.put(record);
            req.onsuccess = () => resolve({ ok: true });
            req.onerror = () =>
              resolve({
                ok: false,
                reason: formatStorageError(req.error, 'IndexedDB local_history write failed')
              });
          } catch (err) {
            resolve({
              ok: false,
              reason: formatStorageError(err, 'IndexedDB local_history transaction failed')
            });
          }
        });
        if (idbResult.ok) {
          return { ok: true, recorded: true, entry: { ...entry }, backend: 'indexeddb' };
        }
        return {
          ok: true,
          recorded: true,
          entry: { ...entry },
          backend: 'memory',
          reason: idbResult.reason
        };
      }
    }

    return { ok: true, recorded: true, entry: { ...entry }, backend: 'memory' };
  }

  public async clearLocalHistory(workspaceId: string, filePath: string): Promise<boolean> {
    const cleanWs = typeof workspaceId === 'string' ? workspaceId.trim() : '';
    const cleanPath = typeof filePath === 'string' ? filePath.trim().replace(/^\/+/, '') : '';
    if (!cleanWs || !cleanPath) return false;
    const key = this.makeLocalHistoryKey(cleanWs, cleanPath);
    let existed = this.memoryLocalHistory.delete(key);

    if (this.preferredBackend !== 'memory' && isIndexedDbAvailable()) {
      const db = await this.openIdb();
      if (db && this.hasLocalHistoryStore(db)) {
        const idbDeleted = await new Promise<boolean>((resolve) => {
          try {
            const tx = db.transaction(this.localHistoryStoreName, 'readwrite');
            const store = tx.objectStore(this.localHistoryStoreName);
            const req = store.delete(key);
            req.onsuccess = () => resolve(true);
            req.onerror = () => resolve(false);
          } catch (err) {
            const _ignored = err;
            void _ignored;
            resolve(false);
          }
        });
        existed = existed || idbDeleted;
      }
    }

    return existed;
  }
}

export function createWorkspaceStorage(options: WorkspaceStorageOptions = {}): WorkspaceStorage {
  return new WorkspaceStorage(options);
}

export const CodeLabWorkspaceStorage = {
  WORKSPACE_REGISTRY_KEY,
  MAX_WORKSPACE_TITLE_LENGTH,
  LOCAL_HISTORY_MAX_ENTRIES,
  LOCAL_HISTORY_MAX_BYTES,
  WorkspaceStorage,
  createWorkspaceStorage,
  listWorkspaces,
  getWorkspaceMeta,
  upsertWorkspaceMeta,
  removeWorkspaceMeta,
  hasWorkspaceData,
  createBlankWorkspaceId,
  createForkWorkspaceId,
  normalizeWorkspaceTitle,
  encodeBase64Bytes,
  decodeBase64Bytes
};

(globalThis as unknown as Record<string, unknown>).CodeLabWorkspaceStorage =
  CodeLabWorkspaceStorage;

export default {
  ...CodeLabWorkspaceStorage
};
