/**
 * Shared lazy chunk loader for browser `<script>` embeds and Node.js runtimes.
 *
 * Reuses a single script-relative URL resolution pattern across lazy chunks
 * (`dist/chunks/xterm-runtime.js`, `dist/chunks/isogit-runtime.js`,
 * `dist/chunks/ui-dialogs.js`, `dist/extensions/cpp.js`,
 * `dist/extensions/python.js`, and `dist/code-lab-sql.umd.js`).
 */

export interface ChunkUrlOptions {
  explicitUrl?: string;
  configuredUrl?: string | null;
  globalOverrideKey?: string;
  capturedScriptSrc?: string | null;
  scriptPattern?: RegExp;
  defaultFallbackPath?: string;
}

export interface BrowserScriptChunkOptions<T> {
  dataAttr: string;
  readGlobal: () => T | null;
  timeoutMs?: number;
  maxRetries?: number;
}

const DEFAULT_SCRIPT_PATTERN = /\/code-lab(?:\.esm)?\.js(?:[?#]|$)/;
const DEFAULT_CHUNK_TIMEOUT_MS = 15000;
const DEFAULT_CHUNK_MAX_RETRIES = 1;

const _inFlightScriptLoads = new Map<string, Promise<unknown>>();

function evictScript(script: HTMLScriptElement | null): void {
  if (!script) return;
  try {
    if (typeof script.remove === 'function') script.remove();
    else if (script.parentNode) script.parentNode.removeChild(script);
  } catch (_err) {
    void _err;
  }
}

function cacheBustUrl(rawUrl: string, attempt: number): string {
  const tok = `_codelab_retry=${attempt}_${Date.now()}`;
  const i = rawUrl.indexOf('#');
  const base = i >= 0 ? rawUrl.slice(0, i) : rawUrl;
  return `${base}${base.includes('?') ? '&' : '?'}${tok}${i >= 0 ? rawUrl.slice(i) : ''}`;
}

export function captureCurrentScriptSrc(): string | null {
  try {
    if (
      typeof document !== 'undefined' &&
      document.currentScript &&
      'src' in document.currentScript &&
      typeof (document.currentScript as HTMLScriptElement).src === 'string' &&
      (document.currentScript as HTMLScriptElement).src.length > 0
    ) {
      return (document.currentScript as HTMLScriptElement).src;
    }
  } catch (_err) {
    void _err;
  }
  return null;
}

export function resolveChunkUrl(relativePath: string, opts: ChunkUrlOptions = {}): string {
  if (typeof opts.explicitUrl === 'string' && opts.explicitUrl.trim().length > 0) {
    return opts.explicitUrl.trim();
  }
  if (typeof opts.configuredUrl === 'string' && opts.configuredUrl.trim().length > 0) {
    return opts.configuredUrl.trim();
  }
  if (opts.globalOverrideKey) {
    const g = globalThis as unknown as Record<string, unknown>;
    const override = g[opts.globalOverrideKey];
    if (typeof override === 'string' && override.trim().length > 0) {
      return override.trim();
    }
  }
  if (opts.capturedScriptSrc) {
    try {
      return new URL(relativePath, opts.capturedScriptSrc).href;
    } catch (_err) {
      void _err;
    }
  }
  if (typeof document !== 'undefined' && typeof document.querySelectorAll === 'function') {
    const pattern = opts.scriptPattern || DEFAULT_SCRIPT_PATTERN;
    const scripts = document.querySelectorAll('script[src]');
    for (let i = scripts.length - 1; i >= 0; i--) {
      const src = (scripts[i] as HTMLScriptElement).src;
      if (src && pattern.test(src)) {
        try {
          return new URL(relativePath, src).href;
        } catch (_err) {
          void _err;
        }
      }
    }
  }
  if (opts.defaultFallbackPath) {
    return opts.defaultFallbackPath;
  }
  const normalized = relativePath.replace(/^\.\//, '');
  return `/dist/${normalized}`;
}

export function loadBrowserScriptChunk<T>(
  url: string,
  opts: BrowserScriptChunkOptions<T>
): Promise<T | null> {
  const existing = opts.readGlobal();
  if (existing) {
    return Promise.resolve(existing);
  }
  if (typeof document === 'undefined' || typeof document.createElement !== 'function') {
    return Promise.resolve(null);
  }

  const cacheKey = `${opts.dataAttr}::${url}`;
  const inFlight = _inFlightScriptLoads.get(cacheKey);
  if (inFlight) {
    return inFlight as Promise<T | null>;
  }

  const gTimeout = (globalThis as unknown as Record<string, unknown>).__CODELAB_CHUNK_TIMEOUT_MS__;
  const timeoutMs =
    typeof opts.timeoutMs === 'number' && opts.timeoutMs > 0
      ? opts.timeoutMs
      : typeof gTimeout === 'number' && gTimeout > 0
        ? gTimeout
        : DEFAULT_CHUNK_TIMEOUT_MS;
  const maxRetries =
    typeof opts.maxRetries === 'number' && opts.maxRetries >= 0
      ? Math.floor(opts.maxRetries)
      : DEFAULT_CHUNK_MAX_RETRIES;

  const watchScript = (script: HTMLScriptElement): Promise<{ value: T | null; failed: boolean }> =>
    new Promise((resolve) => {
      let settled = false;
      const done = (value: T | null, failed: boolean): void => {
        if (settled) return;
        settled = true;
        clearTimeout(timer);
        script.removeEventListener?.('load', onLoad);
        script.removeEventListener?.('error', onError);
        if (failed) evictScript(script);
        resolve({ value, failed });
      };
      const onLoad = (): void => {
        const loaded = opts.readGlobal();
        if (loaded) {
          if (script.dataset) script.dataset.codelabLoaded = 'true';
          done(loaded, false);
        } else {
          done(null, true);
        }
      };
      const onError = (): void => done(null, true);
      script.addEventListener('load', onLoad, { once: true });
      script.addEventListener('error', onError, { once: true });
      const timer = setTimeout(() => done(null, true), timeoutMs);
    });

  const loadAttempt = async (scriptUrl: string): Promise<{ value: T | null; failed: boolean }> => {
    const already = opts.readGlobal();
    if (already) return { value: already, failed: false };
    const target = document.head || document.documentElement || document.body;
    if (!target || typeof target.appendChild !== 'function') return { value: null, failed: false };
    const script = document.createElement('script');
    script.async = true;
    script.src = scriptUrl;
    script.setAttribute(opts.dataAttr, url);
    const pending = watchScript(script);
    target.appendChild(script);
    return pending;
  };

  const run = async (): Promise<T | null> => {
    const already = opts.readGlobal();
    if (already) return already;
    try {
      let res: { value: T | null; failed: boolean } | null = null;
      const existingScript =
        typeof document.querySelector === 'function'
          ? (document.querySelector(
              `script[${opts.dataAttr}="${url}"]`
            ) as HTMLScriptElement | null)
          : null;
      if (existingScript) {
        const state = existingScript.dataset?.codelabLoaded;
        if (state === 'true') {
          const resolved = opts.readGlobal();
          if (resolved) return resolved;
          evictScript(existingScript);
        } else if (state === 'error') {
          evictScript(existingScript);
        } else {
          res = await watchScript(existingScript);
          if (res.value) return res.value;
        }
      }
      if (!res) {
        res = await loadAttempt(url);
        if (res.value) return res.value;
      }
      for (let attempt = 1; res.failed && attempt <= maxRetries; attempt++) {
        res = await loadAttempt(cacheBustUrl(url, attempt));
        if (res.value) return res.value;
      }
      return null;
    } catch (_err) {
      void _err;
      return null;
    }
  };

  const promise = run().finally(() => {
    _inFlightScriptLoads.delete(cacheKey);
  });

  _inFlightScriptLoads.set(cacheKey, promise);
  return promise;
}

function getNodeCandidates(relativeDistPath: string): string[] {
  const cleanRel = relativeDistPath.replace(/^\.\//, '');
  const candidates: string[] = [];
  if (typeof __dirname === 'string' && __dirname.length > 0) {
    candidates.push(`${__dirname}/${cleanRel}`);
    candidates.push(`${__dirname}/../dist/${cleanRel}`);
  }
  if (typeof process !== 'undefined' && typeof process.cwd === 'function') {
    candidates.push(`${process.cwd()}/dist/${cleanRel}`);
  }
  return candidates;
}

/**
 * Synchronously loads a sibling `dist/` chunk in Node.js via indirected `require`
 * (preventing esbuild from statically bundling the target chunk).
 */
export function loadNodeChunkSync<T>(
  relativeDistPath: string,
  unwrap: (mod: unknown) => T | null,
  readGlobal?: () => T | null
): T | null {
  if (readGlobal) {
    const existing = readGlobal();
    if (existing) return existing;
  }
  if (typeof require !== 'function') {
    return null;
  }
  const dynRequire: (id: string) => unknown = require;
  for (const candidate of getNodeCandidates(relativeDistPath)) {
    try {
      const mod = dynRequire(candidate);
      const resolved = unwrap(mod) || (readGlobal ? readGlobal() : null);
      if (resolved) {
        return resolved;
      }
    } catch (_err) {
      void _err;
    }
  }
  return null;
}

/**
 * Asynchronously loads a sibling `dist/` chunk in Node.js (supports both CJS `require`
 * and Node ESM dynamic `import()`).
 */
export async function loadNodeChunkAsync<T>(
  relativeDistPath: string,
  unwrap: (mod: unknown) => T | null,
  readGlobal?: () => T | null
): Promise<T | null> {
  const syncResult = loadNodeChunkSync(relativeDistPath, unwrap, readGlobal);
  if (syncResult) {
    return syncResult;
  }
  if (typeof process === 'undefined' || !process.versions || !process.versions.node) {
    return null;
  }
  for (const candidate of getNodeCandidates(relativeDistPath)) {
    try {
      const fileUrl = candidate.startsWith('file://') ? candidate : `file://${candidate}`;
      const mod: unknown = await import(/* @vite-ignore */ fileUrl);
      const resolved = unwrap(mod) || (readGlobal ? readGlobal() : null);
      if (resolved) {
        return resolved;
      }
    } catch (_err) {
      void _err;
    }
  }
  return null;
}
