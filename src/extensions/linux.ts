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

/** Accepts `dir/file.sh`-style relative paths only: no absolute paths, `.`/`..` segments, NUL, or backslashes. */
export function isSafeWorkspacePath(rel: string): boolean {
  if (typeof rel !== 'string' || rel.length === 0 || rel.length > 1024) return false;
  if (rel.startsWith('/') || rel.includes('\\') || rel.includes('\u0000')) return false;
  return rel.split('/').every((seg) => seg.length > 0 && seg !== '.' && seg !== '..');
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
        return `Linux · booting ${this.options.distroName}…`;
      case 'unsupported':
        return 'Simulated shell (browser lacks JSPI)';
      case 'error':
        return 'Linux failed to boot · simulated shell';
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
    this._setStatus('booting');
    try {
      const sdk = await this._loadSdk();
      const support = await sdk.checkSupport();
      if (!support || !support.ok) {
        this.problems = (support && support.problems) || ['WebAssembly JSPI is not available'];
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
      this.lastError = err instanceof Error ? err.message : String(err);
      this._setStatus('error', { error: this.lastError });
      this._resolveReady(false);
      return false;
    }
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
    for (const [root, tree] of Object.entries(mounts)) {
      const files: Array<{ path: string; data: string | Uint8Array }> = [];
      flattenMountTree(tree, root.replace(/\/+$/, ''), files);
      for (const f of files) {
        await vm.exec(
          'sh',
          ['-c', 'mkdir -p "$(dirname "$1")" && cat > "$1" && chmod a+r "$1"', 'sh', f.path],
          {
            user: 'root',
            input: f.data
          }
        );
      }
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
      let written = 0;
      for (const [rel, content] of Object.entries(files || {})) {
        if (SKIP_SYNC_PREFIXES.some((p) => rel.startsWith(p))) continue;
        if (!isSafeWorkspacePath(rel))
          throw new Error(`linux: refusing unsafe workspace path "${rel}"`);
        const text = String(content ?? '');
        if (this._synced.get(rel) === text) continue;
        const target = joinGuestPath(this.options.workspaceDir, rel);
        const r = await vm.exec(
          'sh',
          ['-c', 'mkdir -p "$(dirname "$1")" && cat > "$1"', 'sh', target],
          { input: text }
        );
        if (r.exitCode !== 0) throw new Error(`linux: could not write ${target}: ${r.stderr}`);
        this._synced.set(rel, text);
        written++;
      }
      return written;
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
      // POSIX-portable find (no GNU -mindepth) so BusyBox/toybox distros work reliably.
      const listScript = [
        `cd "$1" 2>/dev/null || exit 0`,
        `find . \\( -name .git -o -name node_modules -o -name .codelab \\) -prune -o -print | while IFS= read -r p; do`,
        `  [ "$p" = "." ] && continue`,
        `  rel="\${p#./}"`,
        `  if [ -d "$rel" ]; then`,
        `    printf 'D\\t%s\\n' "$rel"`,
        `  elif [ -f "$rel" ]; then`,
        `    sz=$(wc -c < "$rel" 2>/dev/null || echo 0)`,
        `    if [ "$sz" -le 524288 ] 2>/dev/null; then`,
        `      printf 'F\\t%s\\n' "$rel"`,
        `    fi`,
        `  fi`,
        `done`
      ].join('\n');
      const listRes = await vm.exec('sh', ['-c', listScript, 'sh', wsDir], { user: 'root' });
      if (listRes.exitCode !== 0) return null;

      const folders: string[] = [];
      const filePaths: string[] = [];
      for (const line of String(listRes.stdout || '').split('\n')) {
        if (!line) continue;
        const tab = line.indexOf('\t');
        if (tab <= 0) continue;
        const kind = line.slice(0, tab);
        const rel = line.slice(tab + 1).replace(/\/+$/, '');
        if (!rel || SKIP_SYNC_PREFIXES.some((p) => rel.startsWith(p)) || !isSafeWorkspacePath(rel))
          continue;
        if (kind === 'D') folders.push(rel);
        else if (kind === 'F') filePaths.push(rel);
      }

      const files: Record<string, string> = {};
      for (const rel of filePaths) {
        const target = joinGuestPath(wsDir, rel);
        const r = await vm.exec('cat', [target], { user: 'root' });
        if (r.exitCode === 0) {
          files[rel] = r.stdout;
          this._synced.set(rel, r.stdout);
        }
      }
      // Prune deleted paths from _synced cache
      for (const key of Array.from(this._synced.keys())) {
        if (!Object.prototype.hasOwnProperty.call(files, key)) {
          this._synced.delete(key);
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
    if (!(await this.boot())) return false;
    const sdk = await this._loadSdk();
    const target = snap || this._stepSnapshot || this._baseSnapshot;
    await this._closeAllPtys();
    const old = this.vm;
    this.vm = null;
    this._synced.clear();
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
