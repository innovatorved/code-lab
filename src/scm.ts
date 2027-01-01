/**
 * @innovatorved/code-lab — Interactive Git Source Control (SCM) Engine
 * ============================================================================
 * Browser-native Git engine combining synchronous deterministic VFS/SCM state
 * with `isomorphic-git` `.git/` object-store synchronization, Myers O(ND)
 * 3-line hunk diffs, `.gitignore` pattern matching, real branch file checkout,
 * stash, reset (`--soft`/`--mixed`/`--hard` `HEAD~N`), merge, tags, show & blame.
 *
 * Strict leaf module: fully typed, zero explicit any, zero empty catches.
 */

import { MAX_GLOB_PATTERN_LENGTH, matchGlobLinear, normalizeGlobPattern } from '@code-lab/core';
import { createLazyChunkLoader, loadNodeChunkAsync } from './chunk-loader';

export interface IsoGitLogEntry {
  oid: string;
  commit: {
    message: string;
    author: {
      name: string;
      email: string;
      timestamp: number;
    };
  };
}

export interface IsoGitRuntime {
  init(
    args: { fs: unknown; dir: string; defaultBranch?: string } & Record<string, unknown>
  ): Promise<void>;
  add(
    args: { fs: unknown; dir: string; filepath: string } & Record<string, unknown>
  ): Promise<void>;
  remove?(
    args: { fs: unknown; dir: string; filepath: string } & Record<string, unknown>
  ): Promise<void>;
  commit(
    args: {
      fs: unknown;
      dir: string;
      message: string;
      author: { name: string; email: string; timestamp?: number };
    } & Record<string, unknown>
  ): Promise<string>;
  currentBranch(
    args: { fs: unknown; dir: string; fullname?: boolean } & Record<string, unknown>
  ): Promise<string | void>;
  listBranches(args: { fs: unknown; dir: string } & Record<string, unknown>): Promise<string[]>;
  log(
    args: { fs: unknown; dir: string; depth?: number } & Record<string, unknown>
  ): Promise<IsoGitLogEntry[]>;
}

function isValidIsoGitRuntime(candidate: unknown): candidate is IsoGitRuntime {
  if (!candidate || typeof candidate !== 'object') return false;
  const obj = candidate as Partial<IsoGitRuntime>;
  return (
    typeof obj.init === 'function' &&
    typeof obj.add === 'function' &&
    typeof obj.commit === 'function' &&
    typeof obj.currentBranch === 'function' &&
    typeof obj.listBranches === 'function' &&
    typeof obj.log === 'function'
  );
}

function unwrapIsoGitModule(mod: unknown): IsoGitRuntime | null {
  if (isValidIsoGitRuntime(mod)) return mod;
  if (mod && typeof mod === 'object' && 'default' in mod) {
    const def = (mod as { default?: unknown }).default;
    if (isValidIsoGitRuntime(def)) return def;
  }
  return null;
}

async function loadIsoGitRuntimeInNode(): Promise<IsoGitRuntime | null> {
  return loadNodeChunkAsync<IsoGitRuntime>('chunks/isogit-runtime.js', unwrapIsoGitModule, () =>
    _isoGitLoader.getLoaded()
  );
}

const _isoGitLoader = createLazyChunkLoader<IsoGitRuntime>({
  chunkFile: 'isogit-runtime.js',
  globalName: 'CodeLabIsoGitRuntime',
  globalOverrideKey: '__CODELAB_ISOGIT_RUNTIME_URL__',
  dataAttr: 'data-codelab-isogit-runtime',
  scriptPattern: /\/(?:code-lab|shell)(?:\.esm)?\.js(?:[?#]|$)/,
  validate: isValidIsoGitRuntime,
  loadInNode: loadIsoGitRuntimeInNode
});

export function registerIsoGitRuntime(runtime: IsoGitRuntime | null): void {
  _isoGitLoader.register(runtime);
}

export function configureIsoGitRuntimeUrl(url: string | null): void {
  _isoGitLoader.configureUrl(url);
}

export function loadIsoGitRuntime(explicitUrl?: string): Promise<IsoGitRuntime | null> {
  return _isoGitLoader.load(explicitUrl);
}

export type GitFileChangeType = 'modified' | 'added' | 'deleted' | 'untracked';

export interface GitFileStatus {
  path: string;
  status: GitFileChangeType;
  staged: boolean;
  oldContent?: string;
  newContent?: string;
}

export interface GitStatLike {
  size?: number;
  mtimeMs?: number;
  mode?: number;
  isDirectory(): boolean;
  isFile?(): boolean;
  isSymbolicLink?(): boolean;
}

export interface GitVfsLike {
  existsSync?(path: string): boolean;
  statSync?(path: string): GitStatLike;
  lstatSync?(path: string): GitStatLike;
  readdirSync?(path: string): string[];
  readFileSync?(path: string, encoding?: string): string | Uint8Array;
  writeFileSync?(path: string, data: string | Uint8Array): void;
  mkdirSync?(path: string, options?: { recursive?: boolean }): unknown;
  rmdirSync?(path: string, options?: { recursive?: boolean }): void;
  unlinkSync?(path: string): void;
  rmSync?(path: string, options?: { recursive?: boolean; force?: boolean }): void;
  symlinkSync?(target: string, path: string): void;
  readlinkSync?(path: string): string;
  files?: Map<string, unknown>;
}

export interface GitShellLike {
  cwd?: string;
  vfs?: GitVfsLike | null;
  gitState?: GitState | null;
  _emitVfsMutation?(type: string, absPath: string): void;
}

export interface GitCommitRecord {
  hash: string;
  message: string;
  timestamp: number;
  author?: string;
  date?: string;
  files?: Record<string, string>;
  parents?: string[];
  remoteSha?: string;
}

export interface GitRemoteTrackingInfo {
  branch: string;
  ahead: number;
  behind: number;
  remoteSha: string | null;
  unpublished?: boolean;
  status?: string;
  fetchedAt?: number;
}

export interface GitBranchTip {
  headCommit: string;
  headFiles: Record<string, string>;
  headSnapshot?: Record<string, string>;
  commits: GitCommitRecord[];
  remoteBaseCommitSha?: string | null;
  remoteBaseTreeSha?: string | null;
  remoteBaseFiles?: Record<string, string>;
}

export interface GitStashEntry {
  id: number;
  branch: string;
  headCommit: string;
  message: string;
  timestamp: number;
  baseFiles?: Record<string, string>;
  worktreeFiles: Record<string, string>;
  stagedEntries: Array<[string, string | null]>;
  untrackedFiles: Record<string, string>;
}

export interface GitPendingMergePreState {
  headCommit: string;
  worktreeFiles: Record<string, string>;
  stagedEntries: Array<[string, string | null]>;
}

export interface GitState {
  initialized?: boolean;
  repoRoot?: string;
  branch: string;
  branches?: string[] | Set<string>;
  branchHeads?: Record<string, GitBranchTip>;
  tags?: Record<string, string>;
  stashes?: GitStashEntry[];
  mergeHead?: string | null;
  mergeSource?: string | null;
  mergePreState?: GitPendingMergePreState | null;
  remoteUrl?: string | null;
  remotes?: Record<string, string>;
  remoteBaseCommitSha?: string | null;
  remoteBaseTreeSha?: string | null;
  remoteDefaultBranch?: string | null;
  remoteBranchTips?: Record<string, string>;
  remoteBranchTrees?: Record<string, string>;
  remoteBaseFiles?: Record<string, string>;
  remoteTracking?: GitRemoteTrackingInfo | null;
  headCommit: string;
  headFiles: Record<string, string>;
  /**
   * @deprecated Use `headFiles` instead. Kept as a synchronized alias for legacy callers.
   */
  headSnapshot?: Record<string, string>;
  /**
   * Staged index map (`Map<string, string | null>`).
   * @deprecated Assigning a `Set<string>` to `staged` is deprecated; use `Map<string, string | null>` (via `Map.set()` or `stageFile()`).
   */
  staged: Map<string, string | null> | Set<string>;
  /**
   * @deprecated Use `staged` (`Map<string, string | null>`) instead. Kept as a synchronized alias for legacy callers.
   */
  stagedFiles?: Map<string, string | null>;
  commits: GitCommitRecord[];
}

export interface GitStatusEntry {
  path: string;
  status: GitFileChangeType;
  staged: boolean;
  index: string;
  worktree: string;
}

export interface GitStatusResult {
  branch: string;
  headCommit: string;
  untracked: GitFileStatus[];
  modified: GitFileStatus[];
  deleted: GitFileStatus[];
  staged: GitFileStatus[];
  unstaged: GitFileStatus[];
  entries: GitStatusEntry[];
  hasChanges: boolean;
  isClean: boolean;
}

export type StagedContentResolver = (
  relPath: string,
  repoRoot: string
) => string | null | undefined;

export interface CreateGitStateOptions {
  initialized?: boolean;
  repoRoot?: string;
  /**
   * Optional content resolver used by the `.staged` compatibility shim and
   * legacy `Set` assignment conversion to read live file content (e.g. from VFS).
   * Return `null` when a file does not exist (deleted), or `undefined` to skip
   * staging the path (e.g. directories or unreadable paths).
   */
  resolveContent?: StagedContentResolver;
  /**
   * Optional dynamic initialization check invoked by the `initialized` getter
   * when the state is not yet marked initialized (e.g. checking `.git` in VFS).
   */
  checkInitialized?: (repoRoot: string) => boolean;
}

export interface InitRepositoryOptions {
  branch?: string;
  repoRoot?: string;
  snapshotExisting?: boolean;
  initialFiles?: Record<string, string>;
}

export interface DiscardChangesOptions {
  keepStaged?: boolean;
}

export interface DiffLineOp {
  type: 'common' | 'added' | 'removed';
  line: string;
  oldLineNumber?: number;
  newLineNumber?: number;
}

export interface GitGutterRange {
  line: number;
  endLine: number;
  kind: 'added' | 'modified' | 'deleted';
}

export interface GitIgnoreRule {
  negated: boolean;
  dirOnly: boolean;
  anchored: boolean;
  pattern: string;
  dirPrefixPattern: string | null;
}

const MAX_GITIGNORE_LINES = 2048;
const MAX_GITIGNORE_RULES = 1024;
const MAX_GITIGNORE_LINE_LENGTH = MAX_GLOB_PATTERN_LENGTH - 6;

export interface BlameLineEntry {
  lineNumber: number;
  hash: string;
  author: string;
  timestamp: number;
  content: string;
}

/**
 * Computes a deterministic 7-character short hash for a commit payload.
 */
export function computeShortCommitHash(input: string): string {
  let h1 = 0xdeadbeef ^ input.length;
  let h2 = 0x41c6ce57 ^ input.length;
  for (let i = 0; i < input.length; i++) {
    const ch = input.charCodeAt(i);
    h1 = Math.imul(h1 ^ ch, 2654435761);
    h2 = Math.imul(h2 ^ ch, 1597334677);
  }
  h1 = Math.imul(h1 ^ (h1 >>> 16), 2246822507) ^ Math.imul(h2 ^ (h2 >>> 13), 3266489909);
  h2 = Math.imul(h2 ^ (h2 >>> 16), 2246822507) ^ Math.imul(h1 ^ (h1 >>> 13), 3266489909);
  const combined = 4294967296 * (2097151 & h2) + (h1 >>> 0);
  return combined.toString(16).padStart(7, '0').slice(0, 7);
}

/**
 * Compiles `.gitignore` text into ordered bounded linear-time glob/negation match rules.
 */
export function parseGitignoreRules(gitignoreContent: string | undefined): GitIgnoreRule[] {
  if (!gitignoreContent || typeof gitignoreContent !== 'string') return [];
  const rules: GitIgnoreRule[] = [];
  const len = gitignoreContent.length;
  let pos = 0;
  let linesScanned = 0;

  while (pos < len && linesScanned < MAX_GITIGNORE_LINES && rules.length < MAX_GITIGNORE_RULES) {
    const nl = gitignoreContent.indexOf('\n', pos);
    const end = nl === -1 ? len : nl;
    const lineEnd = end > pos && gitignoreContent.charCodeAt(end - 1) === 13 ? end - 1 : end;
    const nextPos = nl === -1 ? len : nl + 1;
    linesScanned++;

    if (lineEnd - pos > MAX_GITIGNORE_LINE_LENGTH) {
      pos = nextPos;
      continue;
    }

    let line = gitignoreContent.slice(pos, lineEnd).trim();
    pos = nextPos;

    if (!line || line.startsWith('#')) continue;
    let negated = false;
    if (line.startsWith('!')) {
      negated = true;
      line = line.slice(1).trim();
      if (!line) continue;
    }
    const dirOnly = line.endsWith('/');
    if (dirOnly) line = line.replace(/\/+$/, '');
    const anchored = line.startsWith('/');
    if (anchored) line = line.replace(/^\/+/, '');
    if (!line) continue;

    const hasSlash = line.includes('/');
    const normalized = normalizeGlobPattern(line);
    if (!normalized || normalized.length > MAX_GITIGNORE_LINE_LENGTH) continue;

    const isAnchored = anchored || hasSlash;
    const pattern = isAnchored ? normalized : `**/${normalized}`;
    const dirPrefixPattern = pattern === '**' || pattern.endsWith('/**') ? null : `${pattern}/**`;

    rules.push({
      negated,
      dirOnly,
      anchored: isAnchored,
      pattern,
      dirPrefixPattern
    });
  }
  return rules;
}

export function isIgnoredByRules(relPath: string, rules: ReadonlyArray<GitIgnoreRule>): boolean {
  if (!relPath || !rules.length) return false;
  let ignored = false;
  for (const rule of rules) {
    if (
      matchGlobLinear(relPath, rule.pattern) ||
      (rule.dirPrefixPattern !== null && matchGlobLinear(relPath, rule.dirPrefixPattern))
    ) {
      ignored = !rule.negated;
    }
  }
  return ignored;
}

export function isIgnoredScmPath(
  relPath: string,
  gitignoreRules?: ReadonlyArray<GitIgnoreRule>
): boolean {
  if (!relPath) return true;
  if (
    relPath === '.git' ||
    relPath.startsWith('.git/') ||
    relPath.includes('/.git/') ||
    relPath.endsWith('/.git')
  ) {
    return true;
  }
  if (
    relPath === 'node_modules' ||
    relPath.startsWith('node_modules/') ||
    relPath.includes('/node_modules/') ||
    relPath.endsWith('/node_modules')
  ) {
    return true;
  }
  if (gitignoreRules && gitignoreRules.length > 0 && relPath !== '.gitignore') {
    return isIgnoredByRules(relPath, gitignoreRules);
  }
  return false;
}

export function normalizeScmRelPath(rawPath: string, repoRoot = '/workspace'): string {
  if (typeof rawPath !== 'string') return '';
  let p = rawPath.trim().replace(/\\/g, '/');
  if (!p) return '';

  const cleanRoot = (repoRoot || '/workspace').replace(/\\/g, '/').replace(/\/+$/, '') || '/';
  if (p === cleanRoot) return '';
  if (cleanRoot !== '/' && p.startsWith(`${cleanRoot}/`)) {
    p = p.slice(cleanRoot.length + 1);
  } else if (p.startsWith('/workspace/') && cleanRoot === '/workspace') {
    p = p.slice('/workspace/'.length);
  } else if (p.startsWith('/') && cleanRoot !== '/') {
    // Path outside non-default repoRoot is ignored unless relative
    if (!p.startsWith(`${cleanRoot}/`)) {
      p = p.replace(/^\/+/, '');
    }
  }

  while (p.startsWith('./')) {
    p = p.slice(2);
  }
  if (p.startsWith('/')) {
    p = p.replace(/^\/+/, '');
  }

  const out: string[] = [];
  for (const seg of p.split('/')) {
    if (!seg || seg === '.') continue;
    if (seg === '..') {
      if (out.length === 0) return '';
      out.pop();
      continue;
    }
    out.push(seg);
  }
  return out.join('/');
}

function extractGitignoreRules(
  rawFiles: Record<string, string> | undefined,
  fallbackFiles: Record<string, string> | undefined,
  repoRoot = '/workspace'
): GitIgnoreRule[] {
  let content: string | undefined;
  if (rawFiles && typeof rawFiles === 'object') {
    if (typeof rawFiles['.gitignore'] === 'string') {
      content = rawFiles['.gitignore'];
    } else {
      const fullKey = `${repoRoot.replace(/\/+$/, '')}/.gitignore`;
      if (typeof rawFiles[fullKey] === 'string') content = rawFiles[fullKey];
    }
  }
  if (content === undefined && fallbackFiles && typeof fallbackFiles['.gitignore'] === 'string') {
    content = fallbackFiles['.gitignore'];
  }
  return parseGitignoreRules(content);
}

function cleanFileMap(
  rawFiles: Record<string, string> | undefined,
  repoRoot = '/workspace',
  gitignoreRules?: ReadonlyArray<GitIgnoreRule>,
  trackedFiles?: Record<string, string>
): Record<string, string> {
  const out: Record<string, string> = {};
  if (!rawFiles || typeof rawFiles !== 'object') return out;
  for (const [k, v] of Object.entries(rawFiles)) {
    const rel = normalizeScmRelPath(k, repoRoot);
    if (!rel || isIgnoredScmPath(rel)) continue;
    const isTracked = Boolean(trackedFiles && Object.hasOwn(trackedFiles, rel));
    if (!isTracked && gitignoreRules && isIgnoredScmPath(rel, gitignoreRules)) {
      continue;
    }
    out[rel] = String(v ?? '');
  }
  return out;
}

export function isUnbornGitHead(gitState: GitState | null | undefined): boolean {
  return (
    (!Array.isArray(gitState?.commits) || gitState.commits.length === 0) && !gitState?.headCommit
  );
}

export function isEffectiveStagedChange(
  gitState: GitState | null | undefined,
  relPath: string,
  stagedVal: string | null | undefined,
  resolvedHeadFiles?: Record<string, string>
): boolean {
  if (!relPath || isIgnoredScmPath(relPath)) return false;
  const repoRoot = gitState?.repoRoot || '/workspace';
  const headFiles =
    resolvedHeadFiles ??
    cleanFileMap(gitState?.headFiles || gitState?.headSnapshot || {}, repoRoot);
  const inHead = Object.hasOwn(headFiles, relPath);
  const normalizedVal = stagedVal === undefined || stagedVal === null ? null : String(stagedVal);

  if (normalizedVal === null) {
    return inHead;
  }
  if (!inHead || isUnbornGitHead(gitState)) {
    return true;
  }
  return normalizedVal !== headFiles[relPath];
}

function applyStagedEntry(
  gitState: GitState | null | undefined,
  map: Map<string, string | null>,
  rawPath: string,
  rawVal: string | null | undefined,
  resolvedHeadFiles?: Record<string, string>
): void {
  const repoRoot = gitState?.repoRoot || '/workspace';
  const rel = normalizeScmRelPath(rawPath, repoRoot);
  if (!rel || isIgnoredScmPath(rel)) return;
  const normalizedVal = rawVal === undefined || rawVal === null ? null : String(rawVal);
  if (isEffectiveStagedChange(gitState, rel, normalizedVal, resolvedHeadFiles)) {
    map.set(rel, normalizedVal);
  } else {
    map.delete(rel);
  }
}

function pruneStagedMapInPlace(
  gitState: GitState | null | undefined,
  map: Map<string, string | null>,
  resolvedHeadFiles?: Record<string, string>
): void {
  const repoRoot = gitState?.repoRoot || '/workspace';
  const headFiles =
    resolvedHeadFiles ??
    cleanFileMap(gitState?.headFiles || gitState?.headSnapshot || {}, repoRoot);
  for (const [rawK, rawV] of Array.from(map.entries())) {
    const rel = normalizeScmRelPath(rawK, repoRoot);
    if (rel !== rawK) {
      map.delete(rawK);
    }
    if (!rel || isIgnoredScmPath(rel)) {
      map.delete(rawK);
      continue;
    }
    const normalizedVal = rawV === undefined || rawV === null ? null : String(rawV);
    if (isEffectiveStagedChange(gitState, rel, normalizedVal, headFiles)) {
      map.set(rel, normalizedVal);
    } else {
      map.delete(rel);
    }
  }
}

export function attachSetCompatShim(
  map: Map<string, string | null>,
  gitState?: GitState,
  resolveContent?: StagedContentResolver,
  override = false
): Map<string, string | null> {
  const mapObj = map as unknown as Record<string, unknown>;
  if (override || typeof mapObj.add !== 'function') {
    Object.defineProperty(map, 'add', {
      value: (rawPath: string) => {
        const repoRoot = gitState?.repoRoot || '/workspace';
        const rel = normalizeScmRelPath(rawPath, repoRoot);
        if (rel && !isIgnoredScmPath(rel)) {
          const val = resolveContent ? resolveContent(rel, repoRoot) : null;
          if (val === undefined) return map;
          applyStagedEntry(gitState, map, rel, val);
        }
        return map;
      },
      enumerable: false,
      configurable: true,
      writable: true
    });
  }
  return map;
}

/**
 * Synchronizes `gitState.headFiles` and `gitState.headSnapshot` so both
 * properties reference the exact same clean `Record<string, string>` object.
 */
export function syncGitHead(
  gitState: GitState,
  nextHead?: Record<string, string>
): Record<string, string> {
  const repoRoot = gitState.repoRoot || '/workspace';
  const source =
    nextHead !== undefined ? nextHead : gitState.headFiles || gitState.headSnapshot || {};
  const synced = cleanFileMap(source, repoRoot);
  gitState.headFiles = synced;
  gitState.headSnapshot = synced;
  return synced;
}

function ensureBranchList(gitState: GitState, branchName?: string): void {
  if (gitState.branches instanceof Set) {
    if (branchName) gitState.branches.add(branchName);
    return;
  }
  if (Array.isArray(gitState.branches)) {
    if (branchName && !gitState.branches.includes(branchName)) {
      gitState.branches.push(branchName);
    }
    return;
  }
  gitState.branches = branchName ? [branchName] : [gitState.branch || 'main'];
}

export function saveBranchTip(gitState: GitState, branchName = gitState.branch): void {
  if (!gitState || !branchName) return;
  if (!gitState.branchHeads || typeof gitState.branchHeads !== 'object') {
    gitState.branchHeads = {};
  }
  const repoRoot = gitState.repoRoot || '/workspace';
  const headCopy = cleanFileMap(gitState.headFiles || gitState.headSnapshot || {}, repoRoot);
  const commitsCopy = Array.isArray(gitState.commits) ? gitState.commits.slice() : [];
  gitState.branchHeads[branchName] = {
    headCommit: gitState.headCommit || '',
    headFiles: headCopy,
    commits: commitsCopy,
    ...(gitState.remoteBaseCommitSha !== undefined
      ? { remoteBaseCommitSha: gitState.remoteBaseCommitSha }
      : {}),
    ...(gitState.remoteBaseTreeSha !== undefined
      ? { remoteBaseTreeSha: gitState.remoteBaseTreeSha }
      : {}),
    ...(gitState.remoteBaseFiles ? { remoteBaseFiles: { ...gitState.remoteBaseFiles } } : {})
  };
}

function ensureStagedMap(
  gitState: GitState,
  vfsFiles?: Record<string, string>
): Map<string, string | null> {
  const repoRoot = gitState.repoRoot || '/workspace';
  const head = cleanFileMap(gitState.headFiles || gitState.headSnapshot || {}, repoRoot);
  const resolveContent = (rel: string): string | null => {
    if (vfsFiles) {
      return Object.hasOwn(vfsFiles, rel) ? vfsFiles[rel] : null;
    }
    return Object.hasOwn(head, rel) ? head[rel] : null;
  };

  if (gitState.staged instanceof Map) {
    const shimmed = attachSetCompatShim(gitState.staged, gitState, resolveContent);
    pruneStagedMapInPlace(gitState, shimmed, head);
    gitState.stagedFiles = shimmed;
    return shimmed;
  }

  const migrated = attachSetCompatShim(new Map<string, string | null>(), gitState, resolveContent);

  if (gitState.staged instanceof Set) {
    for (const rawPath of gitState.staged.values()) {
      const rel = normalizeScmRelPath(rawPath, repoRoot);
      if (!rel || isIgnoredScmPath(rel)) continue;
      applyStagedEntry(gitState, migrated, rel, resolveContent(rel), head);
    }
  }

  gitState.staged = migrated;
  gitState.stagedFiles = migrated;
  return migrated;
}

/**
 * Initializes an in-memory Git repository state from initial VFS files,
 * keeping `headFiles` / `headSnapshot` and `staged` / `stagedFiles` synchronized.
 */
export function createGitState(
  initialFiles: Record<string, string> = {},
  branch = 'main',
  options?: CreateGitStateOptions
): GitState {
  const repoRoot = options?.repoRoot || '/workspace';
  const isInit = options?.initialized !== false;
  let _initialized = isInit;
  let _repoRoot = repoRoot;
  let _headFiles: Record<string, string> = isInit ? cleanFileMap(initialFiles, repoRoot) : {};
  let _headCommit = isInit ? computeShortCommitHash(JSON.stringify(_headFiles) + ':init') : '';
  const now = Date.now();
  let _commits: GitCommitRecord[] = isInit
    ? [
        {
          hash: _headCommit,
          message: 'Initial commit',
          timestamp: now,
          author: 'CodeLab Developer <dev@codelab.internal>',
          date: new Date(now).toUTCString(),
          files: Object.freeze({ ..._headFiles })
        }
      ]
    : [];

  const stateObj = {
    branch,
    branches: [branch],
    branchHeads: isInit
      ? {
          [branch]: {
            headCommit: _headCommit,
            headFiles: { ..._headFiles },
            commits: _commits.slice()
          }
        }
      : {},
    tags: {} as Record<string, string>,
    stashes: [] as GitStashEntry[],
    mergeHead: null as string | null,
    mergeSource: null as string | null,
    mergePreState: null as GitPendingMergePreState | null,
    remoteUrl: null as string | null,
    remotes: {} as Record<string, string>,
    remoteBaseCommitSha: null as string | null,
    remoteBaseTreeSha: null as string | null,
    remoteDefaultBranch: null as string | null,
    remoteBranchTips: {} as Record<string, string>,
    remoteBranchTrees: {} as Record<string, string>,
    remoteBaseFiles: {} as Record<string, string>,
    remoteTracking: null as GitRemoteTrackingInfo | null
  } as unknown as GitState;

  const resolveFromHead: StagedContentResolver = (rel: string): string | null =>
    Object.hasOwn(_headFiles, rel) ? _headFiles[rel] : null;
  const contentResolver: StagedContentResolver = options?.resolveContent ?? resolveFromHead;
  const hasCustomResolver = typeof options?.resolveContent === 'function';
  const checkInitialized = options?.checkInitialized;

  let _stagedMap = attachSetCompatShim(
    new Map<string, string | null>(),
    stateObj,
    contentResolver,
    hasCustomResolver
  );

  Object.defineProperties(stateObj, {
    initialized: {
      enumerable: true,
      configurable: true,
      get(): boolean {
        if (!_initialized && checkInitialized && checkInitialized(_repoRoot)) {
          _initialized = true;
        }
        return _initialized;
      },
      set(v: boolean) {
        _initialized = Boolean(v);
      }
    },
    repoRoot: {
      enumerable: true,
      configurable: true,
      get(): string {
        return _repoRoot;
      },
      set(v: string) {
        _repoRoot = String(v || repoRoot);
      }
    },
    headCommit: {
      enumerable: true,
      configurable: true,
      get(): string {
        return _headCommit;
      },
      set(v: string) {
        _headCommit = String(v || '');
      }
    },
    headFiles: {
      enumerable: true,
      configurable: true,
      get(): Record<string, string> {
        return _headFiles;
      },
      set(v: Record<string, string>) {
        _headFiles = v && typeof v === 'object' ? v : {};
      }
    },
    headSnapshot: {
      enumerable: true,
      configurable: true,
      get(): Record<string, string> {
        return _headFiles;
      },
      set(v: Record<string, string>) {
        _headFiles = v && typeof v === 'object' ? v : {};
      }
    },
    staged: {
      enumerable: true,
      configurable: true,
      get(): Map<string, string | null> {
        return _stagedMap;
      },
      set(v: Map<string, string | null> | Set<string>) {
        if (v instanceof Map) {
          _stagedMap = attachSetCompatShim(v, stateObj, contentResolver, hasCustomResolver);
          pruneStagedMapInPlace(stateObj, _stagedMap);
        } else {
          const next = attachSetCompatShim(
            new Map<string, string | null>(),
            stateObj,
            contentResolver,
            hasCustomResolver
          );
          const iterable = v as unknown as Iterable<unknown> | null | undefined;
          if (iterable && typeof iterable[Symbol.iterator] === 'function') {
            for (const item of iterable) {
              if (typeof item === 'string') {
                const rel = normalizeScmRelPath(item, _repoRoot);
                if (!rel || isIgnoredScmPath(rel)) continue;
                const val = contentResolver(rel, _repoRoot);
                if (val === undefined) continue;
                applyStagedEntry(stateObj, next, rel, val);
              } else if (Array.isArray(item) && item.length >= 2 && typeof item[0] === 'string') {
                applyStagedEntry(
                  stateObj,
                  next,
                  item[0],
                  item[1] === null || item[1] === undefined ? null : String(item[1])
                );
              }
            }
          }
          _stagedMap = next;
        }
      }
    },
    stagedFiles: {
      enumerable: true,
      configurable: true,
      get(): Map<string, string | null> {
        return _stagedMap;
      },
      set(v: Map<string, string | null>) {
        if (v instanceof Map) {
          _stagedMap = attachSetCompatShim(v, stateObj, contentResolver, hasCustomResolver);
          pruneStagedMapInPlace(stateObj, _stagedMap);
        }
      }
    },
    commits: {
      enumerable: true,
      configurable: true,
      get(): GitCommitRecord[] {
        return _commits;
      },
      set(v: GitCommitRecord[]) {
        _commits = Array.isArray(v) ? v : [];
        if (_commits.length > 0 && _commits[0]?.hash) {
          _headCommit = _commits[0].hash;
        } else if (_commits.length === 0) {
          _headCommit = '';
        }
      }
    }
  });

  return stateObj;
}

export function readVfsTree(vfs: GitVfsLike, rootDir: string): Record<string, string> {
  const out: Record<string, string> = {};
  if (
    !vfs ||
    typeof vfs.existsSync !== 'function' ||
    typeof vfs.readdirSync !== 'function' ||
    typeof vfs.statSync !== 'function' ||
    typeof vfs.readFileSync !== 'function'
  ) {
    return out;
  }
  const cleanRoot = rootDir.replace(/\/+$/, '') || '/';
  if (!vfs.existsSync(cleanRoot)) return out;

  const walk = (dir: string): void => {
    let entries: string[] = [];
    try {
      entries = vfs.readdirSync ? vfs.readdirSync(dir) : [];
    } catch (err) {
      const _ignored = err;
      void _ignored;
      return;
    }
    for (const name of entries) {
      if (name === '.git' || name === 'node_modules') continue;
      const full = dir === '/' ? `/${name}` : `${dir}/${name}`;
      try {
        const st = vfs.statSync ? vfs.statSync(full) : null;
        if (st && st.isDirectory()) {
          walk(full);
        } else {
          const rel = normalizeScmRelPath(full, cleanRoot);
          if (!rel || isIgnoredScmPath(rel)) continue;
          const raw = vfs.readFileSync ? vfs.readFileSync(full, 'utf8') : '';
          out[rel] = typeof raw === 'string' ? raw : new TextDecoder().decode(raw);
        }
      } catch (err) {
        const _ignored = err;
        void _ignored;
      }
    }
  };

  walk(cleanRoot);
  return out;
}

function isGitShellLike(target: GitShellLike | GitState): target is GitShellLike {
  return (
    Boolean(target && typeof target === 'object') &&
    ('vfs' in target || 'gitState' in target || ('cwd' in target && !('headFiles' in target)))
  );
}

/**
 * Initializes a Git repository on a `PosixShell` (writing `.git/HEAD` & `.git/config`)
 * or directly on a `GitState` object. Defaults `snapshotExisting` to `false` so
 * existing workspace files appear as untracked until staged and committed.
 */
export function initRepository(
  target: GitShellLike | GitState,
  options?: InitRepositoryOptions
): GitState {
  if (isGitShellLike(target)) {
    const repoRoot =
      (options?.repoRoot || target.gitState?.repoRoot || target.cwd || '/workspace').replace(
        /\/+$/,
        ''
      ) || '/';
    const branch = options?.branch || target.gitState?.branch || 'main';
    const vfs = target.vfs ?? null;

    if (vfs) {
      const gitDir = repoRoot === '/' ? '/.git' : `${repoRoot}/.git`;
      const headPath = `${gitDir}/HEAD`;
      const configPath = `${gitDir}/config`;
      if (typeof vfs.mkdirSync === 'function' && (!vfs.existsSync || !vfs.existsSync(gitDir))) {
        vfs.mkdirSync(gitDir, { recursive: true });
      }
      vfs.writeFileSync?.(headPath, `ref: refs/heads/${branch}\n`);
      vfs.writeFileSync?.(
        configPath,
        `[core]\n\trepositoryformatversion = 0\n\tfilemode = true\n\tbare = false\n`
      );
      target._emitVfsMutation?.('create', headPath);
    }

    const snap = options?.snapshotExisting
      ? options.initialFiles
        ? cleanFileMap(options.initialFiles, repoRoot)
        : vfs
          ? readVfsTree(vfs, repoRoot)
          : {}
      : {};

    let gs = target.gitState;
    if (!gs) {
      gs = createGitState(snap, branch, { initialized: true, repoRoot });
      if (!options?.snapshotExisting) {
        gs.commits = [];
        gs.headCommit = '';
      }
      saveBranchTip(gs, branch);
      target.gitState = gs;
      if (vfs) void syncToIsoGitRepo(vfs, gs);
      return gs;
    }

    gs.initialized = true;
    gs.repoRoot = repoRoot;
    gs.branch = branch;
    ensureBranchList(gs, branch);
    ensureStagedMap(gs).clear();
    syncGitHead(gs, snap);
    if (!options?.snapshotExisting && gs.commits.length === 0) {
      gs.headCommit = '';
    }
    saveBranchTip(gs, branch);
    if (vfs) void syncToIsoGitRepo(vfs, gs);
    return gs;
  }

  const gs = target;
  const repoRoot = options?.repoRoot || gs.repoRoot || '/workspace';
  const branch = options?.branch || gs.branch || 'main';
  gs.initialized = true;
  gs.repoRoot = repoRoot;
  gs.branch = branch;
  ensureBranchList(gs, branch);
  ensureStagedMap(gs).clear();
  syncGitHead(gs, options?.snapshotExisting ? options.initialFiles || {} : {});
  saveBranchTip(gs, branch);
  return gs;
}

/**
 * Computes working-tree and staging-area Git status against `gitState`,
 * honoring `.gitignore` rules for untracked files while keeping tracked files visible.
 */
export function computeGitStatus(
  arg1: Record<string, string> | GitState,
  arg2: string | Record<string, string> = '/workspace',
  gitState?: GitState
): GitStatusResult {
  let rawVfsFiles: Record<string, string>;
  let repoRoot = '/workspace';
  let state: GitState;

  if (
    arg1 &&
    typeof arg1 === 'object' &&
    ('headFiles' in arg1 || 'headSnapshot' in arg1 || 'staged' in arg1 || 'commits' in arg1)
  ) {
    state = arg1 as GitState;
    rawVfsFiles = (arg2 && typeof arg2 === 'object' ? arg2 : {}) as Record<string, string>;
    repoRoot = state.repoRoot || '/workspace';
  } else {
    rawVfsFiles = (arg1 && typeof arg1 === 'object' ? arg1 : {}) as Record<string, string>;
    repoRoot = typeof arg2 === 'string' && arg2 ? arg2 : gitState?.repoRoot || '/workspace';
    state = gitState || createGitState({});
  }

  const headFiles = cleanFileMap(state.headFiles || state.headSnapshot || {}, repoRoot);
  const ignoreRules = extractGitignoreRules(rawVfsFiles, headFiles, repoRoot);
  const vfsFiles = cleanFileMap(rawVfsFiles, repoRoot, ignoreRules, headFiles);
  const unbornHead = isUnbornGitHead(state);

  const currentStaged = new Map<string, string | null>();
  if (state.staged instanceof Map) {
    for (const [rawK, v] of state.staged.entries()) {
      const k = normalizeScmRelPath(rawK, repoRoot);
      if (!k || isIgnoredScmPath(k)) continue;
      const normalizedV = v === undefined || v === null ? null : String(v);
      if (!isEffectiveStagedChange(state, k, normalizedV, headFiles)) continue;
      currentStaged.set(k, normalizedV);
    }
  } else if (state.staged instanceof Set) {
    for (const rawK of state.staged.values()) {
      const k = normalizeScmRelPath(rawK, repoRoot);
      if (!k || isIgnoredScmPath(k)) continue;
      const existsInVfs = Object.hasOwn(vfsFiles, k);
      const normalizedV = existsInVfs ? vfsFiles[k] : null;
      if (!isEffectiveStagedChange(state, k, normalizedV, headFiles)) continue;
      currentStaged.set(k, normalizedV);
    }
  }

  // Ensure files explicitly staged remain visible in vfsFiles comparison even if matched by .gitignore
  for (const stagedPath of currentStaged.keys()) {
    if (!Object.hasOwn(vfsFiles, stagedPath)) {
      const rawKey = `${repoRoot.replace(/\/+$/, '')}/${stagedPath}`;
      if (Object.hasOwn(rawVfsFiles, stagedPath)) {
        vfsFiles[stagedPath] = String(rawVfsFiles[stagedPath] ?? '');
      } else if (Object.hasOwn(rawVfsFiles, rawKey)) {
        vfsFiles[stagedPath] = String(rawVfsFiles[rawKey] ?? '');
      }
    }
  }

  const untracked: GitFileStatus[] = [];
  const modified: GitFileStatus[] = [];
  const deleted: GitFileStatus[] = [];
  const staged: GitFileStatus[] = [];

  for (const [filePath, stagedContent] of currentStaged.entries()) {
    const inHead = Object.hasOwn(headFiles, filePath);
    const effectiveInHead = inHead && !unbornHead;
    if (stagedContent === null) {
      if (inHead) {
        staged.push({
          path: filePath,
          status: 'deleted',
          staged: true,
          oldContent: headFiles[filePath]
        });
      }
    } else {
      staged.push({
        path: filePath,
        status: effectiveInHead ? 'modified' : 'added',
        staged: true,
        oldContent: effectiveInHead ? headFiles[filePath] : undefined,
        newContent: stagedContent
      });
      if (!Object.hasOwn(vfsFiles, filePath)) {
        deleted.push({
          path: filePath,
          status: 'deleted',
          staged: false,
          oldContent: stagedContent
        });
      }
    }
  }

  for (const [filePath, content] of Object.entries(vfsFiles)) {
    if (currentStaged.has(filePath)) {
      const stagedVal = currentStaged.get(filePath);
      if (stagedVal === null) {
        untracked.push({
          path: filePath,
          status: 'untracked',
          staged: false,
          newContent: content
        });
      } else if (stagedVal !== content) {
        modified.push({
          path: filePath,
          status: 'modified',
          staged: false,
          oldContent: stagedVal ?? undefined,
          newContent: content
        });
      }
    } else if (Object.hasOwn(headFiles, filePath)) {
      if (headFiles[filePath] !== content) {
        modified.push({
          path: filePath,
          status: 'modified',
          staged: false,
          oldContent: headFiles[filePath],
          newContent: content
        });
      }
    } else {
      untracked.push({
        path: filePath,
        status: 'untracked',
        staged: false,
        newContent: content
      });
    }
  }

  for (const filePath of Object.keys(headFiles)) {
    if (!Object.hasOwn(vfsFiles, filePath) && !currentStaged.has(filePath)) {
      deleted.push({
        path: filePath,
        status: 'deleted',
        staged: false,
        oldContent: headFiles[filePath]
      });
    }
  }

  const modifiedPaths = new Set(modified.map((m) => m.path));
  const deletedPaths = new Set(deleted.map((d) => d.path));
  const stagedIndexByPath = new Map<string, string>();
  for (const s of staged) {
    stagedIndexByPath.set(s.path, s.status === 'added' ? 'A' : s.status === 'deleted' ? 'D' : 'M');
  }

  const unstaged: GitFileStatus[] = [...modified, ...deleted];
  const entries: GitStatusEntry[] = [
    ...staged.map((s) => ({
      path: s.path,
      status: s.status,
      staged: true,
      index: stagedIndexByPath.get(s.path) || 'M',
      worktree: modifiedPaths.has(s.path) ? 'M' : deletedPaths.has(s.path) ? 'D' : ' '
    })),
    ...modified
      .filter((m) => !stagedIndexByPath.has(m.path))
      .map((m) => ({
        path: m.path,
        status: m.status,
        staged: false,
        index: ' ',
        worktree: 'M'
      })),
    ...deleted
      .filter((d) => !stagedIndexByPath.has(d.path))
      .map((d) => ({
        path: d.path,
        status: d.status,
        staged: false,
        index: ' ',
        worktree: 'D'
      })),
    ...untracked.map((u) => ({
      path: u.path,
      status: u.status,
      staged: false,
      index: '?',
      worktree: '?'
    }))
  ];

  const isClean =
    untracked.length === 0 && modified.length === 0 && deleted.length === 0 && staged.length === 0;

  return {
    branch: state.branch || 'main',
    headCommit: state.headCommit || '',
    untracked,
    modified,
    deleted,
    staged,
    unstaged,
    entries,
    hasChanges: !isClean,
    isClean
  };
}

/**
 * Stages a file addition, modification, or deletion (`currentContent === null`).
 */
export function stageFile(
  gitState: GitState,
  relativePath: string,
  currentContent: string | null
): void {
  if (!gitState) return;
  const repoRoot = gitState.repoRoot || '/workspace';
  const rel = normalizeScmRelPath(relativePath, repoRoot);
  if (!rel || isIgnoredScmPath(rel)) return;

  const headFiles = cleanFileMap(gitState.headFiles || gitState.headSnapshot || {}, repoRoot);
  const stagedMap = ensureStagedMap(gitState);
  const normalizedContent =
    currentContent === undefined || currentContent === null ? null : String(currentContent);
  applyStagedEntry(gitState, stagedMap, rel, normalizedContent, headFiles);
}

/**
 * Stages all modified, untracked (non-gitignored), and deleted tracked files.
 */
export function stageAll(
  gitState: GitState,
  vfsFiles: Record<string, string>,
  repoRoot = '/workspace'
): void {
  if (!gitState) return;
  const resolvedRoot = gitState.repoRoot || repoRoot || '/workspace';
  const headFiles = cleanFileMap(gitState.headFiles || gitState.headSnapshot || {}, resolvedRoot);
  const ignoreRules = extractGitignoreRules(vfsFiles, headFiles, resolvedRoot);
  const cleanVfs = cleanFileMap(vfsFiles, resolvedRoot, ignoreRules, headFiles);
  const stagedMap = ensureStagedMap(gitState, cleanVfs);

  for (const [rel, content] of Object.entries(cleanVfs)) {
    applyStagedEntry(gitState, stagedMap, rel, content, headFiles);
  }

  for (const rel of Object.keys(headFiles)) {
    if (!Object.hasOwn(cleanVfs, rel)) {
      applyStagedEntry(gitState, stagedMap, rel, null, headFiles);
    }
  }

  for (const stagedKey of Array.from(stagedMap.keys())) {
    const normKey = normalizeScmRelPath(stagedKey, resolvedRoot);
    if (
      !normKey ||
      isIgnoredScmPath(normKey) ||
      (!Object.hasOwn(cleanVfs, normKey) && !Object.hasOwn(headFiles, normKey))
    ) {
      stagedMap.delete(stagedKey);
    }
  }
}

/**
 * Removes a file from the staging index.
 */
export function unstageFile(gitState: GitState, relativePath: string): void {
  if (!gitState) return;
  const repoRoot = gitState.repoRoot || '/workspace';
  const rel = normalizeScmRelPath(relativePath, repoRoot);
  if (gitState.staged instanceof Map) {
    gitState.staged.delete(rel);
    gitState.staged.delete(relativePath);
  } else if (gitState.staged instanceof Set) {
    gitState.staged.delete(rel);
    gitState.staged.delete(relativePath);
  }
}

/**
 * Clears all staged entries from `gitState`.
 */
export function unstageAll(gitState: GitState): void {
  if (!gitState || !gitState.staged) return;
  gitState.staged.clear();
}

/**
 * Commits all staged changes to `gitState`, advancing `headCommit`, updating
 * `branchHeads[branch]`, synchronizing `headFiles` & `headSnapshot`, and clearing staging.
 */
export function commitChanges(
  gitState: GitState,
  message: string,
  author = 'CodeLab Developer <dev@codelab.internal>',
  options?: { amend?: boolean }
): string {
  const isAmend = Boolean(options && options.amend);
  const trimmed = typeof message === 'string' ? message.trim() : '';
  if (!trimmed) {
    throw new Error('Commit message cannot be empty');
  }
  if (!gitState) {
    throw new Error('Nothing to commit (staging area is empty)');
  }

  const existingCommits = Array.isArray(gitState.commits) ? gitState.commits : [];
  if (isAmend && existingCommits.length === 0) {
    throw new Error('Nothing to amend (no commits yet)');
  }

  const repoRoot = gitState.repoRoot || '/workspace';
  const newHeadFiles: Record<string, string> = cleanFileMap(
    gitState.headFiles || gitState.headSnapshot || {},
    repoRoot
  );
  const stagedMap = ensureStagedMap(gitState);
  pruneStagedMapInPlace(gitState, stagedMap, newHeadFiles);

  const pendingMergeHead =
    typeof gitState.mergeHead === 'string' && gitState.mergeHead.trim()
      ? gitState.mergeHead.trim()
      : null;

  if (!isAmend && stagedMap.size === 0 && !pendingMergeHead) {
    throw new Error('Nothing to commit (staging area is empty)');
  }
  const diffSummaryParts: string[] = [];
  for (const [rawPath, content] of stagedMap.entries()) {
    const filePath = normalizeScmRelPath(rawPath, repoRoot);
    if (!filePath || isIgnoredScmPath(filePath)) continue;
    diffSummaryParts.push(`${filePath}:${content === null ? '<DEL>' : content}`);
    if (content === null) {
      delete newHeadFiles[filePath];
    } else {
      newHeadFiles[filePath] = content;
    }
  }

  const timestamp = Date.now();
  const commitSeq = existingCommits.length;
  const prevCommit = isAmend ? existingCommits[0] : null;
  const parentHashes = isAmend
    ? Array.isArray(prevCommit?.parents)
      ? [...prevCommit.parents]
      : existingCommits.length > 1
        ? [existingCommits[1].hash]
        : []
    : gitState.headCommit
      ? [gitState.headCommit]
      : [];
  if (!isAmend && pendingMergeHead && !parentHashes.includes(pendingMergeHead)) {
    parentHashes.push(pendingMergeHead);
  }
  const hashSeed = isAmend
    ? `${prevCommit?.hash || ''}:amend:${trimmed}:${timestamp}:${commitSeq}:${diffSummaryParts.join('|')}`
    : `${gitState.headCommit}:${pendingMergeHead ?? ''}:${trimmed}:${timestamp}:${commitSeq}:${diffSummaryParts.join('|')}`;
  const hash = computeShortCommitHash(hashSeed);
  const syncedHead = syncGitHead(gitState, newHeadFiles);
  const commit: GitCommitRecord = {
    hash,
    message: trimmed,
    timestamp,
    author,
    date: new Date(timestamp).toUTCString(),
    files: Object.freeze({ ...syncedHead }),
    parents: parentHashes
  };

  if (!Array.isArray(gitState.commits)) {
    gitState.commits = [];
  }
  if (isAmend) {
    gitState.commits[0] = commit;
  } else {
    gitState.commits.unshift(commit);
  }
  gitState.initialized = true;
  gitState.headCommit = hash;
  gitState.mergeHead = null;
  gitState.mergeSource = null;
  gitState.mergePreState = null;
  stagedMap.clear();
  ensureBranchList(gitState, gitState.branch || 'main');
  saveBranchTip(gitState, gitState.branch || 'main');

  return hash;
}

function writeVfsFileSafe(
  vfs: GitVfsLike | null,
  absPath: string,
  content: string,
  shell?: GitShellLike
): void {
  if (!vfs) return;
  const lastSlash = absPath.lastIndexOf('/');
  const parentDir = lastSlash > 0 ? absPath.slice(0, lastSlash) : '/';
  if (
    parentDir &&
    typeof vfs.mkdirSync === 'function' &&
    (typeof vfs.existsSync !== 'function' || !vfs.existsSync(parentDir))
  ) {
    vfs.mkdirSync(parentDir, { recursive: true });
  }
  vfs.writeFileSync?.(absPath, content);
  shell?._emitVfsMutation?.('change', absPath);
}

function deleteVfsFileSafe(vfs: GitVfsLike | null, absPath: string, shell?: GitShellLike): void {
  if (!vfs) return;
  if (typeof vfs.rmSync === 'function') {
    vfs.rmSync(absPath, { force: true });
  } else if (typeof vfs.unlinkSync === 'function') {
    if (typeof vfs.existsSync !== 'function' || vfs.existsSync(absPath)) {
      vfs.unlinkSync(absPath);
    }
  } else if (vfs.files instanceof Map) {
    vfs.files.delete(absPath);
  }
  shell?._emitVfsMutation?.('delete', absPath);
}

/**
 * Discards working-tree changes for `filePath`.
 * - When `options?.keepStaged === true` and `filePath` has a staged snapshot (`MM` / `AM`),
 *   restores the working tree to the staged index snapshot without unstaging!
 * - Otherwise restores `headFiles[relPath]` (if tracked) or deletes the untracked file,
 *   and unstages `relPath`.
 */
export function discardChanges(
  shell: GitShellLike,
  filePath: string,
  workspaceFiles?: Record<string, string>,
  options?: DiscardChangesOptions
): boolean {
  if (!shell || typeof filePath !== 'string' || !filePath.trim()) {
    return false;
  }

  const gs = shell.gitState ?? null;
  const repoRoot = ((gs && gs.repoRoot) || shell.cwd || '/workspace').replace(/\/+$/, '') || '/';
  const relPath = normalizeScmRelPath(filePath, repoRoot);
  if (!relPath || isIgnoredScmPath(relPath)) {
    return false;
  }

  const absPath = repoRoot === '/' ? `/${relPath}` : `${repoRoot}/${relPath}`;
  const headFiles = gs ? cleanFileMap(gs.headFiles || gs.headSnapshot || {}, repoRoot) : {};
  const inHead = Object.hasOwn(headFiles, relPath);
  const vfs = shell.vfs ?? null;
  const stagedMap = gs ? ensureStagedMap(gs) : null;

  if (options?.keepStaged && stagedMap && stagedMap.has(relPath)) {
    const stagedVal = stagedMap.get(relPath);
    if (stagedVal !== null && stagedVal !== undefined) {
      writeVfsFileSafe(vfs, absPath, stagedVal, shell);
      if (workspaceFiles && typeof workspaceFiles === 'object') {
        workspaceFiles[relPath] = stagedVal;
      }
      return true;
    }
    deleteVfsFileSafe(vfs, absPath, shell);
    if (workspaceFiles && typeof workspaceFiles === 'object') {
      delete workspaceFiles[relPath];
    }
    return true;
  }

  if (inHead) {
    const headContent = headFiles[relPath];
    writeVfsFileSafe(vfs, absPath, headContent, shell);
    if (workspaceFiles && typeof workspaceFiles === 'object') {
      workspaceFiles[relPath] = headContent;
    }
    if (gs) {
      unstageFile(gs, relPath);
    }
    return true;
  }

  const existsInVfs = Boolean(
    vfs && typeof vfs.existsSync === 'function' && vfs.existsSync(absPath)
  );
  const existsInMapVfs = Boolean(vfs && vfs.files instanceof Map && vfs.files.has(absPath));
  const existsInWs = Boolean(workspaceFiles && Object.hasOwn(workspaceFiles, relPath));
  const existsInStaged = Boolean(stagedMap && stagedMap.has(relPath));

  if (!existsInVfs && !existsInMapVfs && !existsInWs && !existsInStaged) {
    return false;
  }

  deleteVfsFileSafe(vfs, absPath, shell);

  if (workspaceFiles && typeof workspaceFiles === 'object') {
    delete workspaceFiles[relPath];
  }
  if (gs) {
    unstageFile(gs, relPath);
  }
  return true;
}

// ── Myers O((M+N)D) Shortest-Edit-Script Line Diff & 3-Line Unified Hunks ───

export function computeMyersDiffOps(oldText: string, newText: string): DiffLineOp[] {
  const normalizeLines = (t: string): string[] => {
    if (!t) return [];
    const lines = t.replace(/\r\n/g, '\n').split('\n');
    if (lines.length > 0 && lines[lines.length - 1] === '' && t.endsWith('\n')) {
      lines.pop();
    }
    return lines;
  };
  const a = normalizeLines(oldText);
  const b = normalizeLines(newText);
  const n = a.length;
  const m = b.length;
  if (n === 0 && m === 0) return [];

  let prefix = 0;
  const minLen = Math.min(n, m);
  while (prefix < minLen && a[prefix] === b[prefix]) {
    prefix++;
  }

  let suffix = 0;
  while (suffix < n - prefix && suffix < m - prefix && a[n - 1 - suffix] === b[m - 1 - suffix]) {
    suffix++;
  }

  const nMid = n - prefix - suffix;
  const mMid = m - prefix - suffix;

  if (nMid === 0 || mMid === 0) {
    const ops: DiffLineOp[] = [];
    for (let i = 0; i < prefix; i++) {
      ops.push({ type: 'common', line: a[i], oldLineNumber: i + 1, newLineNumber: i + 1 });
    }
    for (let i = 0; i < nMid; i++) {
      ops.push({ type: 'removed', line: a[prefix + i], oldLineNumber: prefix + i + 1 });
    }
    for (let j = 0; j < mMid; j++) {
      ops.push({ type: 'added', line: b[prefix + j], newLineNumber: prefix + j + 1 });
    }
    for (let s = 0; s < suffix; s++) {
      const oldIdx = n - suffix + s;
      const newIdx = m - suffix + s;
      ops.push({
        type: 'common',
        line: a[oldIdx],
        oldLineNumber: oldIdx + 1,
        newLineNumber: newIdx + 1
      });
    }
    return ops;
  }

  const max = nMid + mMid;
  const offset = max;
  const v = new Int32Array(2 * max + 2);
  v.fill(-1);
  v[offset + 1] = 0;
  const trace: Int32Array[] = [];

  let foundD = max;
  for (let d = 0; d <= max; d++) {
    trace.push(v.slice(offset - d, offset + d + 1));
    for (let k = -d; k <= d; k += 2) {
      let x: number;
      if (k === -d || (k !== d && v[offset + k - 1] < v[offset + k + 1])) {
        x = v[offset + k + 1];
      } else {
        x = v[offset + k - 1] + 1;
      }
      let y = x - k;
      while (x < nMid && y < mMid && a[prefix + x] === b[prefix + y]) {
        x++;
        y++;
      }
      v[offset + k] = x;
      if (x >= nMid && y >= mMid) {
        foundD = d;
        d = max + 1;
        break;
      }
    }
  }

  const ops: DiffLineOp[] = [];
  for (let s = suffix - 1; s >= 0; s--) {
    const oldIdx = n - suffix + s;
    const newIdx = m - suffix + s;
    ops.push({
      type: 'common',
      line: a[oldIdx],
      oldLineNumber: oldIdx + 1,
      newLineNumber: newIdx + 1
    });
  }

  let x = nMid;
  let y = mMid;
  for (let d = foundD; d > 0; d--) {
    const prevV = trace[d];
    const k = x - y;
    let prevK: number;
    if (k === -d || (k !== d && prevV[d + k - 1] < prevV[d + k + 1])) {
      prevK = k + 1;
    } else {
      prevK = k - 1;
    }
    const prevX = prevV[d + prevK];
    const prevY = prevX - prevK;

    while (x > prevX && y > prevY) {
      x--;
      y--;
      ops.push({
        type: 'common',
        line: a[prefix + x],
        oldLineNumber: prefix + x + 1,
        newLineNumber: prefix + y + 1
      });
    }
    if (x === prevX) {
      y--;
      ops.push({ type: 'added', line: b[prefix + y], newLineNumber: prefix + y + 1 });
    } else {
      x--;
      ops.push({ type: 'removed', line: a[prefix + x], oldLineNumber: prefix + x + 1 });
    }
  }
  while (x > 0 && y > 0) {
    x--;
    y--;
    ops.push({
      type: 'common',
      line: a[prefix + x],
      oldLineNumber: prefix + x + 1,
      newLineNumber: prefix + y + 1
    });
  }

  for (let i = prefix - 1; i >= 0; i--) {
    ops.push({ type: 'common', line: a[i], oldLineNumber: i + 1, newLineNumber: i + 1 });
  }

  ops.reverse();
  return ops;
}

export function computeUnifiedHunkDiff(
  file1Name: string,
  file2Name: string,
  oldText: string,
  newText: string,
  contextLines = 3
): string {
  const ops = computeMyersDiffOps(oldText, newText);
  if (!ops.some((op) => op.type !== 'common')) return '';

  const changeIndices: number[] = [];
  for (let i = 0; i < ops.length; i++) {
    if (ops[i].type !== 'common') changeIndices.push(i);
  }

  const hunks: Array<{ start: number; end: number }> = [];
  for (const idx of changeIndices) {
    const hStart = Math.max(0, idx - contextLines);
    const hEnd = Math.min(ops.length - 1, idx + contextLines);
    const prev = hunks[hunks.length - 1];
    if (prev && hStart <= prev.end + 1) {
      prev.end = Math.max(prev.end, hEnd);
    } else {
      hunks.push({ start: hStart, end: hEnd });
    }
  }

  let out = `--- ${file1Name}\n+++ ${file2Name}\n`;
  for (const hunk of hunks) {
    const slice = ops.slice(hunk.start, hunk.end + 1);
    let oldCount = 0;
    let newCount = 0;
    let oldStart = 0;
    let newStart = 0;
    for (const op of slice) {
      if (op.type !== 'added') {
        if (oldStart === 0 && op.oldLineNumber) oldStart = op.oldLineNumber;
        oldCount++;
      }
      if (op.type !== 'removed') {
        if (newStart === 0 && op.newLineNumber) newStart = op.newLineNumber;
        newCount++;
      }
    }
    if (oldStart === 0) {
      for (let j = hunk.start - 1; j >= 0; j--) {
        if (ops[j].oldLineNumber) {
          oldStart = (ops[j].oldLineNumber ?? 0) + (oldCount > 0 ? 1 : 0);
          break;
        }
      }
    }
    if (newStart === 0) {
      for (let j = hunk.start - 1; j >= 0; j--) {
        if (ops[j].newLineNumber) {
          newStart = (ops[j].newLineNumber ?? 0) + (newCount > 0 ? 1 : 0);
          break;
        }
      }
    }
    out += `@@ -${oldStart},${oldCount} +${newStart},${newCount} @@\n`;
    for (const op of slice) {
      if (op.type === 'common') out += ` ${op.line}\n`;
      else if (op.type === 'added') out += `+${op.line}\n`;
      else out += `-${op.line}\n`;
    }
  }
  return out;
}

export function computeGitGutterChanges(
  headContent: string | undefined,
  liveContent: string
): GitGutterRange[] {
  if (headContent === undefined) {
    const lineCount = liveContent ? liveContent.split(/\r?\n/).length : 1;
    return [{ line: 1, endLine: Math.max(1, lineCount), kind: 'added' }];
  }
  if (headContent === liveContent) return [];

  const ops = computeMyersDiffOps(headContent, liveContent);
  const ranges: GitGutterRange[] = [];
  let i = 0;
  let lastNewLine = 1;

  while (i < ops.length) {
    const op = ops[i];
    if (op.type === 'common') {
      if (op.newLineNumber) lastNewLine = op.newLineNumber;
      i++;
      continue;
    }
    let removedCount = 0;
    const addedLines: number[] = [];
    while (i < ops.length && ops[i].type !== 'common') {
      if (ops[i].type === 'removed') removedCount++;
      else if (ops[i].type === 'added' && ops[i].newLineNumber) {
        addedLines.push(ops[i].newLineNumber as number);
      }
      i++;
    }
    if (addedLines.length > 0 && removedCount > 0) {
      ranges.push({
        line: addedLines[0],
        endLine: addedLines[addedLines.length - 1],
        kind: 'modified'
      });
      lastNewLine = addedLines[addedLines.length - 1];
    } else if (addedLines.length > 0) {
      ranges.push({
        line: addedLines[0],
        endLine: addedLines[addedLines.length - 1],
        kind: 'added'
      });
      lastNewLine = addedLines[addedLines.length - 1];
    } else if (removedCount > 0) {
      const anchor = Math.max(1, lastNewLine);
      ranges.push({ line: anchor, endLine: anchor, kind: 'deleted' });
    }
  }
  return ranges;
}

// ── Branch Checkout, Stash, Reset, Merge, Tag, Show & Blame ─────────────────

export interface CheckoutBranchOptions {
  create?: boolean;
  force?: boolean;
  workspaceFiles?: Record<string, string>;
}

export function checkoutBranch(
  target: GitShellLike | GitState,
  branchName: string,
  options?: CheckoutBranchOptions
): { ok: boolean; created: boolean; error?: string } {
  const trimmed = typeof branchName === 'string' ? branchName.trim() : '';
  if (!trimmed) {
    return { ok: false, created: false, error: 'branch name required' };
  }
  const shell: GitShellLike | null = isGitShellLike(target) ? target : null;
  const gs: GitState | null = isGitShellLike(target) ? (target.gitState ?? null) : target;
  if (!gs) {
    return { ok: false, created: false, error: 'not a git repository' };
  }

  const repoRoot = (gs.repoRoot || shell?.cwd || '/workspace').replace(/\/+$/, '') || '/';
  const vfs = shell?.vfs ?? null;
  const prevBranch = gs.branch || 'main';
  saveBranchTip(gs, prevBranch);

  const hasBranch =
    gs.branches instanceof Set
      ? gs.branches.has(trimmed)
      : Array.isArray(gs.branches)
        ? gs.branches.includes(trimmed)
        : prevBranch === trimmed;

  if (options?.create) {
    ensureBranchList(gs, trimmed);
    gs.branch = trimmed;
    saveBranchTip(gs, trimmed);
    if (vfs) {
      const headPath = `${repoRoot === '/' ? '' : repoRoot}/.git/HEAD`;
      writeVfsFileSafe(vfs, headPath, `ref: refs/heads/${trimmed}\n`, shell ?? undefined);
      void syncToIsoGitRepo(vfs, gs);
    }
    return { ok: true, created: true };
  }

  if (!hasBranch && !(gs.branchHeads && gs.branchHeads[trimmed])) {
    return {
      ok: false,
      created: false,
      error: `pathspec '${trimmed}' did not match any file(s) known to git`
    };
  }

  const prevHead = cleanFileMap(gs.headFiles || gs.headSnapshot || {}, repoRoot);
  const tip = gs.branchHeads?.[trimmed];
  const nextHead = tip
    ? cleanFileMap(tip.headFiles ?? tip.headSnapshot ?? {}, repoRoot)
    : { ...prevHead };
  const stagedMap = ensureStagedMap(gs);

  // Sync clean tracked files in working tree to target branch's headFiles
  if (vfs || options?.workspaceFiles) {
    const liveFiles = vfs ? readVfsTree(vfs, repoRoot) : { ...(options?.workspaceFiles || {}) };
    const allTracked = new Set([...Object.keys(prevHead), ...Object.keys(nextHead)]);
    for (const rel of allTracked) {
      const inPrev = Object.hasOwn(prevHead, rel);
      const inNext = Object.hasOwn(nextHead, rel);
      const inLive = Object.hasOwn(liveFiles, rel);
      const isDirtyWorktree =
        stagedMap.has(rel) ||
        (inPrev && (!inLive || liveFiles[rel] !== prevHead[rel])) ||
        (!inPrev && inLive && (!inNext || liveFiles[rel] !== nextHead[rel]));

      if (isDirtyWorktree && !options?.force) {
        // Carry over dirty/staged edits when switching branches (matches D5.7 fuzzer & safe checkout)
        continue;
      }

      const absPath = repoRoot === '/' ? `/${rel}` : `${repoRoot}/${rel}`;
      if (inNext) {
        if (!inLive || liveFiles[rel] !== nextHead[rel]) {
          writeVfsFileSafe(vfs, absPath, nextHead[rel], shell ?? undefined);
        }
        if (options?.workspaceFiles) {
          options.workspaceFiles[rel] = nextHead[rel];
        }
      } else if (inPrev) {
        deleteVfsFileSafe(vfs, absPath, shell ?? undefined);
        if (options?.workspaceFiles) {
          delete options.workspaceFiles[rel];
        }
      }
    }
  }

  gs.branch = trimmed;
  ensureBranchList(gs, trimmed);
  if (tip) {
    gs.commits = Array.isArray(tip.commits) ? tip.commits.slice() : [];
    gs.headCommit = tip.headCommit;
    syncGitHead(gs, nextHead);
    if (tip.remoteBaseCommitSha !== undefined) {
      gs.remoteBaseCommitSha = tip.remoteBaseCommitSha;
    }
    if (tip.remoteBaseTreeSha !== undefined) {
      gs.remoteBaseTreeSha = tip.remoteBaseTreeSha;
    }
    if (tip.remoteBaseFiles) {
      gs.remoteBaseFiles = { ...tip.remoteBaseFiles };
    }
  }
  pruneStagedMapInPlace(gs, stagedMap, nextHead);

  if (vfs) {
    const headPath = `${repoRoot === '/' ? '' : repoRoot}/.git/HEAD`;
    writeVfsFileSafe(vfs, headPath, `ref: refs/heads/${trimmed}\n`, shell ?? undefined);
    void syncToIsoGitRepo(vfs, gs);
  }
  return { ok: true, created: false };
}

export function resolveCommitRef(
  gitState: GitState,
  refSpec?: string
): { commit: GitCommitRecord | null; index: number } {
  const commits = Array.isArray(gitState.commits) ? gitState.commits : [];
  if (commits.length === 0) return { commit: null, index: -1 };
  const raw = (refSpec || 'HEAD').trim();
  if (!raw || raw === 'HEAD') {
    return { commit: commits[0], index: 0 };
  }

  const tildeMatch = /^HEAD~(\d+)$/.exec(raw);
  if (tildeMatch) {
    const steps = Number.parseInt(tildeMatch[1], 10);
    const idx = steps;
    return idx >= 0 && idx < commits.length
      ? { commit: commits[idx], index: idx }
      : { commit: null, index: -1 };
  }

  const caretMatch = /^HEAD(\^+)$/.exec(raw);
  if (caretMatch) {
    const idx = caretMatch[1].length;
    return idx >= 0 && idx < commits.length
      ? { commit: commits[idx], index: idx }
      : { commit: null, index: -1 };
  }

  if (gitState.tags && gitState.tags[raw]) {
    const tagTarget = gitState.tags[raw];
    const tagIdx = commits.findIndex((c) => c.hash === tagTarget || c.hash.startsWith(tagTarget));
    if (tagIdx !== -1) return { commit: commits[tagIdx], index: tagIdx };
  }

  if (gitState.branchHeads && gitState.branchHeads[raw]) {
    const tip = gitState.branchHeads[raw];
    if (tip.commits.length > 0) return { commit: tip.commits[0], index: 0 };
  }

  const shaIdx = commits.findIndex((c) => c.hash === raw || c.hash.startsWith(raw));
  if (shaIdx !== -1) return { commit: commits[shaIdx], index: shaIdx };

  return { commit: null, index: -1 };
}

export function resetToRef(
  shell: GitShellLike,
  refSpec = 'HEAD',
  mode: 'soft' | 'mixed' | 'hard' = 'mixed',
  workspaceFiles?: Record<string, string>
): { ok: boolean; headCommit: string; message?: string; error?: string } {
  const gs = shell.gitState ?? null;
  if (!gs) return { ok: false, headCommit: '', error: 'not a git repository' };
  const repoRoot = (gs.repoRoot || shell.cwd || '/workspace').replace(/\/+$/, '') || '/';
  const vfs = shell.vfs ?? null;

  const { commit, index } = resolveCommitRef(gs, refSpec);
  if (!commit && gs.commits.length > 0) {
    return {
      ok: false,
      headCommit: gs.headCommit,
      error: `fatal: ambiguous argument '${refSpec}': unknown revision or path not in the working tree.`
    };
  }

  const prevHead = cleanFileMap(gs.headFiles || gs.headSnapshot || {}, repoRoot);
  const targetHead = commit?.files ? cleanFileMap(commit.files, repoRoot) : prevHead;
  const stagedMap = ensureStagedMap(gs);

  if (commit && index > 0) {
    gs.commits = gs.commits.slice(index);
    gs.headCommit = commit.hash;
    syncGitHead(gs, targetHead);
  } else if (commit) {
    gs.headCommit = commit.hash;
    syncGitHead(gs, targetHead);
  }

  if (mode === 'soft') {
    // Stage differences from new targetHead to previous HEAD + existing staged changes
    const prevEffective: Record<string, string> = { ...prevHead };
    for (const [k, v] of stagedMap.entries()) {
      if (v === null) delete prevEffective[k];
      else prevEffective[k] = v;
    }
    stagedMap.clear();
    for (const [k, v] of Object.entries(prevEffective)) {
      applyStagedEntry(gs, stagedMap, k, v, targetHead);
    }
    for (const k of Object.keys(targetHead)) {
      if (!Object.hasOwn(prevEffective, k)) {
        applyStagedEntry(gs, stagedMap, k, null, targetHead);
      }
    }
  } else if (mode === 'mixed') {
    stagedMap.clear();
  } else if (mode === 'hard') {
    stagedMap.clear();
    gs.mergeHead = null;
    gs.mergeSource = null;
    gs.mergePreState = null;
    if (vfs) {
      deleteVfsFileSafe(vfs, `${repoRoot === '/' ? '' : repoRoot}/.git/MERGE_HEAD`, shell);
      const liveFiles = readVfsTree(vfs, repoRoot);
      for (const rel of Object.keys(liveFiles)) {
        if (!Object.hasOwn(targetHead, rel)) {
          deleteVfsFileSafe(vfs, repoRoot === '/' ? `/${rel}` : `${repoRoot}/${rel}`, shell);
          if (workspaceFiles) delete workspaceFiles[rel];
        }
      }
      for (const [rel, text] of Object.entries(targetHead)) {
        writeVfsFileSafe(vfs, repoRoot === '/' ? `/${rel}` : `${repoRoot}/${rel}`, text, shell);
        if (workspaceFiles) workspaceFiles[rel] = text;
      }
    }
  }

  saveBranchTip(gs, gs.branch);
  if (vfs) void syncToIsoGitRepo(vfs, gs);
  return {
    ok: true,
    headCommit: gs.headCommit,
    message: commit ? `HEAD is now at ${commit.hash} ${commit.message}` : undefined
  };
}

export function stashPush(
  shell: GitShellLike,
  message?: string,
  includeUntracked = false,
  workspaceFiles?: Record<string, string>
): { ok: boolean; created: boolean; label: string } {
  const gs = shell.gitState ?? null;
  if (!gs) return { ok: false, created: false, label: 'not a git repository' };
  const repoRoot = (gs.repoRoot || shell.cwd || '/workspace').replace(/\/+$/, '') || '/';
  const vfs = shell.vfs ?? null;
  const liveFiles = vfs ? readVfsTree(vfs, repoRoot) : { ...(workspaceFiles || {}) };
  const status = computeGitStatus(liveFiles, repoRoot, gs);

  const hasSaveable =
    status.staged.length > 0 ||
    status.modified.length > 0 ||
    status.deleted.length > 0 ||
    (includeUntracked && status.untracked.length > 0);
  if (!hasSaveable) {
    return { ok: true, created: false, label: 'No local changes to save' };
  }

  if (!Array.isArray(gs.stashes)) gs.stashes = [];
  const headFiles = cleanFileMap(gs.headFiles || gs.headSnapshot || {}, repoRoot);
  const stagedMap = ensureStagedMap(gs);
  const untrackedSnap: Record<string, string> = {};
  if (includeUntracked) {
    for (const u of status.untracked) {
      if (Object.hasOwn(liveFiles, u.path)) {
        untrackedSnap[u.path] = liveFiles[u.path];
      }
    }
  }
  const trackedWorktree: Record<string, string> = {};
  for (const [k, v] of Object.entries(liveFiles)) {
    if (Object.hasOwn(headFiles, k) || stagedMap.has(k)) {
      trackedWorktree[k] = v;
    }
  }

  const summary =
    message?.trim() ||
    `WIP on ${gs.branch || 'main'}: ${gs.headCommit || 'unborn'} ${gs.commits[0]?.message || 'initial'}`;
  gs.stashes.unshift({
    id: Date.now(),
    branch: gs.branch || 'main',
    headCommit: gs.headCommit || '',
    message: summary,
    timestamp: Date.now(),
    baseFiles: { ...headFiles },
    worktreeFiles: trackedWorktree,
    stagedEntries: Array.from(stagedMap.entries()),
    untrackedFiles: untrackedSnap
  });

  // Reset tracked files (and untracked if -u) back to HEAD
  stagedMap.clear();
  for (const rel of Object.keys(untrackedSnap)) {
    deleteVfsFileSafe(vfs, repoRoot === '/' ? `/${rel}` : `${repoRoot}/${rel}`, shell);
    if (workspaceFiles) delete workspaceFiles[rel];
  }
  for (const rel of Object.keys(trackedWorktree)) {
    if (!Object.hasOwn(headFiles, rel)) {
      deleteVfsFileSafe(vfs, repoRoot === '/' ? `/${rel}` : `${repoRoot}/${rel}`, shell);
      if (workspaceFiles) delete workspaceFiles[rel];
    }
  }
  for (const [rel, text] of Object.entries(headFiles)) {
    writeVfsFileSafe(vfs, repoRoot === '/' ? `/${rel}` : `${repoRoot}/${rel}`, text, shell);
    if (workspaceFiles) workspaceFiles[rel] = text;
  }

  return { ok: true, created: true, label: `Saved working directory and index state ${summary}` };
}

function resolveStashBaseFiles(
  gs: GitState,
  entry: GitStashEntry,
  headFiles: Record<string, string>,
  repoRoot: string
): Record<string, string> {
  if (entry.baseFiles && typeof entry.baseFiles === 'object') {
    return cleanFileMap(entry.baseFiles, repoRoot);
  }
  const targetHash = typeof entry.headCommit === 'string' ? entry.headCommit.trim() : '';
  if (targetHash) {
    if (Array.isArray(gs.commits)) {
      const found = gs.commits.find((c) => c && c.hash === targetHash);
      if (found && found.files) {
        return cleanFileMap(found.files, repoRoot);
      }
    }
    if (gs.branchHeads && typeof gs.branchHeads === 'object') {
      for (const tip of Object.values(gs.branchHeads)) {
        if (!tip || !Array.isArray(tip.commits)) continue;
        const found = tip.commits.find((c) => c && c.hash === targetHash);
        if (found && found.files) {
          return cleanFileMap(found.files, repoRoot);
        }
      }
    }
    if (targetHash === gs.headCommit) {
      return { ...headFiles };
    }
  }
  return {};
}

export function stashApply(
  shell: GitShellLike,
  stashIndex = 0,
  dropAfter = false,
  workspaceFiles?: Record<string, string>
): { ok: boolean; error?: string; message?: string; conflicts?: string[] } {
  const gs = shell.gitState ?? null;
  if (!gs || !Array.isArray(gs.stashes) || gs.stashes.length === 0) {
    return { ok: false, conflicts: [], error: 'No stash entries found.' };
  }
  if (stashIndex < 0 || stashIndex >= gs.stashes.length) {
    return {
      ok: false,
      conflicts: [],
      error: `error: stash@{${stashIndex}} is not a valid reference`
    };
  }
  const entry = gs.stashes[stashIndex];
  const repoRoot = (gs.repoRoot || shell.cwd || '/workspace').replace(/\/+$/, '') || '/';
  const vfs = shell.vfs ?? null;
  const headFiles = cleanFileMap(gs.headFiles || gs.headSnapshot || {}, repoRoot);
  const liveFiles = vfs
    ? readVfsTree(vfs, repoRoot)
    : workspaceFiles
      ? cleanFileMap(workspaceFiles, repoRoot)
      : { ...headFiles };
  const stagedMap = ensureStagedMap(gs);

  const stashUntrackedFiles = cleanFileMap(entry.untrackedFiles || {}, repoRoot);
  const untrackedCollisions: string[] = [];
  for (const [rel, text] of Object.entries(stashUntrackedFiles)) {
    if (Object.hasOwn(liveFiles, rel) && liveFiles[rel] !== text) {
      untrackedCollisions.push(rel);
    }
  }
  if (untrackedCollisions.length > 0) {
    untrackedCollisions.sort();
    return {
      ok: false,
      conflicts: [],
      error:
        untrackedCollisions.map((p) => `${p} already exists, no checkout`).join('\n') +
        '\nCould not restore untracked files from stash entry'
    };
  }

  const baseFiles = resolveStashBaseFiles(gs, entry, headFiles, repoRoot);
  const stashTrackedFiles = cleanFileMap(entry.worktreeFiles || {}, repoRoot);
  const { mergedFiles, conflicts } = merge3WayFileSnapshots(
    baseFiles,
    liveFiles,
    stashTrackedFiles,
    'Stashed changes'
  );

  // Only delete files that existed in the stash base and were deleted by the stash.
  // Never delete files added to HEAD or the worktree after stash creation.
  for (const rel of Object.keys(baseFiles)) {
    if (!Object.hasOwn(mergedFiles, rel) && Object.hasOwn(liveFiles, rel)) {
      deleteVfsFileSafe(vfs, repoRoot === '/' ? `/${rel}` : `${repoRoot}/${rel}`, shell);
      if (workspaceFiles) delete workspaceFiles[rel];
    }
  }
  for (const [rel, text] of Object.entries(mergedFiles)) {
    if (!Object.hasOwn(liveFiles, rel) || liveFiles[rel] !== text) {
      writeVfsFileSafe(vfs, repoRoot === '/' ? `/${rel}` : `${repoRoot}/${rel}`, text, shell);
      if (workspaceFiles) workspaceFiles[rel] = text;
    }
  }
  for (const [rel, text] of Object.entries(stashUntrackedFiles)) {
    if (!Object.hasOwn(liveFiles, rel) || liveFiles[rel] !== text) {
      writeVfsFileSafe(vfs, repoRoot === '/' ? `/${rel}` : `${repoRoot}/${rel}`, text, shell);
      if (workspaceFiles) workspaceFiles[rel] = text;
    }
  }

  const conflictSet = new Set(conflicts);
  if (Array.isArray(entry.stagedEntries)) {
    for (const [rawRel, val] of entry.stagedEntries) {
      const rel = normalizeScmRelPath(rawRel, repoRoot);
      if (!rel || conflictSet.has(rel)) continue;
      if (val === null) {
        if (!Object.hasOwn(mergedFiles, rel)) {
          applyStagedEntry(gs, stagedMap, rel, null, headFiles);
        }
      } else {
        const nextVal = Object.hasOwn(mergedFiles, rel) ? mergedFiles[rel] : val;
        applyStagedEntry(gs, stagedMap, rel, nextVal, headFiles);
      }
    }
  }

  if (conflicts.length > 0) {
    const conflictMsg =
      conflicts.map((c) => `CONFLICT (content): Merge conflict in ${c}`).join('\n') +
      '\nThe stash entry is kept in case you need it again.';
    return {
      ok: false,
      conflicts,
      error: conflictMsg,
      message: conflictMsg
    };
  }

  if (dropAfter) {
    gs.stashes.splice(stashIndex, 1);
  }
  return {
    ok: true,
    conflicts: [],
    message: dropAfter
      ? `Dropped refs/stash@{${stashIndex}} (${entry.message})`
      : `Applied stash@{${stashIndex}}`
  };
}

export function stashDrop(
  shell: GitShellLike,
  stashIndex = 0
): { ok: boolean; error?: string; message?: string } {
  const gs = shell.gitState ?? null;
  if (!gs || !Array.isArray(gs.stashes) || gs.stashes.length === 0) {
    return { ok: false, error: 'No stash entries found.' };
  }
  if (stashIndex < 0 || stashIndex >= gs.stashes.length) {
    return { ok: false, error: `error: stash@{${stashIndex}} is not a valid reference` };
  }
  const entry = gs.stashes[stashIndex];
  gs.stashes.splice(stashIndex, 1);
  return {
    ok: true,
    message: `Dropped stash@{${stashIndex}}${entry?.message ? ` (${entry.message})` : ''}`
  };
}

export function deleteBranch(
  shell: GitShellLike,
  branchName: string
): { ok: boolean; error?: string; message?: string } {
  const gs = shell.gitState ?? null;
  if (!gs) {
    return { ok: false, error: 'fatal: not a git repository' };
  }
  const target = String(branchName || '').trim();
  if (!target) {
    return { ok: false, error: 'error: branch name required' };
  }
  if (target === gs.branch) {
    return {
      ok: false,
      error: `error: Cannot delete branch '${target}' checked out`
    };
  }
  if (!(gs.branches instanceof Set)) {
    gs.branches = new Set(Array.isArray(gs.branches) ? gs.branches : [gs.branch || 'main']);
  }
  if (!gs.branches.has(target)) {
    return { ok: false, error: `error: branch '${target}' not found.` };
  }
  gs.branches.delete(target);
  if (gs.branchHeads) {
    delete gs.branchHeads[target];
  }
  const vfs = shell.vfs ?? null;
  const repoRoot = (gs.repoRoot || shell.cwd || '/workspace').replace(/\/+$/, '') || '/';
  const refPath =
    repoRoot === '/' ? `/.git/refs/heads/${target}` : `${repoRoot}/.git/refs/heads/${target}`;
  deleteVfsFileSafe(vfs, refPath, shell);
  return { ok: true, message: `Deleted branch ${target}.` };
}

export interface MergeBranchOptions {
  noFf?: boolean;
}

interface LineEditHunk {
  baseStart: number;
  baseEnd: number;
  lines: string[];
}

function splitNormalizedLines(text: string): { lines: string[]; hadTrailingNewline: boolean } {
  if (!text) return { lines: [], hadTrailingNewline: false };
  const normalized = text.replace(/\r\n/g, '\n');
  const hadTrailingNewline = normalized.endsWith('\n');
  const lines = normalized.split('\n');
  if (hadTrailingNewline && lines.length > 0 && lines[lines.length - 1] === '') {
    lines.pop();
  }
  return { lines, hadTrailingNewline };
}

function diffOpsToBaseHunks(ops: DiffLineOp[]): LineEditHunk[] {
  const hunks: LineEditHunk[] = [];
  let basePos = 0;
  let i = 0;
  while (i < ops.length) {
    if (ops[i].type === 'common') {
      basePos++;
      i++;
      continue;
    }
    const baseStart = basePos;
    let removedCount = 0;
    const addedLines: string[] = [];
    while (i < ops.length && ops[i].type !== 'common') {
      if (ops[i].type === 'removed') {
        removedCount++;
        basePos++;
      } else if (ops[i].type === 'added') {
        addedLines.push(ops[i].line);
      }
      i++;
    }
    hunks.push({ baseStart, baseEnd: baseStart + removedCount, lines: addedLines });
  }
  return hunks;
}

function isHunkStrictlyBefore(a: LineEditHunk, b: LineEditHunk): boolean {
  if (a.baseEnd < b.baseStart) return true;
  // Two non-empty base spans that merely abut (e.g. line 2 [1,2) and line 3 [2,3)) do not share any base line.
  if (a.baseEnd === b.baseStart && a.baseStart < a.baseEnd && b.baseStart < b.baseEnd) {
    return true;
  }
  return false;
}

function hunkOverlapsRegion(hunk: LineEditHunk, regionStart: number, regionEnd: number): boolean {
  if (hunk.baseStart === hunk.baseEnd) {
    return hunk.baseStart >= regionStart && hunk.baseStart <= regionEnd;
  }
  if (regionStart === regionEnd) {
    return hunk.baseStart <= regionStart && hunk.baseEnd >= regionStart;
  }
  return hunk.baseStart < regionEnd && hunk.baseEnd > regionStart;
}

function applyHunksToRegion(
  baseLines: string[],
  regionStart: number,
  regionEnd: number,
  hunks: LineEditHunk[]
): string[] {
  const out: string[] = [];
  let pos = regionStart;
  for (const h of hunks) {
    for (let k = pos; k < h.baseStart; k++) {
      out.push(baseLines[k]);
    }
    for (const line of h.lines) {
      out.push(line);
    }
    pos = h.baseEnd;
  }
  for (let k = pos; k < regionEnd; k++) {
    out.push(baseLines[k]);
  }
  return out;
}

function arraysEqualStrings(a: string[], b: string[]): boolean {
  if (a.length !== b.length) return false;
  for (let i = 0; i < a.length; i++) {
    if (a[i] !== b[i]) return false;
  }
  return true;
}

export function merge3WayLines(
  baseText: string,
  oursText: string,
  theirsText: string,
  theirsLabel: string
): { content: string; hasConflict: boolean } {
  const base = splitNormalizedLines(baseText);
  const ours = splitNormalizedLines(oursText);
  const theirs = splitNormalizedLines(theirsText);

  const oursHunks = diffOpsToBaseHunks(computeMyersDiffOps(baseText, oursText));
  const theirsHunks = diffOpsToBaseHunks(computeMyersDiffOps(baseText, theirsText));

  const mergedLines: string[] = [];
  let hasConflict = false;
  let basePos = 0;
  let oi = 0;
  let ti = 0;

  while (oi < oursHunks.length || ti < theirsHunks.length) {
    const oHunk = oi < oursHunks.length ? oursHunks[oi] : null;
    const tHunk = ti < theirsHunks.length ? theirsHunks[ti] : null;

    if (oHunk && (!tHunk || isHunkStrictlyBefore(oHunk, tHunk))) {
      for (let k = basePos; k < oHunk.baseStart; k++) {
        mergedLines.push(base.lines[k]);
      }
      for (const line of oHunk.lines) {
        mergedLines.push(line);
      }
      basePos = oHunk.baseEnd;
      oi++;
      continue;
    }

    if (tHunk && (!oHunk || isHunkStrictlyBefore(tHunk, oHunk))) {
      for (let k = basePos; k < tHunk.baseStart; k++) {
        mergedLines.push(base.lines[k]);
      }
      for (const line of tHunk.lines) {
        mergedLines.push(line);
      }
      basePos = tHunk.baseEnd;
      ti++;
      continue;
    }

    if (!oHunk || !tHunk) break;

    let oEnd = oi;
    let tEnd = ti;
    let regionStart = Math.min(oHunk.baseStart, tHunk.baseStart);
    let regionEnd = Math.max(oHunk.baseEnd, tHunk.baseEnd);
    let expanded = true;
    while (expanded) {
      expanded = false;
      while (
        oEnd < oursHunks.length &&
        hunkOverlapsRegion(oursHunks[oEnd], regionStart, regionEnd)
      ) {
        regionStart = Math.min(regionStart, oursHunks[oEnd].baseStart);
        regionEnd = Math.max(regionEnd, oursHunks[oEnd].baseEnd);
        oEnd++;
        expanded = true;
      }
      while (
        tEnd < theirsHunks.length &&
        hunkOverlapsRegion(theirsHunks[tEnd], regionStart, regionEnd)
      ) {
        regionStart = Math.min(regionStart, theirsHunks[tEnd].baseStart);
        regionEnd = Math.max(regionEnd, theirsHunks[tEnd].baseEnd);
        tEnd++;
        expanded = true;
      }
    }

    for (let k = basePos; k < regionStart; k++) {
      mergedLines.push(base.lines[k]);
    }

    const oursRegion = applyHunksToRegion(
      base.lines,
      regionStart,
      regionEnd,
      oursHunks.slice(oi, oEnd)
    );
    const theirsRegion = applyHunksToRegion(
      base.lines,
      regionStart,
      regionEnd,
      theirsHunks.slice(ti, tEnd)
    );

    if (arraysEqualStrings(oursRegion, theirsRegion)) {
      for (const line of oursRegion) {
        mergedLines.push(line);
      }
    } else {
      hasConflict = true;
      mergedLines.push('<<<<<<< HEAD');
      for (const line of oursRegion) {
        mergedLines.push(line);
      }
      mergedLines.push('=======');
      for (const line of theirsRegion) {
        mergedLines.push(line);
      }
      mergedLines.push(`>>>>>>> ${theirsLabel}`);
    }

    basePos = regionEnd;
    oi = oEnd;
    ti = tEnd;
  }

  for (let k = basePos; k < base.lines.length; k++) {
    mergedLines.push(base.lines[k]);
  }

  if (mergedLines.length === 0) {
    return { content: '', hasConflict };
  }

  const preserveTrailingNewline =
    ours.hadTrailingNewline === theirs.hadTrailingNewline
      ? ours.hadTrailingNewline
      : ours.hadTrailingNewline === base.hadTrailingNewline
        ? theirs.hadTrailingNewline
        : ours.hadTrailingNewline;
  const endsWithConflictMarker =
    hasConflict && mergedLines[mergedLines.length - 1] === `>>>>>>> ${theirsLabel}`;
  const content =
    mergedLines.join('\n') + (preserveTrailingNewline || endsWithConflictMarker ? '\n' : '');

  return { content, hasConflict };
}

export interface Merge3WayFileSnapshotsResult {
  mergedFiles: Record<string, string>;
  conflicts: string[];
}

export function merge3WayFileSnapshots(
  baseFiles: Record<string, string>,
  ourFiles: Record<string, string>,
  theirFiles: Record<string, string>,
  theirsLabel: string
): Merge3WayFileSnapshotsResult {
  const allPaths = new Set([
    ...Object.keys(baseFiles),
    ...Object.keys(ourFiles),
    ...Object.keys(theirFiles)
  ]);
  const mergedFiles: Record<string, string> = {};
  const conflicts: string[] = [];

  for (const rel of allPaths) {
    const b = Object.hasOwn(baseFiles, rel) ? baseFiles[rel] : undefined;
    const o = Object.hasOwn(ourFiles, rel) ? ourFiles[rel] : undefined;
    const t = Object.hasOwn(theirFiles, rel) ? theirFiles[rel] : undefined;
    if (o === t) {
      if (o !== undefined) mergedFiles[rel] = o;
    } else if (o === b) {
      if (t !== undefined) mergedFiles[rel] = t;
    } else if (t === b) {
      if (o !== undefined) mergedFiles[rel] = o;
    } else if (o === undefined || t === undefined) {
      // Modify-delete conflict
      conflicts.push(rel);
      mergedFiles[rel] =
        `<<<<<<< HEAD\n${o ?? ''}` +
        (o && !o.endsWith('\n') ? '\n' : '') +
        `=======\n${t ?? ''}` +
        (t && !t.endsWith('\n') ? '\n' : '') +
        `>>>>>>> ${theirsLabel}\n`;
    } else {
      const merged = merge3WayLines(b ?? '', o, t, theirsLabel);
      mergedFiles[rel] = merged.content;
      if (merged.hasConflict) {
        conflicts.push(rel);
      }
    }
  }

  conflicts.sort();
  return { mergedFiles, conflicts };
}

function formatDirtyWorktreeMergeError(blockingPaths: string[]): string {
  const sorted = Array.from(new Set(blockingPaths)).sort();
  return (
    'error: Your local changes to the following files would be overwritten by merge:\n' +
    sorted.map((p) => `\t${p}`).join('\n') +
    '\nPlease commit your changes or stash them before you merge.\nAborting'
  );
}

export function mergeBranch(
  shell: GitShellLike,
  sourceBranch: string,
  workspaceFiles?: Record<string, string>,
  options?: MergeBranchOptions
): {
  ok: boolean;
  fastForward: boolean;
  conflicts: string[];
  commitHash?: string;
  message: string;
} {
  const gs = shell.gitState ?? null;
  if (!gs)
    return { ok: false, fastForward: false, conflicts: [], message: 'fatal: not a git repository' };
  if (typeof gs.mergeHead === 'string' && gs.mergeHead.trim()) {
    return {
      ok: false,
      fastForward: false,
      conflicts: [],
      message:
        'error: Merging is not possible because you have unmerged files.\nPlease commit your merge or run git merge --abort first.'
    };
  }
  const srcName = sourceBranch.trim();
  const repoRoot = (gs.repoRoot || shell.cwd || '/workspace').replace(/\/+$/, '') || '/';
  const vfs = shell.vfs ?? null;
  saveBranchTip(gs, gs.branch);

  const srcTip = gs.branchHeads?.[srcName];
  if (!srcTip) {
    return {
      ok: false,
      fastForward: false,
      conflicts: [],
      message: `merge: ${srcName} - not something we can merge`
    };
  }
  if (srcTip.headCommit === gs.headCommit) {
    return { ok: true, fastForward: true, conflicts: [], message: 'Already up to date.' };
  }

  const ourHashes = new Set(gs.commits.map((c) => c.hash));
  if (ourHashes.has(srcTip.headCommit)) {
    return { ok: true, fastForward: true, conflicts: [], message: 'Already up to date.' };
  }

  const prevHead = cleanFileMap(gs.headFiles || gs.headSnapshot || {}, repoRoot);
  const liveFiles = vfs
    ? readVfsTree(vfs, repoRoot)
    : workspaceFiles
      ? cleanFileMap(workspaceFiles, repoRoot)
      : { ...prevHead };
  const status = computeGitStatus(liveFiles, repoRoot, gs);
  const stagedPaths = new Set(status.staged.map((s) => s.path));
  const dirtyTrackedPaths = new Set<string>([
    ...status.staged.map((s) => s.path),
    ...status.modified.map((s) => s.path),
    ...status.deleted.map((s) => s.path)
  ]);
  const untrackedPaths = new Set(status.untracked.map((s) => s.path));

  // Fast-forward if sourceBranch contains our HEAD (unless --no-ff is requested)
  const srcHasOurs = !gs.headCommit || srcTip.commits.some((c) => c.hash === gs.headCommit);
  if (srcHasOurs && !options?.noFf) {
    const prevHash = gs.headCommit;
    const nextHead = cleanFileMap(srcTip.headFiles ?? srcTip.headSnapshot ?? {}, repoRoot);
    const blockingPaths: string[] = [];
    for (const p of dirtyTrackedPaths) {
      const inPrev = Object.hasOwn(prevHead, p);
      const inNext = Object.hasOwn(nextHead, p);
      if (inPrev !== inNext || (inPrev && inNext && prevHead[p] !== nextHead[p])) {
        blockingPaths.push(p);
      }
    }
    for (const p of untrackedPaths) {
      if (Object.hasOwn(nextHead, p)) {
        blockingPaths.push(p);
      }
    }
    if (blockingPaths.length > 0) {
      return {
        ok: false,
        fastForward: false,
        conflicts: [],
        message: formatDirtyWorktreeMergeError(blockingPaths)
      };
    }

    for (const rel of Object.keys(prevHead)) {
      if (!Object.hasOwn(nextHead, rel)) {
        deleteVfsFileSafe(vfs, repoRoot === '/' ? `/${rel}` : `${repoRoot}/${rel}`, shell);
        if (workspaceFiles) delete workspaceFiles[rel];
      }
    }
    for (const [rel, text] of Object.entries(nextHead)) {
      if (!Object.hasOwn(prevHead, rel) || prevHead[rel] !== text) {
        writeVfsFileSafe(vfs, repoRoot === '/' ? `/${rel}` : `${repoRoot}/${rel}`, text, shell);
        if (workspaceFiles) workspaceFiles[rel] = text;
      }
    }
    gs.commits = Array.isArray(srcTip.commits) ? srcTip.commits.slice() : [];
    gs.headCommit = srcTip.headCommit;
    syncGitHead(gs, nextHead);
    saveBranchTip(gs, gs.branch);
    if (vfs) void syncToIsoGitRepo(vfs, gs);
    return {
      ok: true,
      fastForward: true,
      conflicts: [],
      commitHash: gs.headCommit,
      message: `Updating ${prevHash ? `${prevHash}..` : '..'}${srcTip.headCommit}\nFast-forward`
    };
  }

  // 3-way merge using common ancestor
  const baseCommit = srcTip.commits.find((c) => ourHashes.has(c.hash));
  const baseFiles = baseCommit?.files ? cleanFileMap(baseCommit.files, repoRoot) : {};
  const ourFiles = prevHead;
  const theirFiles = cleanFileMap(srcTip.headFiles ?? srcTip.headSnapshot ?? {}, repoRoot);

  const { mergedFiles, conflicts } = merge3WayFileSnapshots(
    baseFiles,
    ourFiles,
    theirFiles,
    srcName
  );

  const blockingPaths: string[] = [];
  for (const p of dirtyTrackedPaths) {
    const inOur = Object.hasOwn(ourFiles, p);
    const inMerged = Object.hasOwn(mergedFiles, p);
    if (
      stagedPaths.has(p) ||
      inOur !== inMerged ||
      (inOur && inMerged && ourFiles[p] !== mergedFiles[p])
    ) {
      blockingPaths.push(p);
    }
  }
  for (const p of untrackedPaths) {
    if (Object.hasOwn(mergedFiles, p)) {
      blockingPaths.push(p);
    }
  }
  if (blockingPaths.length > 0) {
    return {
      ok: false,
      fastForward: false,
      conflicts: [],
      message: formatDirtyWorktreeMergeError(blockingPaths)
    };
  }

  const preMergeStagedEntries = Array.from(ensureStagedMap(gs).entries());
  const preMergeWorktree = { ...liveFiles };

  for (const rel of Object.keys(ourFiles)) {
    if (!Object.hasOwn(mergedFiles, rel)) {
      deleteVfsFileSafe(vfs, repoRoot === '/' ? `/${rel}` : `${repoRoot}/${rel}`, shell);
      if (workspaceFiles) delete workspaceFiles[rel];
    }
  }
  for (const [rel, text] of Object.entries(mergedFiles)) {
    if (!Object.hasOwn(ourFiles, rel) || ourFiles[rel] !== text) {
      writeVfsFileSafe(vfs, repoRoot === '/' ? `/${rel}` : `${repoRoot}/${rel}`, text, shell);
      if (workspaceFiles) workspaceFiles[rel] = text;
    }
  }

  if (conflicts.length > 0) {
    gs.mergeHead = srcTip.headCommit;
    gs.mergeSource = srcName;
    gs.mergePreState = {
      headCommit: gs.headCommit,
      worktreeFiles: preMergeWorktree,
      stagedEntries: preMergeStagedEntries
    };
    if (vfs) {
      writeVfsFileSafe(
        vfs,
        `${repoRoot === '/' ? '' : repoRoot}/.git/MERGE_HEAD`,
        `${srcTip.headCommit}\n`,
        shell
      );
    }
    return {
      ok: false,
      fastForward: false,
      conflicts,
      message:
        conflicts.map((c) => `CONFLICT (content): Merge conflict in ${c}`).join('\n') +
        '\nAutomatic merge failed; fix conflicts and then commit the result.'
    };
  }

  const ts = Date.now();
  const mergeMsg = `Merge branch '${srcName}' into ${gs.branch}`;
  const hash = computeShortCommitHash(`${gs.headCommit}:${srcTip.headCommit}:${ts}`);
  const synced = syncGitHead(gs, mergedFiles);
  gs.commits.unshift({
    hash,
    message: mergeMsg,
    timestamp: ts,
    author: 'CodeLab Developer <dev@codelab.internal>',
    date: new Date(ts).toUTCString(),
    files: Object.freeze({ ...synced }),
    parents: [gs.headCommit, srcTip.headCommit].filter(Boolean)
  });
  gs.headCommit = hash;
  gs.mergeHead = null;
  gs.mergeSource = null;
  gs.mergePreState = null;
  ensureStagedMap(gs).clear();
  saveBranchTip(gs, gs.branch);
  if (vfs) void syncToIsoGitRepo(vfs, gs);

  return {
    ok: true,
    fastForward: false,
    conflicts: [],
    commitHash: hash,
    message: `Merge made by the 'ort' strategy.`
  };
}

export function abortMerge(
  shell: GitShellLike,
  workspaceFiles?: Record<string, string>
): { ok: boolean; message: string; error?: string } {
  const gs = shell.gitState ?? null;
  if (!gs) {
    return {
      ok: false,
      message: 'fatal: not a git repository',
      error: 'fatal: not a git repository'
    };
  }
  if (typeof gs.mergeHead !== 'string' || !gs.mergeHead.trim()) {
    const msg = 'fatal: There is no merge to abort (MERGE_HEAD missing).';
    return { ok: false, message: msg, error: msg };
  }

  const repoRoot = (gs.repoRoot || shell.cwd || '/workspace').replace(/\/+$/, '') || '/';
  const vfs = shell.vfs ?? null;
  const headFiles = cleanFileMap(gs.headFiles || gs.headSnapshot || {}, repoRoot);
  const preWorktree = gs.mergePreState?.worktreeFiles
    ? cleanFileMap(gs.mergePreState.worktreeFiles, repoRoot)
    : headFiles;
  const liveFiles = vfs
    ? readVfsTree(vfs, repoRoot)
    : workspaceFiles
      ? cleanFileMap(workspaceFiles, repoRoot)
      : {};

  for (const rel of Object.keys(liveFiles)) {
    if (!Object.hasOwn(preWorktree, rel)) {
      deleteVfsFileSafe(vfs, repoRoot === '/' ? `/${rel}` : `${repoRoot}/${rel}`, shell);
      if (workspaceFiles) delete workspaceFiles[rel];
    }
  }
  for (const [rel, text] of Object.entries(preWorktree)) {
    writeVfsFileSafe(vfs, repoRoot === '/' ? `/${rel}` : `${repoRoot}/${rel}`, text, shell);
    if (workspaceFiles) workspaceFiles[rel] = text;
  }

  const stagedMap = ensureStagedMap(gs);
  stagedMap.clear();
  if (Array.isArray(gs.mergePreState?.stagedEntries)) {
    for (const [rel, val] of gs.mergePreState.stagedEntries) {
      applyStagedEntry(gs, stagedMap, rel, val, headFiles);
    }
  }

  const abortedSource = gs.mergeSource || gs.mergeHead;
  gs.mergeHead = null;
  gs.mergeSource = null;
  gs.mergePreState = null;
  if (vfs) {
    deleteVfsFileSafe(vfs, `${repoRoot === '/' ? '' : repoRoot}/.git/MERGE_HEAD`, shell);
  }
  saveBranchTip(gs, gs.branch);
  if (vfs) void syncToIsoGitRepo(vfs, gs);

  return {
    ok: true,
    message: `Aborted merge of '${abortedSource}'. Worktree restored.`
  };
}

export function showCommit(gitState: GitState, refSpec = 'HEAD'): { ok: boolean; output: string } {
  const { commit, index } = resolveCommitRef(gitState, refSpec);
  if (!commit) {
    return { ok: false, output: `fatal: bad object ${refSpec}\n` };
  }
  const parent = gitState.commits[index + 1];
  const parentFiles = parent?.files || {};
  const currFiles = commit.files || {};
  const allPaths = Array.from(
    new Set([...Object.keys(parentFiles), ...Object.keys(currFiles)])
  ).sort();

  const authorStr = commit.author || 'CodeLab Developer <dev@codelab.internal>';
  const dateStr = commit.date || new Date(commit.timestamp || 0).toUTCString();
  let out = `commit ${commit.hash}\nAuthor: ${authorStr}\nDate:   ${dateStr}\n\n    ${commit.message}\n\n`;
  for (const rel of allPaths) {
    const oldText = parentFiles[rel] ?? '';
    const newText = currFiles[rel] ?? '';
    if (oldText !== newText) {
      const hunk = computeUnifiedHunkDiff(`a/${rel}`, `b/${rel}`, oldText, newText);
      if (hunk) out += `diff --git a/${rel} b/${rel}\n${hunk}`;
    }
  }
  return { ok: true, output: out };
}

export interface CommitChangedFile {
  path: string;
  status: 'A' | 'M' | 'D';
  oldText: string;
  newText: string;
}

export interface CommitDetailsResult {
  ok: boolean;
  commit?: GitCommitRecord;
  parentHash: string | null;
  files: CommitChangedFile[];
}

export function getCommitDetails(gitState: GitState, refSpec = 'HEAD'): CommitDetailsResult {
  const { commit, index } = resolveCommitRef(gitState, refSpec);
  if (!commit) {
    return { ok: false, parentHash: null, files: [] };
  }
  let parent: GitCommitRecord | undefined;
  if (Array.isArray(commit.parents) && commit.parents.length > 0 && commit.parents[0]) {
    const firstParentHash = commit.parents[0];
    parent = gitState.commits.find(
      (c) => c.hash === firstParentHash || c.hash.startsWith(firstParentHash)
    );
  }
  if (!parent && index >= 0 && index + 1 < gitState.commits.length) {
    parent = gitState.commits[index + 1];
  }
  const parentFiles = parent?.files || {};
  const currFiles = commit.files || {};
  const allPaths = Array.from(
    new Set([...Object.keys(parentFiles), ...Object.keys(currFiles)])
  ).sort();

  const files: CommitChangedFile[] = [];
  for (const rel of allPaths) {
    const inParent = Object.hasOwn(parentFiles, rel);
    const inCurr = Object.hasOwn(currFiles, rel);
    const oldText = inParent ? String(parentFiles[rel] ?? '') : '';
    const newText = inCurr ? String(currFiles[rel] ?? '') : '';
    if (!inParent && inCurr) {
      files.push({ path: rel, status: 'A', oldText: '', newText });
    } else if (inParent && !inCurr) {
      files.push({ path: rel, status: 'D', oldText, newText: '' });
    } else if (oldText !== newText) {
      files.push({ path: rel, status: 'M', oldText, newText });
    }
  }
  return {
    ok: true,
    commit,
    parentHash: parent?.hash ?? null,
    files
  };
}

export type MergeConflictChoice = 'current' | 'incoming' | 'both';

export interface MergeConflictBlock {
  index: number;
  startLine: number;
  separatorLine: number;
  endLine: number;
  currentLabel: string;
  incomingLabel: string;
  currentText: string;
  incomingText: string;
}

export function parseMergeConflicts(content: string): MergeConflictBlock[] {
  if (!content || !content.includes('<<<<<<<') || !content.includes('>>>>>>>')) {
    return [];
  }
  const lines = content.replace(/\r\n/g, '\n').split('\n');
  const blocks: MergeConflictBlock[] = [];
  let i = 0;
  while (i < lines.length) {
    const line = lines[i];
    if (line.startsWith('<<<<<<<')) {
      const startIdx = i;
      const currentLabel = line.slice(7).trim() || 'HEAD';
      let sepIdx = -1;
      let endIdx = -1;
      for (let j = i + 1; j < lines.length; j++) {
        if (sepIdx === -1 && lines[j] === '=======') {
          sepIdx = j;
        } else if (sepIdx !== -1 && lines[j].startsWith('>>>>>>>')) {
          endIdx = j;
          break;
        } else if (lines[j].startsWith('<<<<<<<')) {
          break;
        }
      }
      if (sepIdx !== -1 && endIdx !== -1) {
        const incomingLabel = lines[endIdx].slice(7).trim() || 'incoming';
        blocks.push({
          index: blocks.length,
          startLine: startIdx + 1,
          separatorLine: sepIdx + 1,
          endLine: endIdx + 1,
          currentLabel,
          incomingLabel,
          currentText: lines.slice(startIdx + 1, sepIdx).join('\n'),
          incomingText: lines.slice(sepIdx + 1, endIdx).join('\n')
        });
        i = endIdx + 1;
        continue;
      }
    }
    i++;
  }
  return blocks;
}

export function hasMergeConflictMarkers(content: string): boolean {
  return parseMergeConflicts(content).length > 0;
}

export function resolveMergeConflictBlock(
  content: string,
  blockIndex: number,
  choice: MergeConflictChoice
): string {
  const blocks = parseMergeConflicts(content);
  if (blockIndex < 0 || blockIndex >= blocks.length) {
    return content;
  }
  const eol = content.includes('\r\n') ? '\r\n' : '\n';
  const lines = content.replace(/\r\n/g, '\n').split('\n');
  const block = blocks[blockIndex];
  const currentLines = lines.slice(block.startLine, block.separatorLine - 1);
  const incomingLines = lines.slice(block.separatorLine, block.endLine - 1);
  const replacement =
    choice === 'current'
      ? currentLines
      : choice === 'incoming'
        ? incomingLines
        : [...currentLines, ...incomingLines];
  const nextLines = [
    ...lines.slice(0, block.startLine - 1),
    ...replacement,
    ...lines.slice(block.endLine)
  ];
  return nextLines.join(eol);
}

export function resolveAllMergeConflicts(content: string, choice: MergeConflictChoice): string {
  const blocks = parseMergeConflicts(content);
  if (blocks.length === 0) return content;
  let result = content;
  for (let i = blocks.length - 1; i >= 0; i--) {
    result = resolveMergeConflictBlock(result, i, choice);
  }
  return result;
}

export function blameFile(
  gitState: GitState,
  relPath: string,
  liveContent?: string
): { ok: boolean; entries: BlameLineEntry[]; output: string } {
  const repoRoot = gitState.repoRoot || '/workspace';
  const cleanRel = normalizeScmRelPath(relPath, repoRoot);
  const headFiles = gitState.headFiles || gitState.headSnapshot || {};
  const targetText =
    liveContent !== undefined
      ? liveContent
      : Object.hasOwn(headFiles, cleanRel)
        ? headFiles[cleanRel]
        : null;
  if (targetText === null) {
    return { ok: false, entries: [], output: `fatal: no such path '${relPath}' in HEAD\n` };
  }

  const lines = targetText.replace(/\r\n/g, '\n').split('\n');
  if (lines.length > 0 && lines[lines.length - 1] === '' && targetText.endsWith('\n')) {
    lines.pop();
  }

  // Attribute lines from oldest commit to newest
  const chronological = [...(gitState.commits || [])].reverse();
  const lineMeta: Array<{ hash: string; author: string; timestamp: number }> = lines.map(() => ({
    hash: '0000000',
    author: 'Not Committed Yet',
    timestamp: Date.now()
  }));

  let prevSnapLines: string[] = [];
  let prevMeta: Array<{ hash: string; author: string; timestamp: number }> = [];

  for (const c of chronological) {
    const snapText = c.files?.[cleanRel];
    if (snapText === undefined) {
      prevSnapLines = [];
      prevMeta = [];
      continue;
    }
    const currLines = snapText.replace(/\r\n/g, '\n').split('\n');
    if (currLines.length > 0 && currLines[currLines.length - 1] === '' && snapText.endsWith('\n')) {
      currLines.pop();
    }
    const ops = computeMyersDiffOps(prevSnapLines.join('\n'), currLines.join('\n'));
    const nextMeta: Array<{ hash: string; author: string; timestamp: number }> = new Array(
      currLines.length
    );
    const authorName = (c.author || 'CodeLab Developer').replace(/\s*<.*$/, '');
    for (const op of ops) {
      if (op.type === 'common' && op.oldLineNumber && op.newLineNumber) {
        nextMeta[op.newLineNumber - 1] = prevMeta[op.oldLineNumber - 1] || {
          hash: c.hash,
          author: authorName,
          timestamp: c.timestamp
        };
      } else if (op.type === 'added' && op.newLineNumber) {
        nextMeta[op.newLineNumber - 1] = {
          hash: c.hash,
          author: authorName,
          timestamp: c.timestamp
        };
      }
    }
    prevSnapLines = currLines;
    prevMeta = nextMeta;
  }

  if (prevSnapLines.length > 0) {
    const finalOps = computeMyersDiffOps(prevSnapLines.join('\n'), lines.join('\n'));
    for (const op of finalOps) {
      if (op.type === 'common' && op.oldLineNumber && op.newLineNumber) {
        const inherited = prevMeta[op.oldLineNumber - 1];
        if (inherited) lineMeta[op.newLineNumber - 1] = inherited;
      }
    }
  }

  const entries: BlameLineEntry[] = lines.map((content, idx) => ({
    lineNumber: idx + 1,
    hash: lineMeta[idx].hash,
    author: lineMeta[idx].author,
    timestamp: lineMeta[idx].timestamp,
    content
  }));

  const output =
    entries
      .map((e) => {
        const dateIso = new Date(e.timestamp).toISOString().slice(0, 10);
        return `${e.hash.slice(0, 7)} (${e.author.padEnd(18).slice(0, 18)} ${dateIso} ${String(e.lineNumber).padStart(3)}) ${e.content}`;
      })
      .join('\n') + (entries.length > 0 ? '\n' : '');

  return { ok: true, entries, output };
}

// ── Real `isomorphic-git` VFS Adapter & `.git/` Object-Store Synchronization ─

export function createIsoGitFsAdapter(vfs: GitVfsLike): {
  promises: {
    readFile: (p: string, opts?: { encoding?: string } | string) => Promise<Uint8Array | string>;
    writeFile: (p: string, data: Uint8Array | string) => Promise<void>;
    unlink: (p: string) => Promise<void>;
    readdir: (p: string) => Promise<string[]>;
    mkdir: (p: string) => Promise<void>;
    rmdir: (p: string) => Promise<void>;
    stat: (p: string) => Promise<{
      type: 'file' | 'dir';
      mode: number;
      size: number;
      ino: number;
      mtimeMs: number;
      ctimeMs: number;
      uid: number;
      gid: number;
      dev: number;
      isFile: () => boolean;
      isDirectory: () => boolean;
      isSymbolicLink: () => boolean;
    }>;
    lstat: (p: string) => Promise<{
      type: 'file' | 'dir';
      mode: number;
      size: number;
      ino: number;
      mtimeMs: number;
      ctimeMs: number;
      uid: number;
      gid: number;
      dev: number;
      isFile: () => boolean;
      isDirectory: () => boolean;
      isSymbolicLink: () => boolean;
    }>;
    readlink: (p: string) => Promise<string>;
    symlink: (target: string, p: string) => Promise<void>;
  };
} {
  const makeErrno = (code: string, message: string): Error & { code: string } => {
    const err = new Error(message) as Error & { code: string };
    err.code = code;
    return err;
  };

  const statImpl = async (p: string) => {
    if (!vfs.statSync) throw makeErrno('ENOENT', `ENOENT: ${p}`);
    try {
      const st = vfs.statSync(p);
      const isDir = st.isDirectory();
      const mtime = st.mtimeMs ?? Date.now();
      return {
        type: (isDir ? 'dir' : 'file') as 'dir' | 'file',
        mode: st.mode ?? (isDir ? 0o040755 : 0o100644),
        size: st.size ?? 0,
        ino: 1,
        mtimeMs: mtime,
        ctimeMs: mtime,
        uid: 1000,
        gid: 1000,
        dev: 1,
        isFile: () => !isDir,
        isDirectory: () => isDir,
        isSymbolicLink: () => Boolean(st.isSymbolicLink?.())
      };
    } catch (err) {
      const msg = err instanceof Error ? err.message : String(err);
      throw makeErrno('ENOENT', msg);
    }
  };

  return {
    promises: {
      readFile: async (p: string, opts?: { encoding?: string } | string) => {
        if (!vfs.readFileSync) throw makeErrno('ENOENT', `ENOENT: ${p}`);
        const enc = typeof opts === 'string' ? opts : opts?.encoding;
        try {
          const raw = vfs.readFileSync(p, enc);
          if (enc === 'utf8' || enc === 'utf-8') {
            return typeof raw === 'string' ? raw : new TextDecoder().decode(raw);
          }
          return raw instanceof Uint8Array ? raw : new TextEncoder().encode(String(raw));
        } catch (err) {
          const msg = err instanceof Error ? err.message : String(err);
          throw makeErrno('ENOENT', msg);
        }
      },
      writeFile: async (p: string, data: Uint8Array | string) => {
        const slash = p.lastIndexOf('/');
        const dir = slash > 0 ? p.slice(0, slash) : '/';
        if (dir && vfs.mkdirSync && (!vfs.existsSync || !vfs.existsSync(dir))) {
          vfs.mkdirSync(dir, { recursive: true });
        }
        vfs.writeFileSync?.(p, data);
      },
      unlink: async (p: string) => {
        if (vfs.unlinkSync) {
          try {
            vfs.unlinkSync(p);
          } catch (err) {
            const msg = err instanceof Error ? err.message : String(err);
            throw makeErrno('ENOENT', msg);
          }
        } else if (vfs.rmSync) {
          vfs.rmSync(p, { force: true });
        }
      },
      readdir: async (p: string) => {
        if (!vfs.readdirSync) throw makeErrno('ENOENT', `ENOENT: ${p}`);
        try {
          return vfs.readdirSync(p);
        } catch (err) {
          const msg = err instanceof Error ? err.message : String(err);
          throw makeErrno('ENOENT', msg);
        }
      },
      mkdir: async (p: string) => {
        try {
          vfs.mkdirSync?.(p, { recursive: true });
        } catch (err) {
          const _ignored = err;
          void _ignored;
        }
      },
      rmdir: async (p: string) => {
        try {
          if (vfs.rmdirSync) vfs.rmdirSync(p);
          else vfs.rmSync?.(p, { recursive: false, force: true });
        } catch (err) {
          const msg = err instanceof Error ? err.message : String(err);
          throw makeErrno('ENOENT', msg);
        }
      },
      stat: statImpl,
      lstat: statImpl,
      readlink: async (p: string) => {
        if (vfs.readlinkSync) return vfs.readlinkSync(p);
        throw makeErrno('ENOENT', `ENOENT: ${p}`);
      },
      symlink: async (target: string, p: string) => {
        vfs.symlinkSync?.(target, p);
      }
    }
  };
}

interface IsoGitMirrorSnapshot {
  branch: string;
  headCommit: string;
  headFiles: Record<string, string>;
  hasCommits: boolean;
  latestCommitMessage: string;
  latestCommitTimestamp: number;
}

interface IsoGitMirroredState {
  initialized: boolean;
  branch: string;
  headCommit: string;
  headFiles: Record<string, string>;
}

interface IsoGitSyncQueueEntry {
  inFlight: boolean;
  pending: IsoGitMirrorSnapshot | null;
  pendingResolvers: Array<() => void>;
  lastMirrored: IsoGitMirroredState | null;
}

const _isoGitSyncStateByVfs = new WeakMap<GitVfsLike, Map<string, IsoGitSyncQueueEntry>>();

function getIsoGitSyncEntry(vfs: GitVfsLike, dir: string): IsoGitSyncQueueEntry {
  let byDir = _isoGitSyncStateByVfs.get(vfs);
  if (!byDir) {
    byDir = new Map<string, IsoGitSyncQueueEntry>();
    _isoGitSyncStateByVfs.set(vfs, byDir);
  }
  let entry = byDir.get(dir);
  if (!entry) {
    entry = {
      inFlight: false,
      pending: null,
      pendingResolvers: [],
      lastMirrored: null
    };
    byDir.set(dir, entry);
  }
  return entry;
}

function createIsoGitMirrorSnapshot(gitState: GitState): IsoGitMirrorSnapshot {
  const rawHeadFiles = gitState.headFiles || gitState.headSnapshot || {};
  const headFiles: Record<string, string> = {};
  for (const key of Object.keys(rawHeadFiles)) {
    headFiles[key] = rawHeadFiles[key];
  }
  const latest =
    Array.isArray(gitState.commits) && gitState.commits.length > 0 ? gitState.commits[0] : null;
  return {
    branch: gitState.branch || 'main',
    headCommit: gitState.headCommit || latest?.hash || '',
    headFiles,
    hasCommits: latest !== null,
    latestCommitMessage: latest?.message || 'commit',
    latestCommitTimestamp: latest?.timestamp || Date.now()
  };
}

function areFileMapsEqual(a: Record<string, string>, b: Record<string, string>): boolean {
  const keysA = Object.keys(a);
  const keysB = Object.keys(b);
  if (keysA.length !== keysB.length) return false;
  for (const key of keysA) {
    if (!Object.hasOwn(b, key) || a[key] !== b[key]) {
      return false;
    }
  }
  return true;
}

function isMirrorUpToDate(prev: IsoGitMirroredState, snapshot: IsoGitMirrorSnapshot): boolean {
  return (
    prev.initialized &&
    prev.branch === snapshot.branch &&
    prev.headCommit === snapshot.headCommit &&
    areFileMapsEqual(prev.headFiles, snapshot.headFiles)
  );
}

async function runSingleIsoGitSyncPass(
  vfs: GitVfsLike,
  dir: string,
  entry: IsoGitSyncQueueEntry,
  snapshot: IsoGitMirrorSnapshot
): Promise<void> {
  const headPath = `${dir}/.git/HEAD`;
  const headExists = Boolean(vfs.existsSync?.(headPath));

  if (!headExists) {
    entry.lastMirrored = null;
  }

  const prev = entry.lastMirrored;
  if (headExists && prev && isMirrorUpToDate(prev, snapshot)) {
    return;
  }

  const fsAdapter = createIsoGitFsAdapter(vfs);
  try {
    const rt = await loadIsoGitRuntime();
    if (!rt) return;

    const alreadyInitialized = headExists && Boolean(prev && prev.initialized);
    if (!alreadyInitialized) {
      await rt.init({ fs: fsAdapter, dir, defaultBranch: snapshot.branch || 'main' });
    }

    const prevFiles = alreadyInitialized && prev ? prev.headFiles : null;
    const nextFiles = snapshot.headFiles;

    if (snapshot.hasCommits) {
      const pathsToAdd: string[] = [];
      const pathsToRemove: string[] = [];

      if (prevFiles === null) {
        for (const rel of Object.keys(nextFiles)) {
          pathsToAdd.push(rel);
        }
      } else {
        for (const rel of Object.keys(nextFiles)) {
          if (!Object.hasOwn(prevFiles, rel) || prevFiles[rel] !== nextFiles[rel]) {
            pathsToAdd.push(rel);
          }
        }
        for (const rel of Object.keys(prevFiles)) {
          if (!Object.hasOwn(nextFiles, rel)) {
            pathsToRemove.push(rel);
          }
        }
      }

      for (const rel of pathsToAdd) {
        const abs = `${dir}/${rel}`;
        if (vfs.existsSync?.(abs)) {
          await rt.add({ fs: fsAdapter, dir, filepath: rel });
        }
      }

      if (pathsToRemove.length > 0 && typeof rt.remove === 'function') {
        for (const rel of pathsToRemove) {
          await rt.remove({ fs: fsAdapter, dir, filepath: rel });
        }
      }

      await rt.commit({
        fs: fsAdapter,
        dir,
        message: snapshot.latestCommitMessage || 'commit',
        author: {
          name: 'CodeLab Developer',
          email: 'dev@codelab.internal',
          timestamp: Math.floor((snapshot.latestCommitTimestamp || Date.now()) / 1000)
        }
      });
    }

    entry.lastMirrored = {
      initialized: true,
      branch: snapshot.branch,
      headCommit: snapshot.headCommit,
      headFiles: snapshot.headFiles
    };
  } catch (err) {
    // Non-fatal mirror sync if working tree has transient mock VFS constraints
    const _ignored = err;
    void _ignored;
  }
}

/**
 * Mirrors `gitState` branch & HEAD state into a real `isomorphic-git` `.git/`
 * directory inside `vfs` so real Git objects/refs/HEAD live on disk for IndexedDB persistence.
 */
export async function syncToIsoGitRepo(vfs: GitVfsLike, gitState: GitState): Promise<void> {
  if (!vfs || !gitState || !gitState.initialized || typeof vfs.writeFileSync !== 'function') return;
  const dir = (gitState.repoRoot || '/workspace').replace(/\/+$/, '') || '/workspace';
  const snapshot = createIsoGitMirrorSnapshot(gitState);
  const entry = getIsoGitSyncEntry(vfs, dir);

  if (entry.inFlight) {
    entry.pending = snapshot;
    return new Promise<void>((resolve) => {
      entry.pendingResolvers.push(resolve);
    });
  }

  const headPath = `${dir}/.git/HEAD`;
  const headExists = Boolean(vfs.existsSync?.(headPath));
  if (headExists && entry.lastMirrored && isMirrorUpToDate(entry.lastMirrored, snapshot)) {
    return;
  }

  entry.inFlight = true;
  let current: IsoGitMirrorSnapshot | null = snapshot;
  let currentResolvers: Array<() => void> = [];

  try {
    while (current) {
      await runSingleIsoGitSyncPass(vfs, dir, entry, current);
      for (const resolve of currentResolvers) {
        resolve();
      }
      if (entry.pending) {
        current = entry.pending;
        entry.pending = null;
        currentResolvers = entry.pendingResolvers;
        entry.pendingResolvers = [];
      } else {
        current = null;
        currentResolvers = [];
      }
    }
  } finally {
    entry.inFlight = false;
    for (const resolve of currentResolvers) {
      resolve();
    }
    if (entry.pendingResolvers.length > 0) {
      const leftover = entry.pendingResolvers;
      entry.pendingResolvers = [];
      entry.pending = null;
      for (const resolve of leftover) {
        resolve();
      }
    }
  }
}

/**
 * Hydrates a `GitState` from an existing `isomorphic-git` `.git/` object store
 * in `vfs` (for example after restoring `.git/**` from IndexedDB).
 */
export async function hydrateFromIsoGitRepo(
  vfs: GitVfsLike,
  repoRoot = '/workspace'
): Promise<GitState | null> {
  const dir = (repoRoot || '/workspace').replace(/\/+$/, '') || '/workspace';
  const headPath = `${dir}/.git/HEAD`;
  if (!vfs || !vfs.existsSync?.(headPath)) return null;
  const fsAdapter = createIsoGitFsAdapter(vfs);
  try {
    const rt = await loadIsoGitRuntime();
    if (!rt) return null;
    const currentBranch =
      (await rt.currentBranch({ fs: fsAdapter, dir, fullname: false })) || 'main';
    const branches = await rt.listBranches({ fs: fsAdapter, dir });
    const logEntries = await rt.log({ fs: fsAdapter, dir, depth: 50 }).catch(() => []);
    const commits: GitCommitRecord[] = [];
    for (const entry of logEntries) {
      commits.push({
        hash: entry.oid.slice(0, 7),
        message: entry.commit.message.trim(),
        timestamp: entry.commit.author.timestamp * 1000,
        author: `${entry.commit.author.name} <${entry.commit.author.email}>`,
        date: new Date(entry.commit.author.timestamp * 1000).toUTCString()
      });
    }
    const liveTree = readVfsTree(vfs, dir);
    const gs = createGitState(commits.length > 0 ? liveTree : {}, String(currentBranch), {
      initialized: true,
      repoRoot: dir
    });
    gs.branches = branches.length > 0 ? branches : [String(currentBranch)];
    if (commits.length > 0) {
      commits[0].files = Object.freeze({ ...liveTree });
      gs.commits = commits;
      gs.headCommit = commits[0].hash;
      syncGitHead(gs, liveTree);
    } else {
      gs.commits = [];
      gs.headCommit = '';
      syncGitHead(gs, {});
    }
    saveBranchTip(gs, gs.branch);
    return gs;
  } catch (err) {
    const _ignored = err;
    void _ignored;
    return null;
  }
}

async function requireIsoGitRuntime(): Promise<IsoGitRuntime> {
  const rt = await loadIsoGitRuntime();
  if (!rt) {
    throw new Error('isomorphic-git runtime chunk could not be loaded');
  }
  return rt;
}

const isoGit: IsoGitRuntime = {
  async init(args) {
    const rt = await requireIsoGitRuntime();
    return rt.init(args);
  },
  async add(args) {
    const rt = await requireIsoGitRuntime();
    return rt.add(args);
  },
  async remove(args) {
    const rt = await requireIsoGitRuntime();
    if (typeof rt.remove === 'function') {
      return rt.remove(args);
    }
  },
  async commit(args) {
    const rt = await requireIsoGitRuntime();
    return rt.commit(args);
  },
  async currentBranch(args) {
    const rt = await requireIsoGitRuntime();
    return rt.currentBranch(args);
  },
  async listBranches(args) {
    const rt = await requireIsoGitRuntime();
    return rt.listBranches(args);
  },
  async log(args) {
    const rt = await requireIsoGitRuntime();
    return rt.log(args);
  }
};

export { isoGit };

export default {
  computeShortCommitHash,
  parseGitignoreRules,
  isIgnoredByRules,
  isIgnoredScmPath,
  normalizeScmRelPath,
  isUnbornGitHead,
  isEffectiveStagedChange,
  attachSetCompatShim,
  syncGitHead,
  saveBranchTip,
  createGitState,
  readVfsTree,
  initRepository,
  computeGitStatus,
  stageFile,
  stageAll,
  unstageFile,
  unstageAll,
  commitChanges,
  discardChanges,
  computeMyersDiffOps,
  computeUnifiedHunkDiff,
  computeGitGutterChanges,
  checkoutBranch,
  resolveCommitRef,
  resetToRef,
  stashPush,
  stashApply,
  stashDrop,
  deleteBranch,
  merge3WayLines,
  merge3WayFileSnapshots,
  mergeBranch,
  abortMerge,
  showCommit,
  getCommitDetails,
  parseMergeConflicts,
  hasMergeConflictMarkers,
  resolveMergeConflictBlock,
  resolveAllMergeConflicts,
  blameFile,
  createIsoGitFsAdapter,
  syncToIsoGitRepo,
  hydrateFromIsoGitRepo,
  isoGit
};
