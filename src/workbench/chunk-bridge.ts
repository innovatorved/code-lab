/**
 * @innovatorved/code-lab — Shared Lazy Chunk Handle Factory for Workbench Subsystems
 */

import {
  captureCurrentScriptSrc,
  loadBrowserScriptChunk,
  loadNodeChunkAsync,
  loadNodeChunkSync,
  resolveChunkUrl
} from '../chunk-loader';

export interface LazyChunkSpec<T> {
  chunkFile: string;
  globalName: string;
  globalOverrideKey: string;
  dataAttr: string;
  validate: (value: unknown) => value is T;
}

export interface LazyChunkHandle<T> {
  setUrl: (url: string | null) => void;
  getSync: () => T | null;
  ensure: (explicitUrl?: string) => Promise<T | null>;
}

const _capturedScriptSrc: string | null = captureCurrentScriptSrc();

export function createLazyChunkHandle<T>(spec: LazyChunkSpec<T>): LazyChunkHandle<T> {
  let cached: T | null = null;
  let inFlight: Promise<T | null> | null = null;
  let configuredUrl: string | null = null;

  const unwrap = (mod: unknown): T | null => {
    if (spec.validate(mod)) return mod;
    if (mod && typeof mod === 'object' && 'default' in mod) {
      const def = (mod as { default?: unknown }).default;
      if (spec.validate(def)) return def;
    }
    return null;
  };

  const readGlobal = (): T | null => {
    if (cached) return cached;
    const g = globalThis as unknown as Record<string, unknown>;
    const resolved = unwrap(g[spec.globalName]);
    if (resolved) cached = resolved;
    return resolved;
  };

  const publish = (mod: T): T => {
    cached = mod;
    const g = globalThis as unknown as Record<string, unknown>;
    g[spec.globalName] = mod;
    return mod;
  };

  const setUrl = (url: string | null): void => {
    configuredUrl = typeof url === 'string' && url.trim().length > 0 ? url.trim() : null;
  };

  const getSync = (): T | null => {
    const existing = readGlobal();
    if (existing) return existing;
    const loaded = loadNodeChunkSync<T>(`chunks/${spec.chunkFile}`, unwrap, readGlobal);
    return loaded ? publish(loaded) : null;
  };

  const ensure = (explicitUrl?: string): Promise<T | null> => {
    const sync = getSync();
    if (sync) return Promise.resolve(sync);
    if (inFlight && !explicitUrl) return inFlight;

    const run = async (): Promise<T | null> => {
      if (typeof document !== 'undefined' && typeof document.createElement === 'function') {
        const url = resolveChunkUrl(`./chunks/${spec.chunkFile}`, {
          explicitUrl,
          configuredUrl,
          globalOverrideKey: spec.globalOverrideKey,
          capturedScriptSrc: _capturedScriptSrc,
          defaultFallbackPath: `/dist/chunks/${spec.chunkFile}`
        });
        const loaded = await loadBrowserScriptChunk<T>(url, {
          dataAttr: spec.dataAttr,
          readGlobal
        });
        if (loaded) cached = loaded;
        return loaded;
      }
      const nodeLoaded = await loadNodeChunkAsync<T>(
        `chunks/${spec.chunkFile}`,
        unwrap,
        readGlobal
      );
      return nodeLoaded ? publish(nodeLoaded) : null;
    };

    const promise = run().finally(() => {
      if (!explicitUrl) inFlight = null;
    });
    if (!explicitUrl) inFlight = promise;
    return promise;
  };

  return { setUrl, getSync, ensure };
}
