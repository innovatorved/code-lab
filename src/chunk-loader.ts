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
}

const DEFAULT_SCRIPT_PATTERN = /\/code-lab(?:\.esm)?\.js(?:[?#]|$)/;

const _inFlightScriptLoads = new Map<string, Promise<unknown>>();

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

  const promise = new Promise<T | null>((resolve) => {
    const alreadyLoaded = opts.readGlobal();
    if (alreadyLoaded) {
      resolve(alreadyLoaded);
      return;
    }

    try {
      const existingScript =
        typeof document.querySelector === 'function'
          ? (document.querySelector(
              `script[${opts.dataAttr}="${url}"]`
            ) as HTMLScriptElement | null)
          : null;
      if (existingScript) {
        if (existingScript.dataset.codelabLoaded === 'true') {
          resolve(opts.readGlobal());
          return;
        }
        if (existingScript.dataset.codelabLoaded === 'error') {
          resolve(null);
          return;
        }
        existingScript.addEventListener('load', () => resolve(opts.readGlobal()), { once: true });
        existingScript.addEventListener('error', () => resolve(null), { once: true });
        return;
      }

      const script = document.createElement('script');
      script.async = true;
      script.src = url;
      script.setAttribute(opts.dataAttr, url);
      script.addEventListener(
        'load',
        () => {
          script.dataset.codelabLoaded = 'true';
          resolve(opts.readGlobal());
        },
        { once: true }
      );
      script.addEventListener(
        'error',
        () => {
          script.dataset.codelabLoaded = 'error';
          resolve(null);
        },
        { once: true }
      );
      const target = document.head || document.documentElement || document.body;
      if (!target || typeof target.appendChild !== 'function') {
        resolve(null);
        return;
      }
      target.appendChild(script);
    } catch (_err) {
      void _err;
      resolve(null);
    }
  }).finally(() => {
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
