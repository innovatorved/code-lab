/**
 * @innovatorved/code-lab — Lightweight Eager Xterm Environment Check & Chunk Loader
 *
 * Kept in the eager umbrella bundle so `_shouldUseXterm` can probe the environment
 * and fetch `dist/chunks/xterm-runtime.js` (containing `@xterm/xterm`, addons,
 * `XtermTerminalEngine`, `getXtermTheme`, and minified `xterm.css`) on demand.
 */

import type { Terminal } from '@xterm/xterm';
import type { FitAddon } from '@xterm/addon-fit';
import type { SearchAddon } from '@xterm/addon-search';
import type { WebLinksAddon } from '@xterm/addon-web-links';
import { createLazyChunkHandle } from './chunk-bridge';

export interface XtermRuntimeClasses {
  Terminal: typeof Terminal;
  FitAddon: typeof FitAddon;
  SearchAddon?: typeof SearchAddon;
  WebLinksAddon: typeof WebLinksAddon;
}

export interface LazyXtermChunkModule extends XtermRuntimeClasses {
  XtermTerminalEngine?: unknown;
  getXtermTheme?: (mode?: string) => unknown;
  XTERM_CSS?: string;
  ensureXtermStylesInjected?: () => boolean;
}

let _cachedXtermClasses: XtermRuntimeClasses | null = null;
let _xtermLoadFailed = false;

function isValidXtermRuntime(candidate: unknown): candidate is LazyXtermChunkModule {
  if (!candidate || typeof candidate !== 'object') return false;
  const obj = candidate as Partial<XtermRuntimeClasses>;
  return (
    typeof obj.Terminal === 'function' &&
    typeof obj.FitAddon === 'function' &&
    typeof obj.WebLinksAddon === 'function' &&
    (obj.SearchAddon === undefined || typeof obj.SearchAddon === 'function')
  );
}

const _xtermChunk = createLazyChunkHandle<LazyXtermChunkModule>({
  chunkFile: 'xterm-runtime.js',
  globalName: 'CodeLabXtermRuntime',
  globalOverrideKey: '__CODELAB_XTERM_RUNTIME_URL__',
  dataAttr: 'data-codelab-xterm-runtime',
  validate: isValidXtermRuntime
});

export function registerXtermRuntime(classes: XtermRuntimeClasses | null): void {
  _cachedXtermClasses = classes;
  _xtermLoadFailed = false;
}

export function configureXtermRuntimeUrl(url: string | null): void {
  _xtermChunk.setUrl(url);
  _xtermLoadFailed = false;
}

export function getLoadedXtermRuntimeClasses(): XtermRuntimeClasses | null {
  if (_cachedXtermClasses) return _cachedXtermClasses;
  if (typeof document === 'undefined' || typeof document.createElement !== 'function') {
    return null;
  }
  const g = globalThis as unknown as { CodeLabXtermRuntime?: unknown };
  if (isValidXtermRuntime(g.CodeLabXtermRuntime)) {
    _cachedXtermClasses = g.CodeLabXtermRuntime;
    _xtermLoadFailed = false;
    return _cachedXtermClasses;
  }
  return null;
}

export function isXtermRuntimeLoaded(): boolean {
  return getLoadedXtermRuntimeClasses() !== null;
}

export function hasXtermRuntimeLoadFailed(): boolean {
  return _xtermLoadFailed;
}

/**
 * Returns the loaded `xterm-runtime` chunk module synchronously when available
 * (browser global if already fetched, or sibling `dist/chunks/xterm-runtime.js` in Node.js).
 */
export const getXtermChunkSync = _xtermChunk.getSync;

export function loadXtermRuntimeClasses(explicitUrl?: string): Promise<XtermRuntimeClasses | null> {
  if (_cachedXtermClasses) return Promise.resolve(_cachedXtermClasses);
  if (typeof document === 'undefined' || typeof document.createElement !== 'function') {
    return Promise.resolve(null);
  }
  const existing = getLoadedXtermRuntimeClasses();
  if (existing) return Promise.resolve(existing);
  return _xtermChunk.ensure(explicitUrl).then((rt) => {
    if (!rt) {
      _xtermLoadFailed = true;
    } else {
      _cachedXtermClasses = rt;
      _xtermLoadFailed = false;
    }
    return rt;
  });
}

export function canUseXtermInEnvironment(container?: unknown): boolean {
  if (typeof window === 'undefined' || typeof document === 'undefined') return false;
  if (typeof HTMLCanvasElement === 'undefined') return false;
  if (
    container !== undefined &&
    (!container || typeof (container as Element).appendChild !== 'function')
  ) {
    return false;
  }
  // Detect lightweight Node mock-DOMs that do not implement real Element layout APIs
  const probe = document.createElement('div');
  if (
    typeof probe.getBoundingClientRect !== 'function' ||
    typeof window.getComputedStyle !== 'function'
  ) {
    return false;
  }
  if (typeof navigator !== 'undefined' && /jsdom/i.test(navigator.userAgent || '')) {
    return false;
  }
  return true;
}
