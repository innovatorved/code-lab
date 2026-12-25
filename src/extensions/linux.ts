import {
  DEFAULT_UNKERNEL_SDK_URL,
  UNKERNEL_VERSION,
  isSafeAssetUrl,
  parseLinuxOptions,
  type LinuxExtensionOptions,
  type LinuxMountTree,
  type LinuxStatus,
  type ResolvedLinuxOptions
} from '../linux-options';

/**
 * Real Linux Terminal Extension for CodeLab (`@innovatorved/code-lab/extensions/linux`)
 *
 * Boots a real Linux kernel compiled to WebAssembly (unkernel) inside a Web Worker and
 * exposes it to the workbench: raw pty terminal sessions, `setup`/`check` scripts for
 * `language: 'sh'` guided steps, snapshots for per-step reset, and file sync from the
 * editor into the guest. The unkernel SDK is loaded lazily from `sdkUrl` (pinned on
 * jsDelivr by default) so it never enters code-lab's core bundles. Browsers without
 * JSPI get `status: 'unsupported'` and the workbench keeps its simulated POSIX shell.
 */

export { DEFAULT_UNKERNEL_SDK_URL, UNKERNEL_VERSION };
export type { LinuxExtensionOptions, LinuxStatus };

// ── Minimal structural view of the unkernel SDK (only what this file calls) ──

export interface UnkernelExecResult {
  stdout: string;
  stderr: string;
  exitCode: number | null;
  signal: number | null;
}

export interface UnkernelPty {
  readonly output: ReadableStream<Uint8Array>;
  readonly ended: Promise<unknown>;
  write(data: Uint8Array | string): Promise<void>;
  resize(cols: number, rows: number): void;
  kill(signal?: string): void;
  close(): Promise<void>;
}

export interface UnkernelVm {
  exec(
    file: string,
    args?: string[],
    opts?: {
      input?: string | Uint8Array;
      user?: string | number;
      cwd?: string;
      env?: Record<string, string>;
      signal?: AbortSignal;
    }
  ): Promise<UnkernelExecResult>;
  spawn(
    file?: string,
    args?: string[],
    opts?: {
      cols?: number;
      rows?: number;
      cwd?: string;
      user?: string | number;
      env?: Record<string, string>;
    }
  ): Promise<UnkernelPty>;
  snapshot(opts?: { stop?: boolean }): Promise<unknown>;
  stop(): void;
  readonly exited?: Promise<unknown>;
}

export interface UnkernelSdk {
  checkSupport(): Promise<{ ok: boolean; problems?: string[] }>;
  createKernel(opts: Record<string, unknown>): Promise<UnkernelVm>;
}

export interface LinuxCheckResult {
  pass: boolean;
  exitCode: number | null;
  stdout: string;
  stderr: string;
  timedOut: boolean;
  durationMs: number;
}

export interface LinuxTerminalTarget {
  writeRaw(data: string | Uint8Array): void;
  onData: ((data: string) => void) | null;
  xterm?: { cols: number; rows: number } | null;
}

export interface LinuxRunOptions {
  user?: string | number;
  cwd?: string;
  input?: string;
  timeoutMs?: number;
}

interface TerminalSession {
  id: string;
  target: LinuxTerminalTarget;
  pty: UnkernelPty | null;
  cols: number;
  rows: number;
  closed: boolean;
}

type StatusListener = (
  status: LinuxStatus,
  detail?: { problems?: string[]; error?: string }
) => void;

export type LinuxControllerOptions = LinuxExtensionOptions & {
  /** Test seam / advanced hosts: supply the SDK object (or a loader) instead of importing `sdkUrl`. */
  sdk?: UnkernelSdk | (() => Promise<UnkernelSdk>);
};

const SKIP_SYNC_PREFIXES = ['.git/', '.codelab/', 'node_modules/'];
const MAX_PULL_FILE_BYTES = 524288;
const BASE64_LINE_WIDTH = 4096;

interface PullCacheEntry {
  size: number;
  fingerprint: string;
  content: string;
}

interface ManifestDirEntry {
  kind: 'D';
  rel: string;
}

interface ManifestFileEntry {
  kind: 'F';
  rel: string;
  size: number | null;
  fingerprint: string | null;
}

type ManifestEntry = ManifestDirEntry | ManifestFileEntry;

/** Accepts `dir/file.sh`-style relative paths only: no absolute paths, `.`/`..` segments, NUL, newlines, or backslashes. */
export function isSafeWorkspacePath(rel: string): boolean {
  if (typeof rel !== 'string' || rel.length === 0 || rel.length > 1024) return false;
  if (
    rel.startsWith('/') ||
    rel.includes('\\') ||
    rel.includes('\u0000') ||
    rel.includes('\n') ||
    rel.includes('\r')
  )
    return false;
  return rel.split('/').every((seg) => seg.length > 0 && seg !== '.' && seg !== '..');
}

function encodeBase64(data: string | Uint8Array): string {
  const bytes = typeof data === 'string' ? new TextEncoder().encode(data) : data;
  if (bytes.length === 0) return '';
  if (typeof Buffer !== 'undefined') {
    return Buffer.from(bytes.buffer, bytes.byteOffset, bytes.byteLength).toString('base64');
  }
  let binary = '';
  const chunk = 0x8000;
  for (let i = 0; i < bytes.length; i += chunk) {
    binary += String.fromCharCode(...bytes.subarray(i, i + chunk));
  }
  return btoa(binary);
}

function decodeBase64ToBytes(b64: string): Uint8Array {
  const clean = b64.replace(/\s+/g, '');
  if (!clean) return new Uint8Array(0);
  if (typeof Buffer !== 'undefined') {
    const buf = Buffer.from(clean, 'base64');
    return new Uint8Array(buf.buffer, buf.byteOffset, buf.byteLength);
  }
  const binary = atob(clean);
  const bytes = new Uint8Array(binary.length);
  for (let i = 0; i < binary.length; i++) {
    bytes[i] = binary.charCodeAt(i);
  }
  return bytes;
}

function formatBatchWritePayload(
  entries: Array<{ path: string; data: string | Uint8Array }>
): string {
  const parts: string[] = [];
  for (const entry of entries) {
    parts.push(`${entry.path}\n`);
    const b64 = encodeBase64(entry.data);
    for (let i = 0; i < b64.length; i += BASE64_LINE_WIDTH) {
      parts.push(`${b64.slice(i, i + BASE64_LINE_WIDTH)}\n`);
    }
    parts.push('.\n');
  }
  return parts.join('');
}

function parseManifestLine(rawLine: string): ManifestEntry | null {
  const line = rawLine.endsWith('\r') ? rawLine.slice(0, -1) : rawLine;
  if (!line) return null;
  if (line.startsWith('D\t')) {
    const rel = line.slice(2).replace(/^\.\//, '').replace(/\/+$/, '');
    return { kind: 'D', rel };
  }
  if (line.startsWith('F\t')) {
    const t1 = line.indexOf('\t', 2);
    const t2 = t1 !== -1 ? line.indexOf('\t', t1 + 1) : -1;
    if (t1 === -1 || t2 === -1) {
      const rel = line.slice(2).replace(/^\.\//, '').replace(/\/+$/, '');
      return { kind: 'F', rel, size: null, fingerprint: null };
    }
    const sizeRaw = line.slice(2, t1);
    const fpRaw = line.slice(t1 + 1, t2);
    const rel = line
      .slice(t2 + 1)
      .replace(/^\.\//, '')
      .replace(/\/+$/, '');
    const size = /^\d+$/.test(sizeRaw) ? Number(sizeRaw) : null;
    const fingerprint = fpRaw.length > 0 ? fpRaw : null;
    return { kind: 'F', rel, size, fingerprint };
  }
  return null;
}

function parseBatchReadOutput(stdout: string): Map<string, Uint8Array> {
  const out = new Map<string, Uint8Array>();
  let currentRel: string | null = null;
  let chunks: string[] = [];
  for (const rawLine of stdout.split('\n')) {
    const line = rawLine.endsWith('\r') ? rawLine.slice(0, -1) : rawLine;
    if (currentRel === null) {
      if (line.startsWith('OK\t')) {
        currentRel = line.slice(3);
        chunks = [];
      }
      continue;
    }
    if (line === '.') {
      out.set(currentRel, decodeBase64ToBytes(chunks.join('')));
      currentRel = null;
      chunks = [];
    } else if (line.length > 0) {
      chunks.push(line);
    }
  }
  return out;
}

function joinGuestPath(dir: string, rel: string): string {
  return `${dir.replace(/\/+$/, '')}/${rel}`;
}

function flattenMountTree(
  tree: LinuxMountTree,
  prefix: string,
  out: Array<{ path: string; data: string | Uint8Array }>
): void {
  for (const [name, value] of Object.entries(tree)) {
    if (!isSafeWorkspacePath(name) || name.includes('/')) {
      throw new Error(`linux: invalid lesson file name "${name}"`);
    }
    const full = `${prefix}/${name}`;
    if (typeof value === 'string' || value instanceof Uint8Array) {
      out.push({ path: full, data: value });
    } else {
      flattenMountTree(value, full, out);
    }
  }
}

async function importSdk(sdkUrl: string): Promise<UnkernelSdk> {
  if (!isSafeAssetUrl(sdkUrl))
    throw new Error('linux: sdkUrl must be an https: URL or a same-origin path');
  const base = typeof document !== 'undefined' && document.baseURI ? document.baseURI : undefined;
  const resolved = base ? new URL(sdkUrl, base).href : sdkUrl;
  const mod = (await import(
    /* @vite-ignore */ /* webpackIgnore: true */ resolved
  )) as Partial<UnkernelSdk>;
  if (typeof mod.createKernel !== 'function' || typeof mod.checkSupport !== 'function') {
    throw new Error(`linux: ${resolved} is not an unkernel SDK module`);
  }
  return mod as UnkernelSdk;
}

export class LinuxController {
  public status: LinuxStatus = 'idle';
  public problems: string[] = [];
  public lastError: string | null = null;
  public readonly options: ResolvedLinuxOptions;
  public vm: UnkernelVm | null = null;
  public bootMs: number | null = null;
  public ready: Promise<boolean>;

  private readonly _sdkSource: UnkernelSdk | (() => Promise<UnkernelSdk>) | null;
  private _sdk: UnkernelSdk | null = null;
  private _resolveReady: (ok: boolean) => void = () => undefined;
  private _bootPromise: Promise<boolean> | null = null;
  private _listeners = new Set<StatusListener>();
  private _sessions = new Map<string, TerminalSession>();
  private _sessionSeq = 0;
  private _baseSnapshot: unknown = null;
  private _stepSnapshot: unknown = null;
  private _synced = new Map<string, string>();
  private _pullCache = new Map<string, PullCacheEntry>();
  private _queue: Promise<unknown> = Promise.resolve();

  constructor(options: LinuxControllerOptions) {
    const { sdk, ...rest } = options;
    this.options = parseLinuxOptions(rest);
    this._sdkSource = sdk || null;
    this.ready = new Promise<boolean>((resolve) => {
      this._resolveReady = resolve;
    });
    if (typeof this.options.onStatus === 'function') {
      const cb = this.options.onStatus;
      this._listeners.add((status, detail) => cb({ status, ...(detail || {}) }));
    }
  }

  public get isReady(): boolean {
    return this.status === 'ready' && this.vm !== null;
  }

  public get label(): string {
    switch (this.status) {
      case 'ready':
        return `Linux · ${this.options.distroName} · ready`;
      case 'booting':
        return `Linux · starting ${this.options.distroName}…`;
      case 'unsupported':
        return 'Simulated shell (browser not supported)';
      case 'error':
        return 'Linux unavailable · Click to retry';
      default:
        return `Linux · ${this.options.distroName}`;
    }
  }

  public onStatus(listener: StatusListener): () => void {
    this._listeners.add(listener);
    return () => this._listeners.delete(listener);
  }

  private _setStatus(status: LinuxStatus, detail?: { problems?: string[]; error?: string }): void {
    this.status = status;
    for (const fn of this._listeners) {
      try {
        fn(status, detail);
      } catch (err) {
        if (typeof console !== 'undefined') console.debug('[linux] status listener failed', err);
      }
    }
  }

  private async _loadSdk(): Promise<UnkernelSdk> {
    if (this._sdk) return this._sdk;
    const src = this._sdkSource;
    if (typeof src === 'function') this._sdk = await src();
    else if (src) this._sdk = src;
    else this._sdk = await importSdk(this.options.sdkUrl);
    return this._sdk;
  }

  private _kernelOptions(extra: Record<string, unknown> = {}): Record<string, unknown> {
    const opts: Record<string, unknown> = {
      distro: this.options.distroUrl,
      memoryMiB: this.options.memoryMiB,
      worker: true,
      ...extra
    };
    if (this.options.persist === 'opfs') {
      opts.disks = [{ kind: 'data', template: 'bundled', backend: 'opfs' }];
    }
    return opts;
  }

  /** Boot once; later calls return the same promise. Resolves `false` when unsupported or failed. */
  public boot(): Promise<boolean> {
    if (this._bootPromise) return this._bootPromise;
    this._bootPromise = this._boot();
    return this._bootPromise;
  }

  private async _boot(): Promise<boolean> {
    const t0 = typeof performance !== 'undefined' ? performance.now() : Date.now();
    this.lastError = null;
    this._setStatus('booting');
    try {
      const sdk = await this._loadSdk();
      const support = await sdk.checkSupport();
      if (!support || !support.ok) {
        this.problems = (support && support.problems) || [
          'Browser lacks required WebAssembly features'
        ];
        this._setStatus('unsupported', { problems: this.problems });
        this._resolveReady(false);
        return false;
      }
      this.vm = await sdk.createKernel(this._kernelOptions());
      await this._prepareGuest();
      if (this.options.persist === 'none') {
        this._baseSnapshot = await this.vm.snapshot();
      }
      this.bootMs = Math.round(
        (typeof performance !== 'undefined' ? performance.now() : Date.now()) - t0
      );
      this._setStatus('ready');
      for (const s of this._sessions.values()) {
        if (!s.closed && !s.pty) await this._openPty(s);
      }
      this._resolveReady(true);
      return true;
    } catch (err) {
      this._bootPromise = null;
      this.vm = null;
      this.lastError = err instanceof Error ? err.message : String(err);
      this._setStatus('error', { error: this.lastError });
      this._resolveReady(false);
      this.ready = new Promise<boolean>((resolve) => {
        this._resolveReady = resolve;
      });
      return false;
    }
  }

  private async _writeFilesBatch(
    vm: UnkernelVm,
    entries: Array<{ path: string; data: string | Uint8Array }>,
    opts: { user?: string | number; chmodAllRead?: boolean } = {}
  ): Promise<UnkernelExecResult> {
    const chmodLine = opts.chmodAllRead ? '  chmod a+r "$p" || exit 1\n' : '';
    const script = [
      'while IFS= read -r p; do',
      '  [ -n "$p" ] || continue',
      '  mkdir -p "$(dirname "$p")" || exit 1',
      '  {',
      '    while IFS= read -r chunk; do',
      '      [ "$chunk" = "." ] && break',
      '      printf \'%s\\n\' "$chunk"',
      '    done',
      '  } | base64 -d > "$p" || exit 1',
      chmodLine ? chmodLine.trimEnd() : '',
      'done'
    ]
      .filter(Boolean)
      .join('\n');
    const execOpts: { input: string; user?: string | number } = {
      input: formatBatchWritePayload(entries)
    };
    if (opts.user !== undefined) execOpts.user = opts.user;
    return vm.exec('sh', ['-c', script], execOpts);
  }

  private async _prepareGuest(): Promise<void> {
    const vm = this._requireVm();
    const dir = this.options.workspaceDir;
    await vm.exec(
      'sh',
      ['-c', 'mkdir -p "$1" && chown 1000:1000 "$1" 2>/dev/null; true', 'sh', dir],
      { user: 'root' }
    );
    const mounts = this.options.lessonMounts || {};
    const files: Array<{ path: string; data: string | Uint8Array }> = [];
    for (const [root, tree] of Object.entries(mounts)) {
      flattenMountTree(tree, root.replace(/\/+$/, ''), files);
    }
    if (files.length > 0) {
      const r = await this._writeFilesBatch(vm, files, { user: 'root', chmodAllRead: true });
      if (r.exitCode !== 0) throw new Error(`linux: could not write lesson mounts: ${r.stderr}`);
    }
  }

  private _requireVm(): UnkernelVm {
    if (!this.vm) throw new Error('linux: machine is not running');
    return this.vm;
  }

  /** Serialize guest-mutating operations so reset/check/sync never interleave. */
  private _enqueue<T>(fn: () => Promise<T>): Promise<T> {
    const run = this._queue.then(fn, fn);
    this._queue = run.then(
      () => undefined,
      () => undefined
    );
    return run;
  }

  public async exec(
    file: string,
    args: string[] = [],
    opts: LinuxRunOptions = {}
  ): Promise<LinuxCheckResult> {
    if (!(await this.boot())) throw new Error(`linux: machine unavailable (${this.status})`);
    const vm = this._requireVm();
    const timeoutMs = opts.timeoutMs || this.options.defaultTimeoutMs;
    const ctrl = new AbortController();
    const timer = setTimeout(() => ctrl.abort(), timeoutMs);
    const t0 = Date.now();
    try {
      const r = await vm.exec(file, args, {
        cwd: opts.cwd || this.options.workspaceDir,
        user: opts.user,
        input: opts.input,
        signal: ctrl.signal
      });
      return {
        pass: r.exitCode === 0,
        exitCode: r.exitCode,
        stdout: String(r.stdout ?? ''),
        stderr: String(r.stderr ?? ''),
        timedOut: false,
        durationMs: Date.now() - t0
      };
    } catch (err) {
      if (ctrl.signal.aborted) {
        return {
          pass: false,
          exitCode: null,
          stdout: '',
          stderr: `Timed out after ${timeoutMs} ms\n`,
          timedOut: true,
          durationMs: Date.now() - t0
        };
      }
      throw err;
    } finally {
      clearTimeout(timer);
    }
  }

  /** Push changed workspace files into the guest (`workspaceDir`). Unsafe paths are rejected. */
  public syncFiles(files: Record<string, string>): Promise<number> {
    return this._enqueue(async () => {
      if (!(await this.boot())) return 0;
      const vm = this._requireVm();
      const pending: Array<{ rel: string; path: string; data: string }> = [];
      for (const [rel, content] of Object.entries(files || {})) {
        if (SKIP_SYNC_PREFIXES.some((p) => rel.startsWith(p))) continue;
        if (!isSafeWorkspacePath(rel))
          throw new Error(`linux: refusing unsafe workspace path "${rel}"`);
        const text = String(content ?? '');
        if (this._synced.get(rel) === text) continue;
        pending.push({ rel, path: joinGuestPath(this.options.workspaceDir, rel), data: text });
      }
      if (pending.length === 0) return 0;
      const r = await this._writeFilesBatch(vm, pending);
      for (const entry of pending) {
        this._pullCache.delete(entry.rel);
      }
      if (r.exitCode !== 0) {
        throw new Error(`linux: could not write workspace files: ${r.stderr}`);
      }
      for (const entry of pending) {
        this._synced.set(entry.rel, entry.data);
      }
      return pending.length;
    });
  }

  /** Read a workspace file back from the guest (for example after the learner edited it with vim). */
  public async readFile(rel: string): Promise<string | null> {
    if (!isSafeWorkspacePath(rel))
      throw new Error(`linux: refusing unsafe workspace path "${rel}"`);
    const r = await this.exec('cat', [joinGuestPath(this.options.workspaceDir, rel)]);
    return r.exitCode === 0 ? r.stdout : null;
  }

  /** Pull workspace files and directories from the guest (`workspaceDir`) back to the host. */
  public pullWorkspaceFiles(): Promise<{
    files: Record<string, string>;
    folders: string[];
  } | null> {
    return this._enqueue(async () => {
      if (!this.isReady || !this.vm) return null;
      const vm = this.vm;
      const wsDir = this.options.workspaceDir.replace(/\/+$/, '') || '/workspace';
      // POSIX-portable find + batched stat (no GNU -mindepth, no per-file wc -c forks) so BusyBox/toybox distros work reliably.
      const manifestScript = [
        'cd "$1" 2>/dev/null || exit 0',
        "if stat -c '%s\t%i|%Y|%Z|%y' . >/dev/null 2>&1; then",
        "  fmt='F\t%s\t%i|%Y|%Z|%y\t%n'",
        '  find . \\( -name .git -o -name node_modules -o -name .codelab \\) -prune \\',
        "    -o \\( -type d ! -name . -exec printf 'D\\t%s\\n' {} + \\) \\",
        '    -o \\( -type f -exec stat -c "$fmt" {} + \\)',
        "elif stat -c '%s\t%i|%Y|%Z' . >/dev/null 2>&1; then",
        "  fmt='F\t%s\t%i|%Y|%Z\t%n'",
        '  find . \\( -name .git -o -name node_modules -o -name .codelab \\) -prune \\',
        "    -o \\( -type d ! -name . -exec printf 'D\\t%s\\n' {} + \\) \\",
        '    -o \\( -type f -exec stat -c "$fmt" {} + \\)',
        'else',
        '  find . \\( -name .git -o -name node_modules -o -name .codelab \\) -prune \\',
        "    -o \\( -type d ! -name . -exec printf 'D\\t%s\\n' {} + \\) \\",
        "    -o \\( -type f -exec printf 'F\\t\\t\\t%s\\n' {} + \\)",
        'fi'
      ].join('\n');
      const listRes = await vm.exec('sh', ['-c', manifestScript, 'sh', wsDir], { user: 'root' });
      if (listRes.exitCode !== 0) return null;

      const folders: string[] = [];
      const seenFolders = new Set<string>();
      const files: Record<string, string> = {};
      const toFetch: ManifestFileEntry[] = [];
      const fetchMeta = new Map<string, ManifestFileEntry>();

      for (const rawLine of String(listRes.stdout || '').split('\n')) {
        const entry = parseManifestLine(rawLine);
        if (!entry) continue;
        const rel = entry.rel;
        if (!rel || SKIP_SYNC_PREFIXES.some((p) => rel.startsWith(p)) || !isSafeWorkspacePath(rel))
          continue;
        if (entry.kind === 'D') {
          if (!seenFolders.has(rel)) {
            seenFolders.add(rel);
            folders.push(rel);
          }
          continue;
        }
        if (entry.size !== null && entry.size > MAX_PULL_FILE_BYTES) continue;
        const cached = this._pullCache.get(rel);
        if (
          cached &&
          entry.size !== null &&
          entry.fingerprint !== null &&
          cached.size === entry.size &&
          cached.fingerprint === entry.fingerprint
        ) {
          files[rel] = cached.content;
          this._synced.set(rel, cached.content);
        } else {
          toFetch.push(entry);
          fetchMeta.set(rel, entry);
        }
      }

      if (toFetch.length > 0) {
        const fetchScript = [
          'cd "$1" 2>/dev/null || exit 0',
          'while IFS= read -r rel; do',
          '  [ -n "$rel" ] || continue',
          '  [ -f "$rel" ] && [ -r "$rel" ] || continue',
          '  printf \'OK\\t%s\\n\' "$rel"',
          '  base64 < "$rel"',
          "  printf '\\n.\\n'",
          'done'
        ].join('\n');
        const fetchInput = `${toFetch.map((e) => e.rel).join('\n')}\n`;
        const fetchRes = await vm.exec('sh', ['-c', fetchScript, 'sh', wsDir], {
          user: 'root',
          input: fetchInput
        });
        if (fetchRes.exitCode !== 0) return null;

        const decoder = new TextDecoder();
        const fetchedBytes = parseBatchReadOutput(String(fetchRes.stdout || ''));
        for (const [rel, bytes] of fetchedBytes.entries()) {
          const meta = fetchMeta.get(rel);
          if (!meta) continue;
          if (bytes.byteLength > MAX_PULL_FILE_BYTES) continue;
          const content = decoder.decode(bytes);
          files[rel] = content;
          this._synced.set(rel, content);
          if (meta.size !== null && meta.fingerprint !== null) {
            this._pullCache.set(rel, { size: meta.size, fingerprint: meta.fingerprint, content });
          } else {
            this._pullCache.delete(rel);
          }
        }
      }

      // Prune deleted paths from _synced and _pullCache
      for (const key of Array.from(this._synced.keys())) {
        if (!Object.prototype.hasOwnProperty.call(files, key)) {
          this._synced.delete(key);
        }
      }
      for (const key of Array.from(this._pullCache.keys())) {
        if (!Object.prototype.hasOwnProperty.call(files, key)) {
          this._pullCache.delete(key);
        }
      }
      return { files, folders };
    });
  }

  private _activityListeners = new Set<() => void>();
  private _activityTimer: ReturnType<typeof setTimeout> | null = null;
  private _commandPending = false;

  /** Subscribe to debounced notifications when a command finishes in a Linux PTY. */
  public onWorkspaceActivity(listener: () => void): () => void {
    this._activityListeners.add(listener);
    return () => {
      this._activityListeners.delete(listener);
    };
  }

  private _noteTerminalInput(data: string): void {
    if (
      data.includes('\r') ||
      data.includes('\n') ||
      data.includes('\x03') ||
      data.includes('\x04')
    ) {
      this._commandPending = true;
      this._scheduleWorkspaceActivity(300);
    } else if (data.length > 0) {
      this._commandPending = false;
    }
  }

  private _scheduleWorkspaceActivity(delayMs = 300): void {
    if (this._activityListeners.size === 0) return;
    if (this._activityTimer) clearTimeout(this._activityTimer);
    this._activityTimer = setTimeout(() => {
      this._activityTimer = null;
      for (const fn of this._activityListeners) {
        try {
          fn();
        } catch (_e) {
          void _e;
        }
      }
    }, delayMs);
  }

  private _bindSessionInput(session: TerminalSession): void {
    session.target.onData = (data: string) => {
      if (session.pty) {
        session.pty.write(data).catch((err) => {
          if (typeof console !== 'undefined') console.debug('[linux] pty write failed', err);
        });
        this._noteTerminalInput(data);
      }
    };
  }

  /** Run a step's setup script as root, then snapshot so `reset()` returns to this state. */
  public setup(script: string, opts: LinuxRunOptions = {}): Promise<LinuxCheckResult> {
    return this._enqueue(async () => {
      const r = await this.exec('sh', ['-c', script], { user: 'root', ...opts });
      if (r.pass) await this._snapshotStep();
      return r;
    });
  }

  /** Run a step's check script as root; exit code 0 means the step passes. */
  public check(
    script: string,
    opts: LinuxRunOptions & { files?: Record<string, string> } = {}
  ): Promise<LinuxCheckResult> {
    const { files, ...runOpts } = opts;
    const sync = files ? this.syncFiles(files) : Promise.resolve(0);
    return sync.then(() =>
      this._enqueue(() => this.exec('sh', ['-c', script], { user: 'root', ...runOpts }))
    );
  }

  public snapshot(): Promise<unknown> {
    return this._enqueue(() => this._snapshotStep());
  }

  private async _snapshotStep(): Promise<unknown> {
    if (this.options.persist !== 'none' || !this.vm) return null;
    this._stepSnapshot = await this.vm.snapshot();
    return this._stepSnapshot;
  }

  /** Restore a snapshot (default: the last step snapshot, else the fresh-boot state). Terminals reconnect. */
  public restore(snap?: unknown): Promise<boolean> {
    return this._enqueue(() => this._restore(snap));
  }

  public reset(): Promise<boolean> {
    return this.restore();
  }

  /** Forget the step snapshot so the next reset returns to the fresh-boot state. */
  public clearStepSnapshot(): void {
    this._stepSnapshot = null;
  }

  private async _restore(snap?: unknown): Promise<boolean> {
    if (this.status === 'unsupported') return false;
    if (!snap && (!this.vm || this.status === 'error')) {
      if (this.status === 'error') {
        this._bootPromise = null;
      }
      return this.boot();
    }
    if (!(await this.boot())) return false;
    const sdk = await this._loadSdk();
    const target = snap || this._stepSnapshot || this._baseSnapshot;
    await this._closeAllPtys();
    const old = this.vm;
    this.vm = null;
    this._synced.clear();
    this._pullCache.clear();
    this._setStatus('booting');
    try {
      if (old) old.stop();
      this.vm = target
        ? await sdk.createKernel(this._kernelOptions({ restore: target }))
        : await sdk.createKernel(this._kernelOptions());
      if (!target) await this._prepareGuest();
      this._setStatus('ready');
      for (const s of this._sessions.values()) {
        if (!s.closed) {
          s.target.writeRaw('\r\n\x1b[2m[machine reset]\x1b[0m\r\n');
          await this._openPty(s);
        }
      }
      return true;
    } catch (err) {
      this._bootPromise = null;
      this.vm = null;
      this.lastError = err instanceof Error ? err.message : String(err);
      this._setStatus('error', { error: this.lastError });
      return false;
    }
  }

  // ── Terminal sessions ─────────────────────────────────────────────────────

  /** Bind a raw-mode terminal to a fresh login shell in the guest. Returns a session id. */
  public attachTerminal(
    target: LinuxTerminalTarget,
    size?: { cols?: number; rows?: number }
  ): string {
    const id = `linux-pty-${++this._sessionSeq}`;
    const session: TerminalSession = {
      id,
      target,
      pty: null,
      cols: size?.cols || target.xterm?.cols || 80,
      rows: size?.rows || target.xterm?.rows || 24,
      closed: false
    };
    this._sessions.set(id, session);
    this._bindSessionInput(session);
    if (this.isReady) {
      this._openPty(session).catch((err) => {
        target.writeRaw(
          `\r\n\x1b[31m[linux] could not open a shell: ${err instanceof Error ? err.message : String(err)}\x1b[0m\r\n`
        );
      });
    } else {
      target.writeRaw(`\x1b[2mBooting Linux (${this.options.distroName})…\x1b[0m\r\n`);
      this.boot().catch((err) => {
        if (typeof console !== 'undefined') console.debug('[linux] boot failed', err);
      });
    }
    return id;
  }

  /** Type into a terminal session's shell as if the learner had (used by Run). */
  public async sendInput(id: string, data: string): Promise<boolean> {
    const s = this._sessions.get(id);
    if (!s || !s.pty) return false;
    await s.pty.write(data);
    this._noteTerminalInput(data);
    return true;
  }

  public resizeTerminal(id: string, cols: number, rows: number): void {
    const s = this._sessions.get(id);
    if (!s || !Number.isFinite(cols) || !Number.isFinite(rows) || cols < 2 || rows < 2) return;
    s.cols = Math.floor(cols);
    s.rows = Math.floor(rows);
    if (s.pty) s.pty.resize(s.cols, s.rows);
  }

  public async detachTerminal(id: string): Promise<void> {
    const s = this._sessions.get(id);
    if (!s) return;
    s.closed = true;
    this._sessions.delete(id);
    s.target.onData = null;
    const pty = s.pty;
    s.pty = null;
    if (pty) await pty.close().catch(() => undefined);
  }

  public get terminalCount(): number {
    return this._sessions.size;
  }

  private async _openPty(s: TerminalSession): Promise<void> {
    const vm = this._requireVm();
    const pty = await vm.spawn(undefined, [], {
      cols: s.cols,
      rows: s.rows,
      cwd: this.options.workspaceDir
    });
    if (s.closed) {
      await pty.close().catch(() => undefined);
      return;
    }
    s.pty = pty;
    const reader = pty.output.getReader();
    const pump = async (): Promise<void> => {
      for (;;) {
        const { value, done } = await reader.read();
        if (done) break;
        if (value && s.pty === pty) {
          s.target.writeRaw(value);
          if (this._commandPending) {
            this._scheduleWorkspaceActivity(300);
          }
        }
      }
    };
    pump()
      .catch((err) => {
        if (typeof console !== 'undefined') console.debug('[linux] pty output ended', err);
      })
      .finally(() => {
        if (s.pty !== pty || s.closed) return;
        s.pty = null;
        s.target.writeRaw('\r\n\x1b[2m[shell exited · press Enter for a new one]\x1b[0m\r\n');
        s.target.onData = (data: string) => {
          if (!data.includes('\r') || s.closed || !this.isReady) return;
          this._bindSessionInput(s);
          this._openPty(s).catch(() => undefined);
        };
      });
  }

  private async _closeAllPtys(): Promise<void> {
    const closing: Promise<void>[] = [];
    for (const s of this._sessions.values()) {
      const pty = s.pty;
      s.pty = null;
      if (pty) closing.push(pty.close().catch(() => undefined));
      this._bindSessionInput(s);
    }
    await Promise.all(closing);
  }

  public async dispose(): Promise<void> {
    if (this.status === 'disposed') return;
    if (this._activityTimer) {
      clearTimeout(this._activityTimer);
      this._activityTimer = null;
    }
    this._activityListeners.clear();
    for (const id of [...this._sessions.keys()]) await this.detachTerminal(id);
    const vm = this.vm;
    this.vm = null;
    this._synced.clear();
    this._pullCache.clear();
    this._baseSnapshot = null;
    this._stepSnapshot = null;
    if (vm) {
      await vm.exec('poweroff', [], { user: 'root' }).catch(() => undefined);
      vm.stop();
    }
    this._setStatus('disposed');
    this._resolveReady(false);
  }
}

// ── Workbench installation ──────────────────────────────────────────────────

/** The slice of `CodeLabWorkbench` this extension touches. */
export interface LinuxWorkbenchHost {
  linux?: LinuxController | null;
  enabledLanguages?: Set<string>;
  hasMultipleLanguages?: boolean;
  lang?: string;
  _onLinuxStatus?: (status: LinuxStatus) => void;
  _refreshToolbarAndTabs?: () => unknown;
  setLanguage?: (lang: string) => unknown;
  container?: unknown;
  _renderShell?: unknown;
}

export interface LinuxPlugin {
  (workbench: LinuxWorkbenchHost, runOptions?: Partial<LinuxControllerOptions>): LinuxController;
  extensionName: 'linux';
  languageId: 'sh';
  install: LinuxPlugin;
}

function installLinuxExtension(
  workbench: LinuxWorkbenchHost | null,
  options: LinuxControllerOptions
): LinuxController {
  const controller = new LinuxController(options);
  if (!workbench) {
    if (controller.options.autoBoot) void controller.boot();
    return controller;
  }
  if (workbench.linux && typeof workbench.linux.dispose === 'function') {
    void workbench.linux.dispose();
  }
  workbench.linux = controller;

  const langs =
    workbench.enabledLanguages instanceof Set ? workbench.enabledLanguages : new Set<string>();
  langs.add('sh');
  workbench.enabledLanguages = langs;
  workbench.hasMultipleLanguages = langs.size > 1;

  controller.onStatus((status) => {
    if (typeof workbench._onLinuxStatus === 'function') workbench._onLinuxStatus(status);
  });

  if (controller.options.activate && typeof workbench.setLanguage === 'function') {
    workbench.setLanguage('sh');
  } else if (typeof workbench._refreshToolbarAndTabs === 'function') {
    workbench._refreshToolbarAndTabs();
  }

  if (controller.options.autoBoot) void controller.boot();
  return controller;
}

function isWorkbenchHost(value: unknown): value is LinuxWorkbenchHost {
  return (
    typeof value === 'object' &&
    value !== null &&
    ('container' in value || '_renderShell' in value || 'enabledLanguages' in value)
  );
}

/**
 * `linuxExtension(workbench, options)` installs immediately and returns the controller.
 * `linuxExtension(options)` returns a plugin for `CodeLab.mount(el, { extensions: [...] })`.
 */
export function linuxExtension(
  workbench: LinuxWorkbenchHost | null,
  options: LinuxControllerOptions
): LinuxController;
export function linuxExtension(options: LinuxControllerOptions): LinuxPlugin;
export function linuxExtension(
  workbenchOrOptions: LinuxWorkbenchHost | LinuxControllerOptions | null,
  maybeOptions?: LinuxControllerOptions
): LinuxController | LinuxPlugin {
  if (workbenchOrOptions === null || isWorkbenchHost(workbenchOrOptions)) {
    if (!maybeOptions) throw new Error('linux: options with distroUrl are required');
    return installLinuxExtension(workbenchOrOptions as LinuxWorkbenchHost | null, maybeOptions);
  }
  const opts = workbenchOrOptions as LinuxControllerOptions;
  const { sdk: _sdk, ...validatable } = opts;
  void _sdk;
  parseLinuxOptions(validatable);
  const plugin = ((wb: LinuxWorkbenchHost, runOpts: Partial<LinuxControllerOptions> = {}) =>
    installLinuxExtension(wb, { ...opts, ...(runOpts || {}) })) as LinuxPlugin;
  plugin.extensionName = 'linux';
  plugin.languageId = 'sh';
  plugin.install = plugin;
  return plugin;
}

export function createLinuxExtension(options: LinuxControllerOptions): LinuxPlugin {
  return linuxExtension(options);
}

export default linuxExtension;
