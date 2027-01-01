/**
 * Standalone lazy runtime chunk for Python 3.12 (Pyodide WebAssembly) execution,
 * Web Worker isolation, VFS delta sync, micropip package management, and
 * matplotlib figure capture.
 *
 * Bundled to `dist/chunks/python-runtime.js` by `tools/bundle.js` and loaded on
 * demand by `PythonToolchainManager` in `src/extensions/python.ts`.
 */

import { normalizeWorkspacePath } from '@code-lab/core';
import type { PythonToolchainProgress } from '../extension-options';
import { CodeLabTestParser, type TestResultItem } from '../runtime/test-harness';
import type {
  ExtendedPythonExtensionOptions,
  PyodideFsLike,
  PyodideInstanceLike,
  PyodideMicropipMockLike,
  PythonCompileResult,
  PythonExecuteRequest,
  PythonFigureItem,
  PythonInstallPackagesOptions,
  PythonPackageInfo,
  PythonSwStdinBridge,
  PythonSwStdinReply,
  PythonVariableItem,
  PythonVfsChanges,
  PythonVfsLike
} from '../extensions/python';

interface PythonGlobalScope {
  loadPyodide?: (options: { indexURL: string }) => Promise<PyodideInstanceLike>;
}

const DEFAULT_PYTHON_CDN_BASE_URL = 'https://cdn.jsdelivr.net/pyodide/v0.27.2/full/';
const PYTHON_MAX_FIGURES_PER_RUN = 20;
const PYTHON_MAX_FIGURE_BYTES = 8 * 1024 * 1024;
const PYTHON_MAX_VARIABLES_SNAPSHOT = 200;
const PYTHON_MAX_VARIABLE_REPR_LENGTH = 200;

function normalizePythonVariables(raw: unknown): PythonVariableItem[] | undefined {
  let parsed = raw;
  if (typeof parsed === 'string') {
    if (!parsed) return undefined;
    try {
      parsed = JSON.parse(parsed);
    } catch (_err: unknown) {
      void _err;
      return undefined;
    }
  }
  if (!Array.isArray(parsed)) return undefined;
  const out: PythonVariableItem[] = [];
  for (const e of parsed) {
    if (out.length >= PYTHON_MAX_VARIABLES_SNAPSHOT) break;
    if (!e || typeof e !== 'object') continue;
    const r = e as Record<string, unknown>;
    const name = typeof r.name === 'string' ? r.name : '';
    if (!name) continue;
    let value = typeof r.value === 'string' ? r.value : '<unprintable>';
    if (value.length > PYTHON_MAX_VARIABLE_REPR_LENGTH) {
      value = value.slice(0, PYTHON_MAX_VARIABLE_REPR_LENGTH - 3) + '...';
    }
    const item: PythonVariableItem = {
      name,
      type: typeof r.type === 'string' && r.type ? r.type : 'object',
      value
    };
    if (typeof r.shape === 'string' && r.shape) item.shape = r.shape;
    out.push(item);
  }
  return out;
}

function getPythonErrorMessage(err: unknown): string {
  if (err instanceof Error) return err.message;
  if (
    typeof err === 'object' &&
    err !== null &&
    'message' in err &&
    typeof (err as { message?: unknown }).message === 'string'
  ) {
    return (err as { message: string }).message;
  }
  return String(err);
}

function decodeBase64ToUint8Array(b64: string): Uint8Array {
  if (!b64) return new Uint8Array(0);
  if (typeof Buffer !== 'undefined' && typeof Buffer.from === 'function') {
    const buf = Buffer.from(b64, 'base64');
    return new Uint8Array(buf.buffer, buf.byteOffset, buf.byteLength);
  }
  if (typeof atob === 'function') {
    const bin = atob(b64);
    const out = new Uint8Array(bin.length);
    for (let i = 0; i < bin.length; i++) {
      out[i] = bin.charCodeAt(i) & 0xff;
    }
    return out;
  }
  return new Uint8Array(0);
}

function normalizeWorkspaceCwd(rawCwd?: string): string {
  if (typeof rawCwd !== 'string') return '/workspace';
  const trimmed = rawCwd.trim();
  if (!trimmed) return '/workspace';
  const replaced = trimmed.replace(/\\/g, '/');
  const prefixed = replaced.startsWith('/') ? replaced : `/workspace/${replaced}`;
  const resolved: string[] = [];
  for (const seg of prefixed.split('/')) {
    if (!seg || seg === '.') continue;
    if (seg === '..') {
      if (resolved.length > 0) resolved.pop();
    } else {
      resolved.push(seg);
    }
  }
  const normalized = '/' + resolved.join('/');
  if (normalized === '/workspace' || normalized.startsWith('/workspace/')) {
    return normalized;
  }
  return '/workspace';
}

interface SyncedFileSnapshot {
  size: number;
  hash1: number;
  hash2: number;
}

interface PythonPyodideSyncState {
  builtinsSeeded: boolean;
  bootstrapped: boolean;
  vfsRef: PythonVfsLike | null;
  vfsId: string | null;
  lastSyncedRevision: number | null;
  syncedFiles: Map<string, SyncedFileSnapshot>;
}

const PYTHON_UTF8_ENCODER = new TextEncoder();

function toPythonBytes(content: string | Uint8Array | ArrayBufferView): Uint8Array {
  if (content instanceof Uint8Array) {
    return content;
  }
  if (ArrayBuffer.isView(content)) {
    return new Uint8Array(content.buffer, content.byteOffset, content.byteLength);
  }
  return PYTHON_UTF8_ENCODER.encode(typeof content === 'string' ? content : String(content ?? ''));
}

function createSyncedFileSnapshot(bytes: Uint8Array): SyncedFileSnapshot {
  // Dual 32-bit FNV-1a / Murmur-style hash pair over raw bytes (4 bytes/iter, binary-safe, low memory)
  const len = bytes.byteLength;
  let h1 = 0x811c9dc5 ^ len;
  let h2 = 0x9e3779b1 ^ len;
  let i = 0;
  const limit = len - 3;
  while (i < limit) {
    const w = bytes[i] | (bytes[i + 1] << 8) | (bytes[i + 2] << 16) | (bytes[i + 3] << 24);
    h1 = Math.imul(h1 ^ w, 0x01000193);
    h2 = Math.imul(h2 ^ (w + i), 0x85ebca6b);
    i += 4;
  }
  while (i < len) {
    const b = bytes[i];
    h1 = Math.imul(h1 ^ b, 0x01000193);
    h2 = Math.imul(h2 ^ (b + i), 0x85ebca6b);
    i++;
  }
  return {
    size: len,
    hash1: h1 >>> 0,
    hash2: h2 >>> 0
  };
}

function isWorkspaceFilePath(filePath: string): boolean {
  return normalizeWorkspacePath(filePath) !== null;
}

function isWorkspaceDirPath(dirPath: string): boolean {
  return normalizeWorkspacePath(dirPath, { allowRoot: true }) !== null;
}

function applyPyodideVfsSync(
  fs: PyodideFsLike,
  sync: WorkerVfsSyncPayload,
  syncedFiles: Map<string, SyncedFileSnapshot>,
  snapBytes: (b: Uint8Array) => SyncedFileSnapshot
): void {
  if (!fs || !sync) return;
  const enc = new TextEncoder();
  const safe = (fn: () => void): void => {
    try {
      fn();
    } catch (_e) {
      void _e;
    }
  };
  const toBytes = (c: unknown): Uint8Array =>
    c instanceof Uint8Array
      ? c
      : ArrayBuffer.isView(c)
        ? new Uint8Array(c.buffer, c.byteOffset, c.byteLength)
        : enc.encode(typeof c === 'string' ? c : String(c == null ? '' : c));
  const isDir = (p: string): boolean => {
    try {
      return Boolean(fs.stat && fs.isDir && fs.isDir(fs.stat(p).mode));
    } catch (_e) {
      void _e;
      return false;
    }
  };
  const removeDirRec = (dirPath: string): void => {
    const pref = dirPath.endsWith('/') ? dirPath : `${dirPath}/`;
    for (const k of Array.from(syncedFiles.keys())) if (k.startsWith(pref)) syncedFiles.delete(k);
    safe(() => {
      for (const f of fs.readdir!(dirPath)) {
        if (!f || f === '.' || f === '..') continue;
        const p = `${dirPath}/${f}`;
        if (isDir(p)) removeDirRec(p);
        else safe(() => fs.unlink!(p));
      }
    });
    safe(() => fs.rmdir!(dirPath));
  };
  const writeIntoFs = (
    p: string,
    raw: unknown,
    targetMap: Map<string, SyncedFileSnapshot>
  ): void => {
    const b = toBytes(raw);
    const par = p.slice(0, p.lastIndexOf('/')) || '/workspace';
    safe(() => {
      if (fs.mkdirTree) fs.mkdirTree(par);
      fs.writeFile(p, b);
      targetMap.set(p, snapBytes(b));
    });
  };
  if (sync.mode === 'delta') {
    for (const fp of sync.deletedFiles || []) {
      safe(() => fs.unlink!(fp));
      syncedFiles.delete(fp);
    }
    for (const dp of sync.deletedDirs || []) removeDirRec(dp);
    for (const cp of sync.createdDirs || []) safe(() => fs.mkdirTree(cp));
    const mod = sync.modifiedFiles || {};
    for (const fp of Object.keys(mod)) writeIntoFs(fp, mod[fp], syncedFiles);
    return;
  }
  const nextFiles = new Map<string, SyncedFileSnapshot>();
  const nextDirs = new Set<string>(sync.dirs || ['/workspace']);
  nextDirs.add('/workspace');
  for (const d of nextDirs) safe(() => fs.mkdirTree(d));
  const files = sync.files || {};
  for (const p of Object.keys(files)) writeIntoFs(p, files[p], nextFiles);
  if (fs.readdir && fs.unlink) {
    const prune = (dirPath: string): void =>
      safe(() => {
        for (const name of fs.readdir!(dirPath)) {
          if (!name || name === '.' || name === '..') continue;
          const cp = `${dirPath}/${name}`;
          if (isDir(cp)) {
            prune(cp);
            if (!nextDirs.has(cp)) safe(() => fs.rmdir!(cp));
          } else if (!nextFiles.has(cp)) {
            safe(() => fs.unlink!(cp));
          }
        }
      });
    prune('/workspace');
  }
  syncedFiles.clear();
  for (const [k, v] of nextFiles.entries()) syncedFiles.set(k, v);
}

function collectPyodideVfsChanges(
  fs: PyodideFsLike,
  syncedFiles: Map<string, SyncedFileSnapshot>,
  execStartMs: number,
  snapBytes: (b: Uint8Array) => SyncedFileSnapshot
): PythonVfsChanges {
  const changes: PythonVfsChanges = { createdDirs: [], modifiedFiles: {}, deletedFiles: [] };
  if (!fs || typeof fs.readdir !== 'function') return changes;
  const enc = new TextEncoder();
  const safe = (fn: () => void): void => {
    try {
      fn();
    } catch (_e) {
      void _e;
    }
  };
  const toBytes = (c: unknown): Uint8Array =>
    c instanceof Uint8Array
      ? c
      : ArrayBuffer.isView(c)
        ? new Uint8Array(c.buffer, c.byteOffset, c.byteLength)
        : enc.encode(typeof c === 'string' ? c : String(c == null ? '' : c));
  const after = new Set<string>();
  const walk = (dirPath: string): void =>
    safe(() => {
      for (const f of fs.readdir!(dirPath)) {
        if (!f || f === '.' || f === '..') continue;
        const p = `${dirPath}/${f}`;
        safe(() => {
          const st = fs.stat ? fs.stat(p) : null;
          if (st && fs.isDir && fs.isDir(st.mode)) {
            changes.createdDirs.push(p);
            walk(p);
            return;
          }
          after.add(p);
          const prev = syncedFiles.get(p);
          if (
            prev &&
            st &&
            typeof st.size === 'number' &&
            st.size === prev.size &&
            st.mtime != null
          ) {
            const mt = st.mtime instanceof Date ? st.mtime.getTime() : Number(st.mtime);
            if (Number.isFinite(mt) && mt < execStartMs) return;
          }
          const bytes = toBytes(fs.readFile(p));
          const next = snapBytes(bytes);
          if (
            prev &&
            prev.size === next.size &&
            prev.hash1 === next.hash1 &&
            prev.hash2 === next.hash2
          )
            return;
          syncedFiles.set(p, next);
          changes.modifiedFiles[p] = bytes;
        });
      }
    });
  walk('/workspace');
  for (const oldPath of Array.from(syncedFiles.keys())) {
    if (!after.has(oldPath)) {
      changes.deletedFiles.push(oldPath);
      syncedFiles.delete(oldPath);
    }
  }
  return changes;
}

const STDIN_SAB_BYTES = 65536;
const STDIN_STATUS_WAIT = 0;
const STDIN_STATUS_OK = 1;
const STDIN_STATUS_EOF = 2;
const STDIN_STATUS_INTERRUPT = 3;
const STDIN_STATUS_ERROR = 4;
const SOFT_INTERRUPT_GRACE_MS = 500;

interface WorkerRpcPending {
  resolve: (val: unknown) => void;
  reject: (err: Error) => void;
}

interface WorkerActiveExec {
  execId: number;
  onStdout: (text: string) => void;
  onStderr: (text: string) => void;
  onFigure?: (b64: unknown, width?: unknown, height?: unknown, title?: unknown) => void;
  onVariables?: (rawVars: unknown) => void;
  onRequestStdin?: PythonExecuteRequest['onRequestStdin'];
  signal?: AbortSignal;
  lastStdoutSeq: number;
  stdoutWaiters: Array<{ seq: number; resolve: () => void }>;
  cancelStdinWait: (() => void) | null;
  graceTimer: ReturnType<typeof setTimeout> | null;
  interrupted: boolean;
  settleHardInterrupt: () => void;
}

interface WorkerVfsSyncPayload {
  mode: 'delta' | 'full';
  deletedFiles?: string[];
  deletedDirs?: string[];
  createdDirs?: string[];
  modifiedFiles?: Record<string, Uint8Array>;
  dirs?: string[];
  files?: Record<string, Uint8Array>;
}

interface WorkerExecResultPayload {
  exitCode: number;
  peakMemoryBytes: number;
  vfsChanges: PythonVfsChanges;
  variables?: unknown;
  replIncomplete?: boolean;
}

function __pythonWorkerMain(
  scope: Record<string, unknown>,
  ST_WAIT: number,
  ST_OK: number,
  ST_EOF: number,
  ST_INT: number,
  snapBytes: (b: Uint8Array) => SyncedFileSnapshot,
  applyVfsSync: typeof applyPyodideVfsSync,
  collectVfsChanges: typeof collectPyodideVfsChanges
): void {
  const selfObj = scope as {
    postMessage: (m: unknown) => void;
    importScripts?: (...urls: string[]) => void;
    loadPyodide?: (opts: { indexURL: string }) => Promise<PyodideInstanceLike>;
    onmessage?: (ev: MessageEvent) => void;
    __codelabReadStdin?: (prompt: unknown) => Record<string, unknown>;
  };
  let pyodide: PyodideInstanceLike | null = null;
  let builtinsSeeded = false;
  let interruptBuf: Uint8Array | null = null;
  let stdinCtrl: Int32Array | null = null;
  let stdinData: Uint8Array | null = null;
  let swStdinUrl = '';
  let swStdinToken = '';
  const syncedFiles = new Map<string, SyncedFileSnapshot>();
  let stdoutSeq = 0;
  let stdinReqSeq = 0;
  let activeExecId = 0;
  const enc = new TextEncoder();
  const dec = new TextDecoder('utf-8', { fatal: false });
  const safe = (fn: () => void): void => {
    try {
      fn();
    } catch (_e) {
      void _e;
    }
  };
  const errMsg = (e: unknown): string =>
    e &&
    typeof e === 'object' &&
    'message' in e &&
    typeof (e as { message?: unknown }).message === 'string'
      ? (e as { message: string }).message
      : String(e);
  selfObj.__codelabReadStdin = (prompt: unknown): Record<string, unknown> => {
    const p = prompt == null ? '' : String(prompt);
    if (stdinCtrl && stdinData && typeof Atomics === 'object') {
      Atomics.store(stdinCtrl, 0, ST_WAIT);
      selfObj.postMessage({ type: 'stdin-request', execId: activeExecId, prompt: p, stdoutSeq });
      while (Atomics.load(stdinCtrl, 0) === ST_WAIT) {
        if (interruptBuf && interruptBuf[0] === 2) return { status: 'interrupt' };
        Atomics.wait(stdinCtrl, 0, ST_WAIT, 50);
      }
      const st = Atomics.load(stdinCtrl, 0);
      const len = Atomics.load(stdinCtrl, 1);
      if (st === ST_OK) return { status: 'ok', value: dec.decode(stdinData.slice(0, len)) };
      if (st === ST_EOF) return { status: 'eof' };
      if (st === ST_INT) return { status: 'interrupt' };
      return {
        status: 'error',
        error: len > 0 ? dec.decode(stdinData.slice(0, len)) : 'Interactive stdin failed'
      };
    }
    if (swStdinUrl && swStdinToken && typeof XMLHttpRequest === 'function') {
      try {
        const xhr = new XMLHttpRequest();
        xhr.open('POST', swStdinUrl, false);
        xhr.setRequestHeader('Content-Type', 'application/json');
        xhr.setRequestHeader('X-CodeLab-Stdin-Token', swStdinToken);
        xhr.send(JSON.stringify({ reqId: String(++stdinReqSeq), prompt: p, stdoutSeq }));
        let parsed: Record<string, unknown> = {};
        safe(() => {
          parsed = JSON.parse(xhr.responseText || '{}') as Record<string, unknown>;
        });
        if (xhr.status === 200 && typeof parsed.status === 'string') return parsed;
        return {
          status: 'error',
          error:
            (typeof parsed.error === 'string' && parsed.error) ||
            `Service Worker stdin failed (HTTP ${xhr.status})`
        };
      } catch (e) {
        return { status: 'error', error: `Service Worker stdin failed: ${errMsg(e)}` };
      }
    }
    return {
      status: 'error',
      error:
        'Interactive input() requires Cross-Origin Isolation (SharedArrayBuffer) or the CodeLab Service Worker (/preview-sw.js), both of which are currently disabled. Enable COOP/COEP headers, enable previewSw, or pass input via stdin.'
    };
  };

  selfObj.onmessage = async (ev: MessageEvent) => {
    const msg = ev && (ev.data as Record<string, unknown>);
    if (!msg || typeof msg.type !== 'string') return;
    const id = msg.id;
    try {
      if (msg.type === 'init') {
        const isBuf = (v: unknown): v is ArrayBufferLike =>
          v instanceof ArrayBuffer ||
          (typeof SharedArrayBuffer === 'function' && v instanceof SharedArrayBuffer);
        if (isBuf(msg.interruptBuffer)) {
          interruptBuf = new Uint8Array(msg.interruptBuffer);
        }
        if (isBuf(msg.stdinSab)) {
          stdinCtrl = new Int32Array(msg.stdinSab, 0, 4);
          stdinData = new Uint8Array(msg.stdinSab, 16);
        }
        swStdinUrl = typeof msg.swStdinUrl === 'string' ? msg.swStdinUrl : '';
        swStdinToken = typeof msg.swStdinToken === 'string' ? msg.swStdinToken : '';
        selfObj.postMessage({
          type: 'progress',
          stage: 'downloading',
          percent: 10,
          message: 'Initializing CPython 3.12 WebAssembly (Pyodide)...'
        });
        const indexUrl = String(msg.indexUrl || '');
        const cdn = indexUrl.replace(/\/+$/, '');
        if (
          typeof selfObj.loadPyodide !== 'function' &&
          typeof selfObj.importScripts === 'function'
        ) {
          selfObj.importScripts(`${cdn}/pyodide.js`);
        }
        selfObj.postMessage({
          type: 'progress',
          stage: 'extracting',
          percent: 50,
          message: 'Bootstrapping Python runtime environment...'
        });
        if (typeof selfObj.loadPyodide !== 'function')
          throw new Error(`loadPyodide is unavailable after loading ${cdn}/pyodide.js`);
        pyodide = await selfObj.loadPyodide({ indexURL: indexUrl });
        if (interruptBuf && typeof pyodide.setInterruptBuffer === 'function')
          pyodide.setInterruptBuffer(interruptBuf);
        const builtins = msg.builtinModules as Record<string, string> | undefined;
        if (pyodide.FS && !builtinsSeeded && builtins) {
          safe(() => {
            pyodide!.FS.mkdirTree('/usr/lib/python');
            for (const bp of Object.keys(builtins)) pyodide!.FS.writeFile(bp, builtins[bp]);
            builtinsSeeded = true;
          });
        }
        for (const pkg of Array.isArray(msg.preloadPackages)
          ? (msg.preloadPackages as string[])
          : []) {
          try {
            if (pyodide.loadPackage) await pyodide.loadPackage(pkg);
          } catch (_e) {
            void _e;
          }
        }
        selfObj.postMessage({
          type: 'progress',
          stage: 'ready',
          percent: 100,
          message: 'Python 3.12 WebAssembly Toolchain Ready'
        });
        selfObj.postMessage({ id, ok: true });
        return;
      }
      if (!pyodide) throw new Error('Pyodide worker is not initialized');
      if (msg.type === 'loadPackage') {
        if (typeof pyodide.loadPackage !== 'function')
          throw new Error('pyodide.loadPackage is unavailable');
        const pkgArg = Array.isArray(msg.pkg)
          ? (msg.pkg as unknown[]).map((p) => String(p || '')).filter(Boolean)
          : String(msg.pkg || '');
        await pyodide.loadPackage(pkgArg);
        selfObj.postMessage({ id, ok: true, result: null });
        return;
      }
      if (msg.type === 'runPython') {
        const val = await pyodide.runPythonAsync(String(msg.code || ''));
        selfObj.postMessage({ id, ok: true, result: val === undefined ? null : String(val) });
        return;
      }
      if (msg.type === 'execute') {
        activeExecId = typeof msg.execId === 'number' ? msg.execId : 0;
        if (interruptBuf) interruptBuf[0] = 0;
        if (typeof msg.swStdinUrl === 'string') swStdinUrl = msg.swStdinUrl;
        if (typeof msg.swStdinToken === 'string') swStdinToken = msg.swStdinToken;
        if (msg.vfsSync)
          applyVfsSync(pyodide.FS, msg.vfsSync as WorkerVfsSyncPayload, syncedFiles, snapBytes);
        safe(() =>
          pyodide!.FS.mkdirTree(typeof msg.targetCwd === 'string' ? msg.targetCwd : '/workspace')
        );
        const outDec = new TextDecoder('utf-8', { fatal: false });
        const errDec = new TextDecoder('utf-8', { fatal: false });
        const emitOut = (t: string): void => {
          if (t)
            selfObj.postMessage({
              type: 'stdout',
              execId: activeExecId,
              seq: ++stdoutSeq,
              text: t
            });
        };
        const emitErr = (t: string): void => {
          if (t) selfObj.postMessage({ type: 'stderr', execId: activeExecId, text: t });
        };
        const bindStream = (
          setter: PyodideInstanceLike['setStdout'],
          streamDec: TextDecoder,
          emit: (t: string) => void
        ): void => {
          if (typeof setter !== 'function') return;
          try {
            setter({
              write: (buf: Uint8Array) => {
                emit(streamDec.decode(buf, { stream: true }));
                return buf.length;
              }
            });
          } catch (_e) {
            void _e;
            setter({ batched: (m: string) => emit(`${m}\n`) });
          }
        };
        bindStream(pyodide.setStdout, outDec, emitOut);
        bindStream(pyodide.setStderr, errDec, emitErr);
        if (typeof pyodide.setStdin === 'function') {
          const stdinText = typeof msg.stdin === 'string' ? msg.stdin : '';
          const sBytes = stdinText ? enc.encode(stdinText) : null;
          let pos = 0;
          pyodide.setStdin({ stdin: () => (sBytes && pos < sBytes.length ? sBytes[pos++] : null) });
        }
        let exitCode = 0;
        let peakMemoryBytes = 1024 * 1024;
        const execStartMs = Date.now();
        const hasGlobalsSet = Boolean(pyodide.globals && typeof pyodide.globals.set === 'function');
        let emittedLiveFigures = false;
        let emittedLiveVariables = false;
        let replIncomplete = false;
        let capturedVariablesJson: unknown = undefined;
        if (hasGlobalsSet && pyodide.globals && typeof pyodide.globals.set === 'function') {
          pyodide.globals.set(
            '__cl_emit_figure__',
            (_idx: unknown, b64: unknown, w: unknown, h: unknown, title: unknown) => {
              emittedLiveFigures = true;
              selfObj.postMessage({
                type: 'figure',
                execId: activeExecId,
                b64,
                w,
                h,
                title
              });
            }
          );
          pyodide.globals.set('__cl_emit_variables__', (varsJson: unknown) => {
            emittedLiveVariables = true;
            capturedVariablesJson = varsJson;
            selfObj.postMessage({
              type: 'variables',
              execId: activeExecId,
              variables: varsJson
            });
          });
        }
        try {
          await pyodide.runPythonAsync(String(msg.runnerWrapper || ''));
          emitOut(outDec.decode());
          emitErr(errDec.decode());
          safe(() => {
            const rawPeak = pyodide!.globals?.get?.('_peak');
            if (typeof rawPeak === 'number' && rawPeak > 0) peakMemoryBytes = rawPeak;
          });
          safe(() => {
            const rawInc = pyodide!.globals?.get?.('_cl_repl_incomplete');
            replIncomplete = Boolean(rawInc);
          });
          if (!emittedLiveFigures && pyodide.globals && typeof pyodide.globals.get === 'function') {
            safe(() => {
              const rawFigs = pyodide!.globals?.get?.('_cl_captured_figures');
              const figList =
                rawFigs && typeof (rawFigs as { toJs?: () => unknown }).toJs === 'function'
                  ? (rawFigs as { toJs: () => unknown }).toJs()
                  : rawFigs;
              if (Array.isArray(figList)) {
                for (const item of figList) {
                  if (Array.isArray(item) && item.length >= 2) {
                    selfObj.postMessage({
                      type: 'figure',
                      execId: activeExecId,
                      b64: item[1],
                      w: item[2],
                      h: item[3],
                      title: item[4]
                    });
                  } else if (item && typeof item === 'object') {
                    const obj = item as Record<string, unknown>;
                    selfObj.postMessage({
                      type: 'figure',
                      execId: activeExecId,
                      b64: obj.data ?? obj.base64,
                      w: obj.width,
                      h: obj.height,
                      title: obj.title
                    });
                  }
                }
              }
              if (rawFigs && typeof (rawFigs as { destroy?: () => void }).destroy === 'function') {
                (rawFigs as { destroy: () => void }).destroy();
              }
            });
          }
        } catch (e) {
          emitOut(outDec.decode());
          emitErr(errDec.decode());
          const em = errMsg(e);
          if (/SystemExit(?::\s*([0-9]+|None)?)?/.test(em)) {
            const sm = em.match(/SystemExit(?::\s*([0-9]+))?/);
            exitCode = sm && sm[1] !== undefined ? parseInt(sm[1], 10) : 0;
            if (exitCode !== 0) emitErr(`${em}\n`);
          } else {
            exitCode = /KeyboardInterrupt/.test(em) ? 130 : 1;
            emitErr(`${em}\n`);
          }
        } finally {
          const g = pyodide.globals;
          if (!emittedLiveVariables && g?.get) {
            safe(() => {
              const rawVars = g.get!('_cl_repl_variables_json');
              if (typeof rawVars === 'string' && rawVars) {
                capturedVariablesJson = rawVars;
                selfObj.postMessage({
                  type: 'variables',
                  execId: activeExecId,
                  variables: rawVars
                });
              }
            });
          }
          if (hasGlobalsSet && g) {
            safe(() => {
              for (const k of ['__cl_emit_figure__', '__cl_emit_variables__']) {
                if (typeof g.delete === 'function') g.delete(k);
                else if (typeof g.set === 'function') g.set(k, null);
              }
            });
          }
        }
        const vfsChanges = msg.hasVfs
          ? collectVfsChanges(pyodide.FS, syncedFiles, execStartMs, snapBytes)
          : { createdDirs: [], modifiedFiles: {}, deletedFiles: [] };
        selfObj.postMessage({
          id,
          ok: true,
          result: {
            exitCode,
            peakMemoryBytes,
            vfsChanges,
            ...(replIncomplete ? { replIncomplete: true } : {}),
            ...(capturedVariablesJson !== undefined ? { variables: capturedVariablesJson } : {})
          }
        });
        return;
      }
      selfObj.postMessage({ id, ok: false, error: `Unknown Python worker command: ${msg.type}` });
    } catch (err) {
      selfObj.postMessage({ id, ok: false, error: errMsg(err) });
    }
  };
}

function createPythonWorkerSource(): string {
  return `'use strict';(${__pythonWorkerMain.toString()})(self,${STDIN_STATUS_WAIT},${STDIN_STATUS_OK},${STDIN_STATUS_EOF},${STDIN_STATUS_INTERRUPT},${createSyncedFileSnapshot.toString()},${applyPyodideVfsSync.toString()},${collectPyodideVfsChanges.toString()});`;
}

/**
 * Pyodide (CPython 3.12 WebAssembly) Toolchain Manager with Web Worker isolation,
 * SharedArrayBuffer / Service Worker synchronous stdin, and IndexedDB cache.
 */
export class PythonToolchainRuntime {
  private readonly _builtinModules: Record<string, string>;
  public readonly options: ExtendedPythonExtensionOptions;
  public pyodide: PyodideInstanceLike | null = null;
  public _loadingPromise: Promise<PyodideInstanceLike> | null = null;
  private _micropipLoadedFor: PyodideInstanceLike | null = null;
  private _syncStates = new WeakMap<PyodideInstanceLike, PythonPyodideSyncState>();
  private _worker: Worker | null = null;
  private _workerUrl: string | null = null;
  private _workerProxy: PyodideInstanceLike | null = null;
  private _workerReady = false;
  private _workerLoadingPromise: Promise<void> | null = null;
  private _workerRpcId = 0;
  private _workerExecId = 0;
  private _workerPending = new Map<number, WorkerRpcPending>();
  private _interruptBuffer: Uint8Array | null = null;
  private _stdinSab: SharedArrayBuffer | null = null;
  private _stdinCtrl: Int32Array | null = null;
  private _stdinData: Uint8Array | null = null;
  private _activeWorkerExec: WorkerActiveExec | null = null;
  private _workerSyncState: PythonPyodideSyncState = {
    builtinsSeeded: false,
    bootstrapped: false,
    vfsRef: null,
    vfsId: null,
    lastSyncedRevision: null,
    syncedFiles: new Map<string, SyncedFileSnapshot>()
  };
  private _swStdinBridge: PythonSwStdinBridge | null = null;

  public setSwStdinBridge(bridge: PythonSwStdinBridge | null): void {
    this._swStdinBridge = bridge;
  }

  private _canUseBrowserWorker(): boolean {
    if (this.options.headlessMock) return false;
    if (this.pyodide) return false;
    if (typeof window === 'undefined' || typeof document === 'undefined') return false;
    if (typeof (window as unknown as PythonGlobalScope).loadPyodide === 'function') return false;
    return (
      typeof Worker === 'function' &&
      typeof Blob === 'function' &&
      typeof URL !== 'undefined' &&
      typeof URL.createObjectURL === 'function'
    );
  }

  private _canUseSab(): boolean {
    return (
      typeof SharedArrayBuffer === 'function' &&
      typeof Atomics === 'object' &&
      Atomics !== null &&
      typeof globalThis !== 'undefined' &&
      Boolean((globalThis as { crossOriginIsolated?: boolean }).crossOriginIsolated)
    );
  }

  private _resetWorkerSyncState(): void {
    this._workerSyncState = {
      builtinsSeeded: false,
      bootstrapped: false,
      vfsRef: null,
      vfsId: null,
      lastSyncedRevision: null,
      syncedFiles: new Map<string, SyncedFileSnapshot>()
    };
  }

  private _terminateWorker(reason = 'Python worker terminated'): void {
    const active = this._activeWorkerExec;
    if (active) {
      if (active.graceTimer !== null) {
        clearTimeout(active.graceTimer);
        active.graceTimer = null;
      }
      if (active.cancelStdinWait) {
        active.cancelStdinWait();
        active.cancelStdinWait = null;
      }
      for (const w of active.stdoutWaiters.splice(0)) w.resolve();
    }
    if (this._worker) {
      try {
        this._worker.terminate();
      } catch (err) {
        void err;
      }
      this._worker = null;
    }
    this._workerReady = false;
    this._workerProxy = null;
    this._micropipLoadedFor = null;
    this._workerLoadingPromise = null;
    this._loadingPromise = null;
    this._interruptBuffer = null;
    this._stdinSab = null;
    this._stdinCtrl = null;
    this._stdinData = null;
    this._resetWorkerSyncState();
    const err = this._createAbortError(reason);
    for (const [, p] of Array.from(this._workerPending.entries())) {
      p.reject(err);
    }
    this._workerPending.clear();
  }

  public dispose(): void {
    this._terminateWorker('Python toolchain disposed');
    if (this._swStdinBridge) {
      this._swStdinBridge.setHandler(null);
    }
    if (
      this._workerUrl &&
      typeof URL !== 'undefined' &&
      typeof URL.revokeObjectURL === 'function'
    ) {
      try {
        URL.revokeObjectURL(this._workerUrl);
      } catch (err) {
        void err;
      }
    }
    this._workerUrl = null;
  }

  private _writeSabStdinReply(status: number, text = ''): void {
    if (!this._stdinCtrl || !this._stdinData || typeof Atomics !== 'object') return;
    if (text) {
      const encoded = PYTHON_UTF8_ENCODER.encode(text);
      const maxLen = this._stdinData.byteLength;
      const slice = encoded.byteLength > maxLen ? encoded.subarray(0, maxLen) : encoded;
      this._stdinData.set(slice, 0);
      Atomics.store(this._stdinCtrl, 1, slice.byteLength);
    } else {
      Atomics.store(this._stdinCtrl, 1, 0);
    }
    Atomics.store(this._stdinCtrl, 0, status);
    Atomics.notify(this._stdinCtrl, 0, 1);
  }

  public interrupt(reason = 'SIGINT: Interrupted by user (Ctrl+C)'): boolean {
    const active = this._activeWorkerExec;
    if (!active) return false;
    active.interrupted = true;
    if (active.cancelStdinWait) {
      active.cancelStdinWait();
      active.cancelStdinWait = null;
    }
    if (this._interruptBuffer) {
      this._interruptBuffer[0] = 2;
      if (this._stdinCtrl && Atomics.load(this._stdinCtrl, 0) === STDIN_STATUS_WAIT) {
        this._writeSabStdinReply(STDIN_STATUS_INTERRUPT);
      }
      if (active.graceTimer === null) {
        active.graceTimer = setTimeout(() => {
          active.graceTimer = null;
          if (this._activeWorkerExec === active) {
            this._terminateWorker(reason);
            active.settleHardInterrupt();
          }
        }, SOFT_INTERRUPT_GRACE_MS);
      }
      return true;
    }
    this._terminateWorker(reason);
    active.settleHardInterrupt();
    return true;
  }

  private _handleWorkerMessage(ev: MessageEvent): void {
    const msg = ev && (ev.data as Record<string, unknown>);
    if (!msg || typeof msg !== 'object') return;

    if (msg.type === 'progress') {
      this._emitProgress({
        stage: (msg.stage as PythonToolchainProgress['stage']) || 'downloading',
        percent: typeof msg.percent === 'number' ? msg.percent : 0,
        message: typeof msg.message === 'string' ? msg.message : ''
      });
      return;
    }

    if (msg.type === 'stdout') {
      const active = this._activeWorkerExec;
      if (active && msg.execId === active.execId) {
        if (typeof msg.seq === 'number' && msg.seq > active.lastStdoutSeq) {
          active.lastStdoutSeq = msg.seq;
          for (let i = active.stdoutWaiters.length - 1; i >= 0; i--) {
            if (active.lastStdoutSeq >= active.stdoutWaiters[i].seq) {
              const waiter = active.stdoutWaiters.splice(i, 1)[0];
              waiter.resolve();
            }
          }
        }
        if (typeof msg.text === 'string') active.onStdout(msg.text);
      }
      return;
    }

    if (msg.type === 'stderr') {
      const active = this._activeWorkerExec;
      if (active && msg.execId === active.execId && typeof msg.text === 'string') {
        active.onStderr(msg.text);
      }
      return;
    }

    if (msg.type === 'figure') {
      const active = this._activeWorkerExec;
      if (active && msg.execId === active.execId && typeof active.onFigure === 'function') {
        active.onFigure(msg.b64, msg.w, msg.h, msg.title);
      }
      return;
    }

    if (msg.type === 'variables') {
      const active = this._activeWorkerExec;
      if (active && msg.execId === active.execId && typeof active.onVariables === 'function') {
        active.onVariables(msg.variables);
      }
      return;
    }

    if (msg.type === 'stdin-request') {
      const active = this._activeWorkerExec;
      if (!active || msg.execId !== active.execId) {
        this._writeSabStdinReply(STDIN_STATUS_EOF);
        return;
      }
      const prompt = typeof msg.prompt === 'string' ? msg.prompt : '';
      void this._resolveInteractiveStdin(active, prompt).then((reply) => {
        if (reply.status === 'ok') {
          this._writeSabStdinReply(STDIN_STATUS_OK, reply.value || '');
        } else if (reply.status === 'eof') {
          this._writeSabStdinReply(STDIN_STATUS_EOF);
        } else if (reply.status === 'interrupt') {
          this._writeSabStdinReply(STDIN_STATUS_INTERRUPT);
        } else {
          this._writeSabStdinReply(STDIN_STATUS_ERROR, reply.error || 'Interactive stdin failed');
        }
      });
      return;
    }

    if (typeof msg.id === 'number') {
      const pending = this._workerPending.get(msg.id);
      if (pending) {
        this._workerPending.delete(msg.id);
        if (msg.ok) {
          pending.resolve(msg.result);
        } else {
          pending.reject(
            new Error(typeof msg.error === 'string' ? msg.error : 'Python worker error')
          );
        }
      }
    }
  }

  private async _resolveInteractiveStdin(
    active: WorkerActiveExec,
    prompt: string,
    expectedStdoutSeq?: number
  ): Promise<PythonSwStdinReply> {
    if (active.interrupted || (active.signal && active.signal.aborted)) {
      return { status: 'interrupt' };
    }
    if (typeof expectedStdoutSeq === 'number' && active.lastStdoutSeq < expectedStdoutSeq) {
      await new Promise<void>((resolve) => {
        let done = false;
        const finish = () => {
          if (done) return;
          done = true;
          clearTimeout(timer);
          resolve();
        };
        const timer = setTimeout(finish, 50);
        active.stdoutWaiters.push({ seq: expectedStdoutSeq, resolve: finish });
      });
    }
    if (active.interrupted || (active.signal && active.signal.aborted)) {
      return { status: 'interrupt' };
    }
    if (typeof active.onRequestStdin !== 'function') {
      return { status: 'eof' };
    }

    return new Promise<PythonSwStdinReply>((resolve) => {
      let settled = false;
      const finish = (reply: PythonSwStdinReply) => {
        if (settled) return;
        settled = true;
        if (active.cancelStdinWait === onCancel) active.cancelStdinWait = null;
        if (active.signal) active.signal.removeEventListener('abort', onCancel);
        resolve(reply);
      };
      const onCancel = () => finish({ status: 'interrupt' });
      active.cancelStdinWait = onCancel;
      if (active.signal) {
        if (active.signal.aborted) {
          onCancel();
          return;
        }
        active.signal.addEventListener('abort', onCancel, { once: true });
      }
      Promise.resolve(active.onRequestStdin!(prompt))
        .then((answer) => {
          if (active.interrupted || (active.signal && active.signal.aborted)) {
            finish({ status: 'interrupt' });
          } else if (answer === null || answer === undefined) {
            finish({ status: 'eof' });
          } else {
            finish({ status: 'ok', value: String(answer) });
          }
        })
        .catch((err) => {
          if (this._isAbortError(err, active.signal) || active.interrupted) {
            finish({ status: 'interrupt' });
          } else {
            finish({ status: 'error', error: getPythonErrorMessage(err) });
          }
        });
    });
  }

  private _callWorkerRpc<T>(payload: Record<string, unknown>, signal?: AbortSignal): Promise<T> {
    if (!this._worker) {
      return Promise.reject(new Error('Python worker is not running'));
    }
    const id = ++this._workerRpcId;
    return new Promise<T>((resolve, reject) => {
      const cleanup = () => {
        if (signal) signal.removeEventListener('abort', onAbort);
      };
      const onAbort = () => {
        this._workerPending.delete(id);
        cleanup();
        reject(this._createAbortError());
      };
      if (signal) {
        if (signal.aborted) {
          reject(this._createAbortError());
          return;
        }
        signal.addEventListener('abort', onAbort, { once: true });
      }
      this._workerPending.set(id, {
        resolve: (val) => {
          cleanup();
          resolve(val as T);
        },
        reject: (err) => {
          cleanup();
          reject(err);
        }
      });
      this._worker!.postMessage({ ...payload, id });
    });
  }

  private _raceAbort<T>(promise: Promise<T>, signal?: AbortSignal): Promise<T> {
    if (!signal) return promise;
    if (signal.aborted) return Promise.reject(this._createAbortError());
    return new Promise<T>((resolve, reject) => {
      const onAbort = () => {
        promise.catch((e) => {
          void e;
        });
        reject(this._createAbortError());
      };
      signal.addEventListener('abort', onAbort, { once: true });
      promise.then(
        (val) => {
          signal.removeEventListener('abort', onAbort);
          resolve(val);
        },
        (err) => {
          signal.removeEventListener('abort', onAbort);
          reject(err);
        }
      );
    });
  }

  private _resolveCodeToRun(
    req: PythonExecuteRequest,
    targetCwd: string,
    handleErr: (msg: string) => void
  ): string | null {
    if (req.source) return req.source;
    if (req.entry && req.vfs) {
      try {
        return req.vfs.readFileSync(
          req.entry.startsWith('/') ? req.entry : `${targetCwd}/${req.entry}`,
          'utf8'
        );
      } catch (_err: unknown) {
        void _err;
        handleErr(`FileNotFoundError: [Errno 2] No such file or directory: '${req.entry}'\n`);
        return null;
      }
    }
    return '';
  }

  private async _ensureWorkerLoaded(signal?: AbortSignal): Promise<void> {
    if (this._workerReady && this._worker) return;
    if (signal && signal.aborted) throw this._createAbortError();
    if (this._workerLoadingPromise) {
      return this._raceAbort(this._workerLoadingPromise, signal);
    }

    this._workerLoadingPromise = (async () => {
      try {
        if (!this._workerUrl) {
          const blob = new Blob([createPythonWorkerSource()], { type: 'application/javascript' });
          this._workerUrl = URL.createObjectURL(blob);
        }
        const worker = new Worker(this._workerUrl);
        this._worker = worker;
        worker.onmessage = (ev: MessageEvent) => this._handleWorkerMessage(ev);
        worker.onerror = (ev: ErrorEvent) => {
          const err = new Error(
            ev && ev.message ? `Python worker error: ${ev.message}` : 'Python worker crashed'
          );
          for (const [, p] of Array.from(this._workerPending.entries())) p.reject(err);
          this._workerPending.clear();
          this._workerReady = false;
          this._workerLoadingPromise = null;
        };

        let interruptSab: SharedArrayBuffer | null = null;
        let stdinSab: SharedArrayBuffer | null = null;
        if (this._canUseSab()) {
          interruptSab = new SharedArrayBuffer(4);
          this._interruptBuffer = new Uint8Array(interruptSab);
          stdinSab = new SharedArrayBuffer(STDIN_SAB_BYTES);
          this._stdinSab = stdinSab;
          this._stdinCtrl = new Int32Array(stdinSab, 0, 4);
          this._stdinData = new Uint8Array(stdinSab, 16);
        } else {
          this._interruptBuffer = null;
          this._stdinSab = null;
          this._stdinCtrl = null;
          this._stdinData = null;
        }

        const swEndpoint =
          !stdinSab && this._swStdinBridge && this._swStdinBridge.isReady()
            ? this._swStdinBridge.getEndpoint()
            : null;
        const cdn =
          this.options.cdnBaseUrl ||
          this.options.indexUrl ||
          this.options.pyodideIndexUrl ||
          DEFAULT_PYTHON_CDN_BASE_URL;

        await this._callWorkerRpc<void>(
          {
            type: 'init',
            indexUrl: cdn,
            preloadPackages: this.options.preloadPackages || [],
            builtinModules: this._builtinModules,
            interruptBuffer: interruptSab,
            stdinSab,
            swStdinUrl: swEndpoint ? swEndpoint.url : '',
            swStdinToken: swEndpoint ? swEndpoint.token : ''
          },
          signal
        );
        this._workerReady = true;
      } catch (err) {
        this._terminateWorker('Python worker initialization failed');
        if (!this._isAbortError(err, signal)) {
          this._emitProgress({
            stage: 'error',
            percent: 0,
            message: `Python 3.12 WebAssembly toolchain failed to load (${getPythonErrorMessage(err)}). Run again to retry.`
          });
        }
        throw err;
      }
    })();

    return this._workerLoadingPromise;
  }

  private _buildWorkerVfsSync(
    vfs: PythonVfsLike,
    syncState: PythonPyodideSyncState = this._workerSyncState
  ): WorkerVfsSyncPayload {
    const vfsId = typeof vfs._getVfsId === 'function' ? vfs._getVfsId() : null;
    const hasDeltaApi =
      typeof vfs._getRevision === 'function' && typeof vfs._getDeltaSince === 'function';
    const vfsMatches =
      syncState.bootstrapped &&
      (vfsId !== null ? syncState.vfsId === vfsId : syncState.vfsRef === vfs);

    if (vfsMatches && hasDeltaApi && syncState.lastSyncedRevision !== null) {
      const delta = vfs._getDeltaSince!(syncState.lastSyncedRevision);
      if (delta !== null) {
        const deletedFiles = (Array.isArray(delta.deletedFiles) ? delta.deletedFiles : []).filter(
          (p) => isWorkspaceFilePath(p)
        );
        for (const p of deletedFiles) syncState.syncedFiles.delete(p);

        const deletedDirs = (Array.isArray(delta.deletedDirs) ? delta.deletedDirs : [])
          .filter((d) => isWorkspaceFilePath(d))
          .sort((a, b) => b.length - a.length);
        for (const dirPath of deletedDirs) {
          const pref = dirPath.endsWith('/') ? dirPath : `${dirPath}/`;
          for (const existing of Array.from(syncState.syncedFiles.keys())) {
            if (existing.startsWith(pref)) syncState.syncedFiles.delete(existing);
          }
        }

        const createdDirs = (Array.isArray(delta.createdDirs) ? delta.createdDirs : []).filter(
          (d) => isWorkspaceDirPath(d)
        );
        const modifiedFiles: Record<string, Uint8Array> = {};
        if (delta.modifiedFiles && typeof delta.modifiedFiles === 'object') {
          for (const [fp, rawContent] of Object.entries(delta.modifiedFiles)) {
            if (!isWorkspaceFilePath(fp)) continue;
            const bytes = toPythonBytes(rawContent).slice();
            modifiedFiles[fp] = bytes;
            syncState.syncedFiles.set(fp, createSyncedFileSnapshot(bytes));
          }
        }
        syncState.lastSyncedRevision =
          typeof delta.toRevision === 'number' ? delta.toRevision : vfs._getRevision!();
        return { mode: 'delta', deletedFiles, deletedDirs, createdDirs, modifiedFiles };
      }
    }

    const bootstrapRev = typeof vfs._getRevision === 'function' ? vfs._getRevision() : null;
    const nextSyncedFiles = new Map<string, SyncedFileSnapshot>();
    const dirs: string[] = ['/workspace'];
    const files: Record<string, Uint8Array> = {};

    const walkVfs = (dirPath: string) => {
      try {
        const entries = vfs.readdirSync(dirPath);
        for (const entry of entries) {
          if (!entry || entry === '.' || entry === '..') continue;
          const fullPath = `${dirPath === '/' ? '' : dirPath}/${entry}`;
          try {
            const st = vfs.statSync(fullPath);
            if (st && typeof st.isDirectory === 'function' && st.isDirectory()) {
              dirs.push(fullPath);
              walkVfs(fullPath);
            } else {
              const bytes = toPythonBytes(vfs.readFileSync(fullPath)).slice();
              files[fullPath] = bytes;
              nextSyncedFiles.set(fullPath, createSyncedFileSnapshot(bytes));
            }
          } catch (err) {
            void err;
          }
        }
      } catch (err) {
        void err;
      }
    };
    walkVfs('/workspace');

    syncState.bootstrapped = true;
    syncState.vfsRef = vfs;
    syncState.vfsId = vfsId;
    syncState.lastSyncedRevision = bootstrapRev;
    syncState.syncedFiles = nextSyncedFiles;
    return { mode: 'full', dirs, files };
  }

  private _applyWorkerVfsChanges(
    vfs: PythonVfsLike,
    rawChanges: PythonVfsChanges,
    syncState: PythonPyodideSyncState = this._workerSyncState
  ): PythonVfsChanges {
    const applied: PythonVfsChanges = {
      createdDirs: [],
      modifiedFiles: Object.create(null) as Record<string, Uint8Array>,
      deletedFiles: []
    };
    if (!rawChanges || typeof rawChanges !== 'object') {
      return applied;
    }
    const rawCreatedDirs = Array.isArray(rawChanges.createdDirs) ? rawChanges.createdDirs : [];
    for (const rawDirPath of rawCreatedDirs) {
      const dirPath = normalizeWorkspacePath(rawDirPath);
      if (!dirPath) continue;
      const existed = typeof vfs.existsSync === 'function' ? vfs.existsSync(dirPath) : false;
      if (!existed) {
        applied.createdDirs.push(dirPath);
        if (typeof vfs.mkdirSync === 'function') {
          try {
            vfs.mkdirSync(dirPath, { recursive: true });
          } catch (err) {
            void err;
          }
        }
      }
    }
    const rawModifiedFiles =
      rawChanges.modifiedFiles && typeof rawChanges.modifiedFiles === 'object'
        ? rawChanges.modifiedFiles
        : null;
    if (rawModifiedFiles) {
      for (const [rawFilePath, rawBytes] of Object.entries(rawModifiedFiles)) {
        const filePath = normalizeWorkspacePath(rawFilePath);
        if (!filePath) continue;
        const bytes = toPythonBytes(rawBytes);
        const parentDir = filePath.slice(0, filePath.lastIndexOf('/')) || '/workspace';
        if (typeof vfs.mkdirSync === 'function' && !vfs.existsSync(parentDir)) {
          try {
            vfs.mkdirSync(parentDir, { recursive: true });
          } catch (err) {
            void err;
          }
        }
        try {
          vfs.writeFileSync(filePath, bytes);
          syncState.syncedFiles.set(filePath, createSyncedFileSnapshot(bytes));
          applied.modifiedFiles[filePath] = bytes;
        } catch (err) {
          void err;
        }
      }
    }
    const rawDeletedFiles = Array.isArray(rawChanges.deletedFiles) ? rawChanges.deletedFiles : [];
    for (const rawDelPath of rawDeletedFiles) {
      const delPath = normalizeWorkspacePath(rawDelPath);
      if (!delPath) continue;
      if (typeof vfs.unlinkSync === 'function') {
        try {
          vfs.unlinkSync(delPath);
          applied.deletedFiles.push(delPath);
        } catch (err) {
          void err;
        }
      }
      syncState.syncedFiles.delete(delPath);
    }
    if (typeof vfs._getRevision === 'function') {
      syncState.lastSyncedRevision = vfs._getRevision();
    }
    return applied;
  }

  private _buildRunnerWrapper(
    codeToRun: string,
    fileLabel: string,
    targetCwd: string,
    normalizedFilters: string[],
    repl: boolean,
    interactiveInputMode: 'worker-bridge' | 'none',
    resetRepl = false
  ): string {
    const L = JSON.stringify(fileLabel);
    const C = JSON.stringify(codeToRun);
    const W = JSON.stringify(targetCwd);
    const F = JSON.stringify(normalizedFilters.length > 0 ? normalizedFilters : null);
    const evict = repl
      ? ''
      : `\nfor _cl_mod_name, _cl_mod in list(sys.modules.items()):\n if _cl_mod is None: continue\n _f = getattr(_cl_mod, '__file__', None)\n _w = isinstance(_f, str) and (os.path.normpath(_f) == '/workspace' or os.path.normpath(_f).startswith('/workspace/'))\n if not _w:\n  try:\n   for _p in (getattr(_cl_mod, '__path__', None) or ()):\n    if isinstance(_p, str) and (os.path.normpath(_p) == '/workspace' or os.path.normpath(_p).startswith('/workspace/')): _w = True; break\n  except Exception: pass\n if _w: sys.modules.pop(_cl_mod_name, None)\nimportlib.invalidate_caches()\n`;
    const hook =
      interactiveInputMode === 'worker-bridge'
        ? `\nimport js as _j\ndef _in(_p=''):\n sys.stdout.flush();sys.stderr.flush()\n _r=_j.__codelabReadStdin('' if _p is None else str(_p))\n _s=getattr(_r,'status','error')\n if _s=='ok':return str(getattr(_r,'value',''))\n if _s=='eof':raise EOFError('EOF when reading a line')\n if _s=='interrupt':raise KeyboardInterrupt()\n raise RuntimeError(str(getattr(_r,'error','Interactive stdin unavailable')))\nbuiltins.input=_in\n`
        : '';
    const mplCapture = `
os.environ['MPLBACKEND'] = 'Agg'
_cl_captured_figures = []
_cl_figure_cap_warned = False
_CL_MAX_FIGURES = ${PYTHON_MAX_FIGURES_PER_RUN}
_CL_MAX_FIGURE_BYTES = ${PYTHON_MAX_FIGURE_BYTES}

def _cl_capture_pyplot_show(*args, **kwargs):
    global _cl_figure_cap_warned
    _plt = sys.modules.get('matplotlib.pyplot')
    if _plt is None:
        return
    try:
        _fignums = list(_plt.get_fignums())
    except Exception:
        return
    import io, base64, struct
    for _num in _fignums:
        _fig = _plt.figure(_num)
        try:
            if len(_cl_captured_figures) >= _CL_MAX_FIGURES:
                if not _cl_figure_cap_warned:
                    sys.stderr.write(f"Warning: Plot capture limit ({_CL_MAX_FIGURES} figures per run) reached; skipping additional figures.\\n")
                    _cl_figure_cap_warned = True
                continue
            _buf = io.BytesIO()
            try:
                _fig.savefig(_buf, format='png', dpi=getattr(_fig, 'dpi', 100), bbox_inches='tight')
            except Exception:
                _buf = io.BytesIO()
                _fig.savefig(_buf, format='png')
            _raw = _buf.getvalue()
            if len(_raw) > _CL_MAX_FIGURE_BYTES:
                _max_mb = _CL_MAX_FIGURE_BYTES // (1024 * 1024)
                sys.stderr.write(f"Warning: Figure {len(_cl_captured_figures) + 1} exceeded maximum size limit ({_max_mb} MB) and was skipped.\\n")
                continue
            _w = None
            _h = None
            if len(_raw) >= 24 and _raw[:8] == b'\\x89PNG\\r\\n\\x1a\\n':
                _w, _h = struct.unpack('>II', _raw[16:24])
            _title = ''
            try:
                _st = getattr(_fig, '_suptitle', None)
                if _st is not None and hasattr(_st, 'get_text'):
                    _title = str(_st.get_text() or '').strip()
                if not _title and hasattr(_fig, 'axes') and _fig.axes:
                    _ax0 = _fig.axes[0]
                    if hasattr(_ax0, 'get_title'):
                        _title = str(_ax0.get_title() or '').strip()
            except Exception:
                _title = ''
            _b64 = base64.b64encode(_raw).decode('ascii')
            _idx = len(_cl_captured_figures)
            _cl_captured_figures.append((_idx, _b64, _w, _h, _title))
            _emit_cb = globals().get('__cl_emit_figure__')
            if callable(_emit_cb):
                try:
                    _emit_cb(_idx, _b64, _w, _h, _title)
                except Exception:
                    pass
        finally:
            try:
                _plt.close(_fig)
            except Exception:
                pass

def _cl_patch_pyplot(_plt_mod):
    if _plt_mod is None:
        return
    if not hasattr(_plt_mod, '_cl_orig_show'):
        try:
            _plt_mod._cl_orig_show = getattr(_plt_mod, 'show', None)
        except Exception:
            pass
    try:
        _plt_mod.show = _cl_capture_pyplot_show
    except Exception:
        pass

if 'matplotlib.pyplot' in sys.modules:
    _cl_patch_pyplot(sys.modules['matplotlib.pyplot'])
if not any(getattr(_h, '_cl_mpl_hook', False) for _h in sys.meta_path):
    import importlib.util as _cl_importlib_util
    class _CodelabMatplotlibHook:
        _cl_mpl_hook = True
        def __init__(self):
            self._in_find = False
        def find_spec(self, fullname, path=None, target=None):
            if fullname != 'matplotlib.pyplot' or self._in_find:
                return None
            self._in_find = True
            try:
                spec = _cl_importlib_util.find_spec(fullname)
            finally:
                self._in_find = False
            if spec is None or spec.loader is None:
                return None
            orig_loader = spec.loader
            if getattr(orig_loader, '_cl_mpl_wrapped', False):
                return spec
            class _LoaderWrapper:
                _cl_mpl_wrapped = True
                def __getattr__(self, name):
                    return getattr(orig_loader, name)
                def create_module(self, s):
                    return orig_loader.create_module(s) if hasattr(orig_loader, 'create_module') else None
                def exec_module(self, module):
                    orig_loader.exec_module(module)
                    _cl_patch_pyplot(module)
            spec.loader = _LoaderWrapper()
            return spec
    sys.meta_path.insert(0, _CodelabMatplotlibHook())
`;
    const rst = resetRepl ? 'True' : 'False';
    const execBlock = repl
      ? `import code as _cd,types as _ty,json as _js\n_cl_repl_incomplete=False;_cl_repl_variables_json=''\nif ${rst} or not isinstance(globals().get('_cl_repl_ns'),dict):globals()['_cl_repl_ns']={'__name__':'__main__','__doc__':None,'__builtins__':__builtins__}\n_cl_repl_ns=globals()['_cl_repl_ns'];_cl_src=${C}\ntracemalloc.start()\ntry:\n if _cl_src.strip():\n  try:_co=_cd.compile_command(_cl_src,${L},'single')\n  except SyntaxError as _se:\n   if 'multiple statements' in str(_se) and '\\n' in _cl_src:_co=compile(_cl_src,${L},'exec')\n   else:raise\n  if _co is None:_cl_repl_incomplete=True\n  else:exec(_co,_cl_repl_ns)\nfinally:\n if not _cl_repl_incomplete and (_cl_src.strip() or ${rst}):\n  try:\n   _o=[]\n   for _k in sorted(_cl_repl_ns):\n    if not isinstance(_k,str) or (_k[:2]=='__'==_k[-2:]) or _k[:4]=='_cl_':continue\n    _v=_cl_repl_ns[_k]\n    if isinstance(_v,_ty.ModuleType):continue\n    _s=None\n    if not isinstance(_v,type):\n     try:\n      _q=getattr(_v,'shape',None)\n      if _q is not None and not callable(_q):_s=str(_q)[:60]\n     except Exception:_s='<unprintable>'\n     if _s is None and hasattr(_v,'__len__'):\n      try:_s=str(len(_v))\n      except Exception:_s='<unprintable>'\n    try:_r=repr(_v)\n    except Exception:_r='<unprintable>'\n    if len(_r)>${PYTHON_MAX_VARIABLE_REPR_LENGTH}:_r=_r[:${PYTHON_MAX_VARIABLE_REPR_LENGTH - 3}]+'...'\n    _e={'name':_k,'type':type(_v).__name__,'value':_r}\n    if _s is not None:_e['shape']=_s\n    _o.append(_e)\n    if len(_o)>=${PYTHON_MAX_VARIABLES_SNAPSHOT}:break\n   _cl_repl_variables_json=_js.dumps(_o)\n   _cb=globals().get('__cl_emit_variables__')\n   if callable(_cb):_cb(_cl_repl_variables_json)\n  except Exception:pass\n builtins.input=_oi;_,_peak=tracemalloc.get_traced_memory();tracemalloc.stop()\n`
      : `_cl_repl_incomplete=False;_cl_repl_variables_json=''\n_ns={'__name__':'__main__','__file__':${L},'__builtins__':__builtins__}\ntracemalloc.start()\ntry:\n exec(compile(${C},${L},'exec'),_ns)\nfinally:\n builtins.input=_oi;_,_peak=tracemalloc.get_traced_memory();tracemalloc.stop()\n`;
    return `import os,sys,builtins,importlib,tracemalloc\n_cl_target_cwd = ${W}\ntry:\n os.makedirs(_cl_target_cwd,exist_ok=True);os.chdir(_cl_target_cwd)\nexcept Exception:\n os.makedirs('/workspace',exist_ok=True);os.chdir('/workspace')\nfor _d in('/usr/lib/python','/workspace',_cl_target_cwd):\n if _d not in sys.path:sys.path.insert(0,_d)${evict}${mplCapture}\ntry:\n import codelab_test as _t\n if hasattr(_t,'_reset_codelab_test'):_t._reset_codelab_test()\n if hasattr(_t,'_set_test_filter'):_t._set_test_filter(${F})\nexcept Exception:pass\n_oi=builtins.input${hook}\n${execBlock}`;
  }

  private _getSyncState(pyodide: PyodideInstanceLike): PythonPyodideSyncState {
    let state = this._syncStates.get(pyodide);
    if (!state) {
      state = {
        builtinsSeeded: false,
        bootstrapped: false,
        vfsRef: null,
        vfsId: null,
        lastSyncedRevision: null,
        syncedFiles: new Map<string, SyncedFileSnapshot>()
      };
      this._syncStates.set(pyodide, state);
    }
    return state;
  }

  constructor(
    options: ExtendedPythonExtensionOptions = {},
    builtinModules: Record<string, string> = {}
  ) {
    this.options = options;
    this._builtinModules = builtinModules;
  }

  public isLoaded(): boolean {
    return this.pyodide !== null || this._workerReady;
  }

  public async preload(signal?: AbortSignal): Promise<PyodideInstanceLike> {
    if (this._canUseBrowserWorker()) {
      await this._ensureWorkerLoaded(signal);
      return this._createWorkerProxyInstance();
    }
    return this.ensureLoaded(signal);
  }

  private _createWorkerProxyInstance(): PyodideInstanceLike {
    if (!this._workerProxy) {
      this._workerProxy = {
        FS: {
          mkdirTree() {},
          writeFile() {},
          readFile() {
            return '';
          }
        },
        runPythonAsync: async (code: string) =>
          this._callWorkerRpc<unknown>({ type: 'runPython', code }),
        loadPackage: async (pkg: string | string[]) =>
          this._callWorkerRpc<unknown>({ type: 'loadPackage', pkg })
      };
    }
    return this._workerProxy;
  }

  private _emitProgress(evt: PythonToolchainProgress) {
    if (typeof this.options.onProgress === 'function') {
      try {
        this.options.onProgress(evt);
      } catch (err) {
        if (typeof console !== 'undefined' && console.warn) {
          console.warn('[Python progress callback warning]:', err);
        }
      }
    }
  }

  private _createAbortError(message = 'Python toolchain download cancelled'): Error {
    const err = new Error(message);
    err.name = 'AbortError';
    return err;
  }

  private _isAbortError(err: unknown, signal?: AbortSignal): boolean {
    if (signal && signal.aborted) return true;
    return Boolean(
      err &&
      typeof err === 'object' &&
      (('name' in err && (err as { name?: unknown }).name === 'AbortError') ||
        ('code' in err && (err as { code?: unknown }).code === 'ABORT_ERR'))
    );
  }

  public async ensureLoaded(signal?: AbortSignal): Promise<PyodideInstanceLike> {
    if (this.pyodide) return this.pyodide;
    if (this._canUseBrowserWorker()) {
      await this._ensureWorkerLoaded(signal);
      return this._createWorkerProxyInstance();
    }
    if (signal && signal.aborted) {
      throw this._createAbortError();
    }
    if (this._loadingPromise) {
      return this._raceAbort(this._loadingPromise, signal);
    }

    this._loadingPromise = (async (): Promise<PyodideInstanceLike> => {
      try {
        this._emitProgress({
          stage: 'downloading',
          percent: 10,
          message: 'Initializing CPython 3.12 WebAssembly (Pyodide)...'
        });

        // Fallback when Worker is unavailable (e.g. Node/Bun test harness mocking window.loadPyodide)
        if (
          typeof window !== 'undefined' &&
          typeof document !== 'undefined' &&
          !this.options.headlessMock
        ) {
          const win = window as unknown as PythonGlobalScope;
          const cdn =
            this.options.cdnBaseUrl ||
            this.options.indexUrl ||
            this.options.pyodideIndexUrl ||
            DEFAULT_PYTHON_CDN_BASE_URL;
          this._emitProgress({
            stage: 'extracting',
            percent: 50,
            message: 'Bootstrapping Python runtime environment...'
          });
          if (!win.loadPyodide) {
            throw new Error(`Web Worker and loadPyodide are unavailable for ${cdn}`);
          }
          const loadedPyodide = await this._raceAbort(
            Promise.resolve(win.loadPyodide({ indexURL: cdn })),
            signal
          );
          if (signal && signal.aborted) throw this._createAbortError();
          this.pyodide = loadedPyodide;
        } else {
          // Node / Bun headless mock toolchain for hermetic offline test runs (binary-safe)
          const dirs = new Set<string>(['/', '/workspace', '/usr', '/usr/lib', '/usr/lib/python']);
          const files = new Map<string, Uint8Array>();
          const encoder = new TextEncoder();
          const decoder = new TextDecoder('utf-8', { fatal: false });
          const ensureDirs = (p: string) => {
            const parts = p.split('/').filter(Boolean);
            let cur = '';
            for (const seg of parts) {
              cur += '/' + seg;
              dirs.add(cur);
            }
          };

          const normalizePkgName = (raw: string): string =>
            raw
              .trim()
              .toLowerCase()
              .replace(/[-_.]+/g, '-');

          const parseRequirementSpec = (spec: string): { name: string; version?: string } => {
            const cleaned = spec.trim().split(';')[0].trim();
            const match =
              /^([A-Za-z0-9_.-]+)(?:\[[^\]]*\])?(?:\s*(==|>=|<=|~=|!=|>|<)\s*([^\s,;]+))?/.exec(
                cleaned
              );
            if (!match) {
              return { name: cleaned };
            }
            const name = match[1];
            const version = match[3] ? match[3].trim() : undefined;
            return { name, version };
          };

          const prebuiltPackages: Record<string, { version: string; summary: string }> = {
            micropip: { version: '0.6.0', summary: 'Package installer for Pyodide' },
            numpy: {
              version: '1.26.4',
              summary: 'Fundamental package for array computing in Python'
            },
            scipy: {
              version: '1.12.0',
              summary: 'Fundamental algorithms for scientific computing in Python'
            },
            pandas: {
              version: '2.2.0',
              summary: 'Powerful data structures for data analysis, time series, and statistics'
            },
            matplotlib: { version: '3.8.3', summary: 'Python plotting package' },
            pytest: { version: '8.3.4', summary: 'pytest: simple powerful testing with Python' },
            sympy: { version: '1.12', summary: 'Computer algebra system (CAS) in Python' },
            pillow: { version: '10.2.0', summary: 'Python Imaging Library (Fork)' },
            'scikit-learn': {
              version: '1.4.1',
              summary: 'A set of python modules for machine learning and data mining'
            },
            pyyaml: { version: '6.0.1', summary: 'YAML parser and emitter for Python' },
            packaging: { version: '24.0', summary: 'Core utilities for Python packages' }
          };

          const nativeOnlyPackages = new Set<string>([
            'psycopg2',
            'psycopg2-binary',
            'uvloop',
            'grpcio',
            'cx-oracle',
            'pywin32'
          ]);

          const installedRegistry = new Map<string, PythonPackageInfo>();

          const registerMockPackage = (info: PythonPackageInfo) => {
            installedRegistry.set(normalizePkgName(info.name), info);
          };

          const mockMicropip: PyodideMicropipMockLike = {
            async install(specs: string[], _opts?: PythonInstallPackagesOptions) {
              for (const spec of specs) {
                const { name, version } = parseRequirementSpec(spec);
                const norm = normalizePkgName(name);
                if (!norm) continue;
                if (nativeOnlyPackages.has(norm) || norm.startsWith('native-only-')) {
                  throw new Error(
                    `ValueError: Can't find a pure Python 3 wheel for '${name}'. See: https://pyodide.org/en/stable/usage/faq.html#why-can-t-micropip-find-a-pure-python-wheel-for-a-package`
                  );
                }
                const prebuilt = prebuiltPackages[norm];
                registerMockPackage({
                  name,
                  version: version || (prebuilt ? prebuilt.version : '1.0.0'),
                  source: prebuilt ? 'pyodide' : 'pypi',
                  summary: prebuilt ? prebuilt.summary : `${name} package installed via micropip`,
                  homePage: `https://pypi.org/project/${norm}/`,
                  author: 'PyPI',
                  license: 'MIT',
                  location: '/lib/python3.12/site-packages',
                  requires: []
                });
              }
            },
            list(): PythonPackageInfo[] {
              return Array.from(installedRegistry.values()).sort((a, b) =>
                a.name.toLowerCase().localeCompare(b.name.toLowerCase())
              );
            },
            freeze(): string {
              const packages: Record<string, { name: string; version: string }> = {};
              for (const pkg of mockMicropip.list()) {
                packages[normalizePkgName(pkg.name)] = {
                  name: pkg.name,
                  version: pkg.version
                };
              }
              return JSON.stringify({ info: { arch: 'wasm32', platform: 'emscripten' }, packages });
            },
            show(name: string): PythonPackageInfo | null {
              return installedRegistry.get(normalizePkgName(name)) || null;
            },
            async uninstall(packages: string[]): Promise<string[]> {
              const removed: string[] = [];
              for (const pkg of packages) {
                const norm = normalizePkgName(pkg);
                const existing = installedRegistry.get(norm);
                if (!existing) {
                  throw new Error(`ValueError: Package '${pkg}' is not installed`);
                }
                installedRegistry.delete(norm);
                removed.push(existing.name);
              }
              return removed;
            }
          };

          this.pyodide = {
            FS: {
              files,
              dirs,
              mkdirTree(p: string) {
                ensureDirs(p);
              },
              writeFile(p: string, content: string | Uint8Array | ArrayBufferView) {
                const slashIdx = p.lastIndexOf('/');
                if (slashIdx > 0) ensureDirs(p.slice(0, slashIdx));
                if (content instanceof Uint8Array) {
                  files.set(p, content.slice());
                } else if (ArrayBuffer.isView(content)) {
                  files.set(
                    p,
                    new Uint8Array(content.buffer, content.byteOffset, content.byteLength).slice()
                  );
                } else {
                  files.set(
                    p,
                    encoder.encode(typeof content === 'string' ? content : String(content ?? ''))
                  );
                }
              },
              readFile(p: string, opts?: { encoding?: string }) {
                const raw = files.get(p);
                if (!raw) return opts && opts.encoding === 'utf8' ? '' : new Uint8Array(0);
                if (opts && opts.encoding === 'utf8') {
                  return decoder.decode(raw);
                }
                return raw.slice();
              },
              unlink(p: string) {
                files.delete(p);
              },
              rmdir(p: string) {
                dirs.delete(p);
              },
              readdir(dirPath: string) {
                const prefix = dirPath === '/' ? '/' : dirPath.replace(/\/+$/, '') + '/';
                const children = new Set<string>(['.', '..']);
                for (const d of dirs) {
                  if (d.startsWith(prefix)) {
                    const rest = d.slice(prefix.length);
                    if (rest && !rest.includes('/')) children.add(rest);
                  }
                }
                for (const f of files.keys()) {
                  if (f.startsWith(prefix)) {
                    const rest = f.slice(prefix.length);
                    if (rest && !rest.includes('/')) children.add(rest);
                  }
                }
                return Array.from(children);
              },
              stat(p: string) {
                if (dirs.has(p)) return { mode: 0o040755 };
                if (files.has(p)) return { mode: 0o100644 };
                throw new Error(`ENOENT: ${p}`);
              },
              isDir(mode: number) {
                return (mode & 0o170000) === 0o040000;
              }
            },
            loadPackage: async (pkg: string | string[]) => {
              const names = Array.isArray(pkg) ? pkg : [pkg];
              const resolved: Array<{
                name: string;
                norm: string;
                prebuilt: { version: string; summary: string };
              }> = [];
              for (const name of names) {
                const norm = normalizePkgName(name);
                const prebuilt = prebuiltPackages[norm];
                if (!prebuilt) {
                  throw new Error(`No known package with name '${name}'`);
                }
                resolved.push({ name, norm, prebuilt });
              }
              for (const { name, norm, prebuilt } of resolved) {
                registerMockPackage({
                  name,
                  version: prebuilt.version,
                  source: 'pyodide',
                  summary: prebuilt.summary,
                  homePage: `https://pypi.org/project/${norm}/`,
                  author: 'Pyodide',
                  license: 'BSD',
                  location: '/lib/python3.12/site-packages',
                  requires: []
                });
              }
            },
            lockfile_packages: prebuiltPackages,
            _mockMicropip: mockMicropip,
            runPythonAsync: async (code: string) => {
              return `Execution mock: ${code.slice(0, 30)}`;
            }
          };
        }

        // Preload specified packages if any
        if (this.options.preloadPackages && Array.isArray(this.options.preloadPackages)) {
          for (const pkg of this.options.preloadPackages) {
            try {
              if (typeof this.pyodide.loadPackage === 'function') {
                await this.pyodide.loadPackage(pkg);
              }
            } catch (err) {
              void err;
            }
          }
        }

        this._emitProgress({
          stage: 'ready',
          percent: 100,
          message: 'Python 3.12 WebAssembly Toolchain Ready'
        });

        return this.pyodide;
      } catch (err: unknown) {
        this._loadingPromise = null;
        if (!this._isAbortError(err, signal)) {
          this._emitProgress({
            stage: 'error',
            percent: 0,
            message: `Python 3.12 WebAssembly toolchain failed to load (${getPythonErrorMessage(err)}). Run again to retry.`
          });
        }
        throw err;
      }
    })();

    return this._loadingPromise;
  }

  private async _ensureMicropip(pyodide: PyodideInstanceLike): Promise<void> {
    if (this._micropipLoadedFor === pyodide) return;
    if (typeof pyodide.loadPackage === 'function') {
      await pyodide.loadPackage('micropip');
    }
    this._micropipLoadedFor = pyodide;
  }

  private _isBarePackageName(spec: string): boolean {
    return /^[A-Za-z0-9_.-]+$/.test(spec.trim());
  }

  private _extractPackageName(spec: string): string {
    const trimmed = spec.trim();
    const base = trimmed.split(/[\s[<>=!~;]/)[0];
    return base || trimmed;
  }

  private _normalizePackageName(raw: string): string {
    return raw
      .trim()
      .toLowerCase()
      .replace(/[-_.]+/g, '-');
  }

  private _getLockfilePackageSet(pyodide: PyodideInstanceLike): Set<string> | null {
    const rawLockfile = pyodide.lockfile_packages ?? pyodide._api?.lockfile_packages;
    if (!rawLockfile || typeof rawLockfile !== 'object') {
      return null;
    }
    const normalized = new Set<string>();
    for (const key of Object.keys(rawLockfile)) {
      normalized.add(this._normalizePackageName(key));
    }
    return normalized;
  }

  private _extractFailingPackageName(raw: string, spec: string | string[]): string {
    const matched =
      /wheel\s+for:?\s*['"`]([^'"`]+)['"`]/i.exec(raw) ||
      /package\s+['"`]([^'"`]+)['"`]/i.exec(raw);
    if (matched && matched[1]) {
      return this._extractPackageName(matched[1]);
    }
    if (Array.isArray(spec)) {
      const names = spec.map((s) => this._extractPackageName(s)).filter(Boolean);
      return names.join(', ');
    }
    return this._extractPackageName(spec);
  }

  private _formatInstallError(spec: string | string[], err: unknown): string {
    const raw = getPythonErrorMessage(err);
    const pkgName = this._extractFailingPackageName(raw, spec);
    if (
      /pure\s+python/i.test(raw) ||
      /can't find a.*wheel/i.test(raw) ||
      /not a supported wheel/i.test(raw)
    ) {
      return `Package '${pkgName}' cannot be installed in WebAssembly: no pure-Python wheel (py3-none-any) or Pyodide prebuilt package is available. Native C-extension wheels are not supported in browser Pyodide.`;
    }
    return raw;
  }

  public async installPackages(
    packages: string[],
    options: PythonInstallPackagesOptions = {}
  ): Promise<{ ok: boolean; installed: string[]; error?: string }> {
    const specs = packages
      .map((p) => String(p || '').trim())
      .filter((p) => p && !p.startsWith('-'));
    if (specs.length === 0) {
      return { ok: true, installed: [] };
    }
    const pyodide = await this.ensureLoaded();

    const useMicropipDirectly = Boolean(options.noDeps || options.upgrade);
    const hasLoadPackage = typeof pyodide.loadPackage === 'function';
    const builtinIndices = new Set<number>();
    const builtinSpecs: string[] = [];

    if (!useMicropipDirectly && hasLoadPackage) {
      const lockfileSet = this._getLockfilePackageSet(pyodide);
      for (let i = 0; i < specs.length; i++) {
        const spec = specs[i];
        if (!this._isBarePackageName(spec)) continue;
        if (lockfileSet === null || lockfileSet.has(this._normalizePackageName(spec))) {
          builtinIndices.add(i);
          builtinSpecs.push(spec);
        }
      }
    }

    const loadedBuiltins: string[] = [];
    const loadedIndices = new Set<number>();

    if (builtinSpecs.length > 0 && typeof pyodide.loadPackage === 'function') {
      const loadArg: string | string[] = builtinSpecs.length === 1 ? builtinSpecs[0] : builtinSpecs;
      try {
        await pyodide.loadPackage(loadArg);
        for (const idx of builtinIndices) {
          loadedIndices.add(idx);
          loadedBuiltins.push(specs[idx]);
        }
      } catch (loadErr: unknown) {
        void loadErr;
      }
    }

    const micropipSpecs = specs.filter((_, idx) => !loadedIndices.has(idx));

    if (micropipSpecs.length > 0) {
      try {
        await this._ensureMicropip(pyodide);
        if (pyodide._mockMicropip) {
          await pyodide._mockMicropip.install(micropipSpecs, options);
        } else {
          const depsFlag = options.noDeps ? 'False' : 'True';
          const pyCode = [
            'import micropip, json',
            `await micropip.install(${JSON.stringify(micropipSpecs)}, deps=${depsFlag})`
          ].join('\n');
          await pyodide.runPythonAsync(pyCode);
        }
      } catch (err: unknown) {
        return {
          ok: false,
          installed: loadedBuiltins,
          error: this._formatInstallError(micropipSpecs, err)
        };
      }
    }

    return { ok: true, installed: specs };
  }

  public async listPackages(): Promise<{
    ok: boolean;
    packages: PythonPackageInfo[];
    error?: string;
  }> {
    try {
      const pyodide = await this.ensureLoaded();
      await this._ensureMicropip(pyodide);
      if (pyodide._mockMicropip) {
        return { ok: true, packages: pyodide._mockMicropip.list() };
      }
      const pyCode = [
        'import micropip, json',
        '_pkgs = sorted(micropip.list().values(), key=lambda p: p.name.lower())',
        'json.dumps([{"name": p.name, "version": str(p.version), "source": str(getattr(p, "source", ""))} for p in _pkgs])'
      ].join('\n');
      const raw = await pyodide.runPythonAsync(pyCode);
      const parsed = JSON.parse(String(raw || '[]')) as PythonPackageInfo[];
      return { ok: true, packages: Array.isArray(parsed) ? parsed : [] };
    } catch (err: unknown) {
      return { ok: false, packages: [], error: getPythonErrorMessage(err) };
    }
  }

  public async freezePackages(): Promise<{ ok: boolean; lines: string[]; error?: string }> {
    try {
      const pyodide = await this.ensureLoaded();
      await this._ensureMicropip(pyodide);
      let rawFreeze: string;
      if (pyodide._mockMicropip) {
        rawFreeze = pyodide._mockMicropip.freeze();
      } else {
        const pyCode = [
          'import micropip, json',
          'try:',
          '    _out = micropip.freeze()',
          'except Exception:',
          '    _pkgs = {p.name.lower(): {"name": p.name, "version": str(p.version)} for p in micropip.list().values()}',
          '    _out = json.dumps({"packages": _pkgs})',
          '_out'
        ].join('\n');
        rawFreeze = String((await pyodide.runPythonAsync(pyCode)) || '{}');
      }
      const parsed = JSON.parse(rawFreeze) as {
        packages?: Record<string, { name?: string; version?: string }>;
      };
      const entries = Object.entries(parsed.packages || {})
        .map(([key, meta]) => ({
          name: (meta && meta.name) || key,
          version: (meta && meta.version) || '0.0.0'
        }))
        .sort((a, b) => a.name.toLowerCase().localeCompare(b.name.toLowerCase()));
      return { ok: true, lines: entries.map((e) => `${e.name}==${e.version}`) };
    } catch (err: unknown) {
      return { ok: false, lines: [], error: getPythonErrorMessage(err) };
    }
  }

  public async showPackage(
    name: string
  ): Promise<{ ok: boolean; info?: PythonPackageInfo; error?: string }> {
    const trimmed = String(name || '').trim();
    if (!trimmed) {
      return { ok: false, error: 'Package name is required' };
    }
    try {
      const pyodide = await this.ensureLoaded();
      await this._ensureMicropip(pyodide);
      if (pyodide._mockMicropip) {
        const info = pyodide._mockMicropip.show(trimmed);
        if (!info) {
          return { ok: false, error: `Package(s) not found: ${trimmed}` };
        }
        return { ok: true, info };
      }
      const pyCode = [
        'import micropip, json, re',
        'import importlib.metadata as _im',
        'def _norm(s): return re.sub(r"[-_.]+", "-", s.strip().lower())',
        `_target = _norm(${JSON.stringify(trimmed)})`,
        '_found = None',
        'for _p in micropip.list().values():',
        '    if _norm(_p.name) == _target:',
        '        _found = _p',
        '        break',
        'if _found is None:',
        '    _res = json.dumps(None)',
        'else:',
        '    _info = {"name": _found.name, "version": str(_found.version), "source": str(getattr(_found, "source", "")), "summary": "", "homePage": "", "author": "", "license": "", "location": "/lib/python3.12/site-packages", "requires": []}',
        '    try:',
        '        _dist = _im.distribution(_found.name)',
        '        _meta = _dist.metadata',
        '        _info["summary"] = _meta.get("Summary", "") or ""',
        '        _info["homePage"] = _meta.get("Home-page", "") or ""',
        '        _info["author"] = _meta.get("Author", "") or ""',
        '        _info["license"] = _meta.get("License", "") or ""',
        '        _info["requires"] = list(_dist.requires or [])',
        '    except Exception:',
        '        pass',
        '    _res = json.dumps(_info)',
        '_res'
      ].join('\n');
      const raw = await pyodide.runPythonAsync(pyCode);
      const parsed = JSON.parse(String(raw || 'null')) as PythonPackageInfo | null;
      if (!parsed) {
        return { ok: false, error: `Package(s) not found: ${trimmed}` };
      }
      return { ok: true, info: parsed };
    } catch (err: unknown) {
      return { ok: false, error: getPythonErrorMessage(err) };
    }
  }

  public async uninstallPackages(
    packages: string[]
  ): Promise<{ ok: boolean; uninstalled: string[]; error?: string }> {
    const names = packages
      .map((p) => String(p || '').trim())
      .filter((p) => p && !p.startsWith('-'));
    if (names.length === 0) {
      return { ok: false, uninstalled: [], error: 'No packages specified to uninstall' };
    }
    try {
      const pyodide = await this.ensureLoaded();
      await this._ensureMicropip(pyodide);
      if (pyodide._mockMicropip) {
        const uninstalled = await pyodide._mockMicropip.uninstall(names);
        return { ok: true, uninstalled };
      }
      const pyCode = [
        'import micropip, json, re',
        'def _norm(s): return re.sub(r"[-_.]+", "-", s.strip().lower())',
        '_installed = {_norm(p.name): p.name for p in micropip.list().values()}',
        `_targets = ${JSON.stringify(names)}`,
        '_missing = [t for t in _targets if _norm(t) not in _installed]',
        'if _missing:',
        '    raise ValueError("Package(s) not installed: " + ", ".join(_missing))',
        '_resolved = [_installed[_norm(t)] for t in _targets]',
        'micropip.uninstall(_resolved)',
        'json.dumps(_resolved)'
      ].join('\n');
      const raw = await pyodide.runPythonAsync(pyCode);
      const uninstalled = JSON.parse(String(raw || '[]')) as string[];
      return { ok: true, uninstalled: Array.isArray(uninstalled) ? uninstalled : names };
    } catch (err: unknown) {
      return { ok: false, uninstalled: [], error: getPythonErrorMessage(err) };
    }
  }

  public async execute(req: PythonExecuteRequest): Promise<PythonCompileResult> {
    const start = performance.now();
    let stdoutAcc = '';
    let stderrAcc = '';
    const normalizedFilters = (
      Array.isArray(req.testFilter)
        ? req.testFilter
        : typeof req.testFilter === 'string'
          ? [req.testFilter]
          : []
    )
      .map((f) =>
        String(f || '')
          .trim()
          .toLowerCase()
      )
      .filter(Boolean);

    const matchesTestFilter = (name: string): boolean => {
      if (normalizedFilters.length === 0) return true;
      const lower = String(name || '').toLowerCase();
      return normalizedFilters.some((tok) => lower.includes(tok));
    };

    const testResults: TestResultItem[] = [];
    const testParser = new CodeLabTestParser((item) => {
      if (matchesTestFilter(item.name)) {
        testResults.push(item);
      }
    });

    const handleOut = (msg: string) => {
      stdoutAcc += msg;
      const lines = msg.split('\n');
      for (const line of lines) {
        testParser.parseLine(line);
      }
      if (req.onStdout) req.onStdout(msg);
    };

    const handleErr = (msg: string) => {
      stderrAcc += msg;
      if (req.onStderr) req.onStderr(msg);
    };

    const capturedFigures: PythonFigureItem[] = [];
    let jsFigureCapWarned = false;
    let capturedVariables: PythonVariableItem[] | undefined = undefined;
    let emittedVariables = false;

    const recordCapturedVariables = (rawVars: unknown) => {
      const normalized = normalizePythonVariables(rawVars);
      if (!normalized) return;
      capturedVariables = normalized;
      emittedVariables = true;
      if (typeof req.onVariables === 'function') {
        try {
          req.onVariables(normalized);
        } catch (err) {
          void err;
        }
      }
    };

    const recordCapturedFigure = (
      rawB64OrBytes: unknown,
      rawWidth?: unknown,
      rawHeight?: unknown,
      rawTitle?: unknown
    ) => {
      if (capturedFigures.length >= PYTHON_MAX_FIGURES_PER_RUN) {
        if (!jsFigureCapWarned) {
          jsFigureCapWarned = true;
          handleErr(
            `Warning: Plot capture limit (${PYTHON_MAX_FIGURES_PER_RUN} figures per run) reached; skipping additional figures.\n`
          );
        }
        return;
      }
      let bytes: Uint8Array;
      if (rawB64OrBytes instanceof Uint8Array) {
        bytes = new Uint8Array(rawB64OrBytes);
      } else if (typeof rawB64OrBytes === 'string') {
        bytes = decodeBase64ToUint8Array(rawB64OrBytes);
      } else {
        return;
      }
      if (bytes.byteLength === 0) return;
      if (bytes.byteLength > PYTHON_MAX_FIGURE_BYTES) {
        const maxMb = Math.round(PYTHON_MAX_FIGURE_BYTES / (1024 * 1024));
        handleErr(
          `Warning: Figure ${capturedFigures.length + 1} exceeded maximum size limit (${maxMb} MB) and was skipped.\n`
        );
        return;
      }
      const figure: PythonFigureItem = {
        index: capturedFigures.length,
        mimeType: 'image/png',
        data: bytes,
        width: typeof rawWidth === 'number' && rawWidth > 0 ? rawWidth : undefined,
        height: typeof rawHeight === 'number' && rawHeight > 0 ? rawHeight : undefined,
        title: typeof rawTitle === 'string' && rawTitle.trim() ? rawTitle.trim() : undefined
      };
      capturedFigures.push(figure);
      if (typeof req.onFigure === 'function') {
        try {
          req.onFigure(figure);
        } catch (err) {
          void err;
        }
      }
    };

    if (this._canUseBrowserWorker()) {
      return this._executeInWorker(
        req,
        start,
        normalizedFilters,
        testResults,
        handleOut,
        handleErr,
        () => stdoutAcc,
        () => stderrAcc,
        capturedFigures,
        recordCapturedFigure,
        () => capturedVariables,
        () => emittedVariables,
        recordCapturedVariables
      );
    }

    let pyodide: PyodideInstanceLike;
    try {
      pyodide = await this.ensureLoaded(req.signal);
    } catch (err: unknown) {
      if (this._isAbortError(err, req.signal)) {
        return {
          ok: false,
          exitCode: 130,
          stdout: stdoutAcc,
          stderr: stderrAcc,
          peakMemoryBytes: 0,
          durationMs: performance.now() - start,
          testResults
        };
      }
      const errMsg = getPythonErrorMessage(err);
      handleErr(`Python 3.12 toolchain failed to load: ${errMsg}\n`);
      return {
        ok: false,
        exitCode: 1,
        stdout: stdoutAcc,
        stderr: stderrAcc,
        peakMemoryBytes: 0,
        durationMs: performance.now() - start,
        testResults
      };
    }

    const targetCwd = normalizeWorkspaceCwd(req.cwd);
    const syncState = this._getSyncState(pyodide);

    // 1. Sync VFS files into Pyodide FS (incremental revision delta when possible, else full bootstrap + prune)
    const vfs = req.vfs;
    if (vfs && pyodide.FS) {
      const syncPayload = this._buildWorkerVfsSync(vfs, syncState);
      applyPyodideVfsSync(pyodide.FS, syncPayload, syncState.syncedFiles, createSyncedFileSnapshot);
    }

    // Ensure resolved working directory exists in Pyodide FS before executing user code
    if (pyodide.FS && typeof pyodide.FS.mkdirTree === 'function') {
      try {
        pyodide.FS.mkdirTree(targetCwd);
      } catch (err) {
        void err;
      }
    }

    // Seed builtin /usr/lib/python modules once per loaded Pyodide instance
    if (pyodide.FS && !syncState.builtinsSeeded) {
      try {
        pyodide.FS.mkdirTree('/usr/lib/python');
        for (const [p, content] of Object.entries(this._builtinModules)) {
          pyodide.FS.writeFile(p, content);
        }
        syncState.builtinsSeeded = true;
      } catch (err) {
        void err;
      }
    }

    const codeToRun = this._resolveCodeToRun(req, targetCwd, handleErr);
    if (codeToRun === null) {
      return {
        ok: false,
        exitCode: 1,
        stdout: stdoutAcc,
        stderr: stderrAcc,
        peakMemoryBytes: 0,
        durationMs: performance.now() - start
      };
    }

    let peakMemoryBytes = 1024 * 1024; // 1 MB default estimate
    let exitCode = 0;
    let replIncomplete = false;
    const execStartMs = Date.now();

    try {
      if (typeof window !== 'undefined' && pyodide.setStdout) {
        pyodide.setStdout({ batched: (msg: string) => handleOut(msg + '\n') });
        pyodide.setStderr?.({ batched: (msg: string) => handleErr(msg + '\n') });
        const effectiveStdin = req.stdin || '';
        if (pyodide.setStdin) {
          if (effectiveStdin) {
            const stdinBytes = new TextEncoder().encode(effectiveStdin);
            let pos = 0;
            pyodide.setStdin({
              stdin: () => {
                if (pos < stdinBytes.length) {
                  return stdinBytes[pos++];
                }
                return null;
              }
            });
          } else {
            pyodide.setStdin({
              stdin: () => null
            });
          }
        }

        const hasGlobalsSet = Boolean(pyodide.globals && typeof pyodide.globals.set === 'function');
        if (hasGlobalsSet && pyodide.globals && typeof pyodide.globals.set === 'function') {
          pyodide.globals.set(
            '__cl_emit_figure__',
            (_idx: unknown, b64: unknown, w: unknown, h: unknown, title: unknown) => {
              recordCapturedFigure(b64, w, h, title);
            }
          );
          pyodide.globals.set('__cl_emit_variables__', (rawVars: unknown) => {
            recordCapturedVariables(rawVars);
          });
        }
        const runnerWrapper = this._buildRunnerWrapper(
          codeToRun,
          req.entry || (req.repl ? '<stdin>' : '<exec>'),
          targetCwd,
          normalizedFilters,
          Boolean(req.repl),
          'none',
          Boolean(req.resetRepl)
        );
        try {
          await pyodide.runPythonAsync(runnerWrapper);
        } finally {
          const g = pyodide.globals;
          if (g?.get) {
            try {
              replIncomplete = Boolean(g.get('_cl_repl_incomplete'));
              if (!emittedVariables) {
                const rawVars = g.get('_cl_repl_variables_json');
                if (typeof rawVars === 'string' && rawVars) recordCapturedVariables(rawVars);
              }
            } catch (err) {
              void err;
            }
          }
          if (hasGlobalsSet && g) {
            try {
              for (const k of ['__cl_emit_figure__', '__cl_emit_variables__']) {
                if (typeof g.delete === 'function') g.delete(k);
                else if (typeof g.set === 'function') g.set(k, null);
              }
            } catch (err) {
              void err;
            }
          }
        }
        if (pyodide.globals && typeof pyodide.globals.get === 'function') {
          try {
            const rawPeak = pyodide.globals.get('_peak');
            if (typeof rawPeak === 'number' && rawPeak > 0) {
              peakMemoryBytes = rawPeak;
            }
          } catch (err) {
            void err;
          }
          if (!hasGlobalsSet && capturedFigures.length === 0) {
            try {
              const rawFigs = pyodide.globals.get('_cl_captured_figures');
              const figList =
                rawFigs && typeof (rawFigs as { toJs?: () => unknown }).toJs === 'function'
                  ? (rawFigs as { toJs: () => unknown }).toJs()
                  : rawFigs;
              if (Array.isArray(figList)) {
                for (const item of figList) {
                  if (Array.isArray(item) && item.length >= 2) {
                    recordCapturedFigure(item[1], item[2], item[3], item[4]);
                  } else if (item && typeof item === 'object') {
                    const obj = item as Record<string, unknown>;
                    recordCapturedFigure(obj.data ?? obj.base64, obj.width, obj.height, obj.title);
                  }
                }
              }
              if (rawFigs && typeof (rawFigs as { destroy?: () => void }).destroy === 'function') {
                (rawFigs as { destroy: () => void }).destroy();
              }
            } catch (err) {
              void err;
            }
          }
        }
      } else {
        // Mock Node/Bun execution
        if (req.source && /sys\.exit\(\s*(\d+)?\s*\)/.test(req.source)) {
          const m = req.source.match(/sys\.exit\(\s*(\d+)?\s*\)/);
          exitCode = m && m[1] !== undefined ? parseInt(m[1], 10) : 0;
          if (exitCode !== 0) {
            handleErr(`SystemExit: ${exitCode}\n`);
          }
        } else {
          handleOut(`[Python 3.12 Wasm]: Executed ${req.entry || 'snippet'}\n`);
        }
      }
    } catch (err: unknown) {
      const errMsg = getPythonErrorMessage(err);
      const isSystemExit = /SystemExit(?::\s*([0-9]+|None)?)?/.test(errMsg);
      if (isSystemExit) {
        const match = errMsg.match(/SystemExit(?::\s*([0-9]+))?/);
        exitCode = match && match[1] !== undefined ? parseInt(match[1], 10) : 0;
        if (exitCode !== 0) {
          handleErr(errMsg + '\n');
        }
      } else {
        exitCode = 1;
        handleErr(errMsg + '\n');
      }
    }

    // 2. Selectively sync back changed/new files from Pyodide FS into VFS + propagate Python deletions
    const vfsChanges: PythonVfsChanges =
      vfs && pyodide.FS && typeof pyodide.FS.readdir === 'function'
        ? this._applyWorkerVfsChanges(
            vfs,
            collectPyodideVfsChanges(
              pyodide.FS,
              syncState.syncedFiles,
              execStartMs,
              createSyncedFileSnapshot
            ),
            syncState
          )
        : { createdDirs: [], modifiedFiles: {}, deletedFiles: [] };

    const durationMs = performance.now() - start;

    return {
      ok: exitCode === 0,
      exitCode,
      stdout: stdoutAcc,
      stderr: stderrAcc,
      peakMemoryBytes,
      durationMs,
      testResults,
      vfsChanges,
      figures: capturedFigures.length > 0 ? capturedFigures : undefined,
      ...(capturedVariables !== undefined ? { variables: capturedVariables } : {}),
      ...(replIncomplete ? { replIncomplete: true } : {})
    };
  }

  private async _executeInWorker(
    req: PythonExecuteRequest,
    start: number,
    normalizedFilters: string[],
    testResults: TestResultItem[],
    handleOut: (msg: string) => void,
    handleErr: (msg: string) => void,
    getStdout: () => string,
    getStderr: () => string,
    capturedFigures: PythonFigureItem[],
    recordCapturedFigure: (
      rawB64OrBytes: unknown,
      rawWidth?: unknown,
      rawHeight?: unknown,
      rawTitle?: unknown
    ) => void,
    getCapturedVariables: () => PythonVariableItem[] | undefined,
    hasEmittedVariables: () => boolean,
    recordCapturedVariables: (rawVars: unknown) => void
  ): Promise<PythonCompileResult> {
    try {
      await this._ensureWorkerLoaded(req.signal);
    } catch (err: unknown) {
      if (this._isAbortError(err, req.signal)) {
        return {
          ok: false,
          exitCode: 130,
          stdout: getStdout(),
          stderr: getStderr(),
          peakMemoryBytes: 0,
          durationMs: performance.now() - start,
          testResults
        };
      }
      handleErr(`Python 3.12 toolchain failed to load: ${getPythonErrorMessage(err)}\n`);
      return {
        ok: false,
        exitCode: 1,
        stdout: getStdout(),
        stderr: getStderr(),
        peakMemoryBytes: 0,
        durationMs: performance.now() - start,
        testResults
      };
    }

    const targetCwd = normalizeWorkspaceCwd(req.cwd);
    const vfs = req.vfs;
    const codeToRun = this._resolveCodeToRun(req, targetCwd, handleErr);
    if (codeToRun === null) {
      return {
        ok: false,
        exitCode: 1,
        stdout: getStdout(),
        stderr: getStderr(),
        peakMemoryBytes: 0,
        durationMs: performance.now() - start
      };
    }

    const vfsSync = vfs ? this._buildWorkerVfsSync(vfs) : null;
    const interactiveStdin = !req.stdin && typeof req.onRequestStdin === 'function';
    const runnerWrapper = this._buildRunnerWrapper(
      codeToRun,
      req.entry || (req.repl ? '<stdin>' : '<exec>'),
      targetCwd,
      normalizedFilters,
      Boolean(req.repl),
      interactiveStdin ? 'worker-bridge' : 'none',
      Boolean(req.resetRepl)
    );

    const swEndpoint =
      !this._stdinSab && this._swStdinBridge && this._swStdinBridge.isReady()
        ? this._swStdinBridge.getEndpoint()
        : null;
    const execId = ++this._workerExecId;

    let hardResolve: (() => void) | null = null;
    const hardInterruptPromise = new Promise<WorkerExecResultPayload>((resolve) => {
      hardResolve = () =>
        resolve({
          exitCode: 130,
          peakMemoryBytes: 0,
          vfsChanges: { createdDirs: [], modifiedFiles: {}, deletedFiles: [] }
        });
    });

    const activeExec: WorkerActiveExec = {
      execId,
      onStdout: handleOut,
      onStderr: handleErr,
      onFigure: recordCapturedFigure,
      onVariables: recordCapturedVariables,
      onRequestStdin: req.onRequestStdin,
      signal: req.signal,
      lastStdoutSeq: 0,
      stdoutWaiters: [],
      cancelStdinWait: null,
      graceTimer: null,
      interrupted: false,
      settleHardInterrupt: () => {
        if (hardResolve) {
          const fn = hardResolve;
          hardResolve = null;
          fn();
        }
      }
    };
    this._activeWorkerExec = activeExec;

    if (swEndpoint && this._swStdinBridge) {
      this._swStdinBridge.setHandler((swReq) =>
        this._resolveInteractiveStdin(activeExec, swReq.prompt, swReq.stdoutSeq)
      );
    }

    const onSignalAbort = () => {
      this.interrupt('SIGINT: Interrupted by user (Ctrl+C)');
    };
    if (req.signal) {
      if (req.signal.aborted) {
        onSignalAbort();
      } else {
        req.signal.addEventListener('abort', onSignalAbort, { once: true });
      }
    }

    let execResult: WorkerExecResultPayload;
    try {
      const rpcPromise = this._callWorkerRpc<WorkerExecResultPayload>({
        type: 'execute',
        execId,
        targetCwd,
        stdin: req.stdin || '',
        runnerWrapper,
        vfsSync,
        hasVfs: Boolean(vfs),
        swStdinUrl: swEndpoint ? swEndpoint.url : '',
        swStdinToken: swEndpoint ? swEndpoint.token : ''
      }).catch((err: unknown) => {
        if (activeExec.interrupted || this._isAbortError(err, req.signal)) {
          return {
            exitCode: 130,
            peakMemoryBytes: 0,
            vfsChanges: { createdDirs: [], modifiedFiles: {}, deletedFiles: [] }
          };
        }
        handleErr(`${getPythonErrorMessage(err)}\n`);
        return {
          exitCode: 1,
          peakMemoryBytes: 0,
          vfsChanges: { createdDirs: [], modifiedFiles: {}, deletedFiles: [] }
        };
      });

      execResult = await Promise.race([rpcPromise, hardInterruptPromise]);
    } finally {
      if (req.signal) req.signal.removeEventListener('abort', onSignalAbort);
      if (activeExec.graceTimer !== null) {
        clearTimeout(activeExec.graceTimer);
        activeExec.graceTimer = null;
      }
      if (activeExec.cancelStdinWait) {
        activeExec.cancelStdinWait();
        activeExec.cancelStdinWait = null;
      }
      if (this._activeWorkerExec === activeExec) {
        this._activeWorkerExec = null;
      }
      if (this._swStdinBridge) {
        this._swStdinBridge.setHandler(null);
      }
    }

    const exitCode = activeExec.interrupted ? 130 : execResult.exitCode;
    if (!hasEmittedVariables() && execResult.variables !== undefined) {
      recordCapturedVariables(execResult.variables);
    }
    const finalVariables = getCapturedVariables();
    const vfsChanges =
      vfs && !activeExec.interrupted && execResult.vfsChanges
        ? this._applyWorkerVfsChanges(vfs, execResult.vfsChanges)
        : { createdDirs: [], modifiedFiles: {}, deletedFiles: [] };

    return {
      ok: exitCode === 0,
      exitCode,
      stdout: getStdout(),
      stderr: getStderr(),
      peakMemoryBytes: execResult.peakMemoryBytes || 1024 * 1024,
      durationMs: performance.now() - start,
      testResults,
      vfsChanges,
      figures: capturedFigures,
      ...(finalVariables !== undefined ? { variables: finalVariables } : {}),
      ...(execResult.replIncomplete ? { replIncomplete: true } : {})
    };
  }
}

export function createPythonToolchainRuntime(
  options: ExtendedPythonExtensionOptions = {},
  builtinModules: Record<string, string> = {}
): PythonToolchainRuntime {
  return new PythonToolchainRuntime(options, builtinModules);
}

export default {
  PythonToolchainRuntime,
  createPythonToolchainRuntime
};
