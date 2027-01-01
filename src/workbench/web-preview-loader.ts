/**
 * @innovatorved/code-lab — Lightweight Lazy Loader for `dist/chunks/web-preview.js`
 *
 * Keeps only the chunk handle in the eager umbrella bundle. The 80 Web Preview,
 * Ports, Network Inspector, and Port Toast workbench methods, `src/csp.ts`,
 * and scoped preview CSS live in `dist/chunks/web-preview.js`.
 */

import { createLazyChunkHandle } from './chunk-bridge';

export type WorkbenchMethodFn = (this: unknown, ...args: unknown[]) => unknown;

export interface LazyWebPreviewModule {
  WEB_PREVIEW_METHODS: Record<string, WorkbenchMethodFn>;
  WEB_PREVIEW_CSS: string;
  ensureWebPreviewStylesInjected: () => boolean;
  CodeLabCsp: Record<string, unknown>;
}

function isWebPreviewModule(value: unknown): value is LazyWebPreviewModule {
  if (!value || typeof value !== 'object') return false;
  const rec = value as Record<string, unknown>;
  return (
    Boolean(rec.WEB_PREVIEW_METHODS && typeof rec.WEB_PREVIEW_METHODS === 'object') &&
    typeof rec.ensureWebPreviewStylesInjected === 'function' &&
    Boolean(rec.CodeLabCsp && typeof rec.CodeLabCsp === 'object')
  );
}

const _webPreviewChunk = createLazyChunkHandle<LazyWebPreviewModule>({
  chunkFile: 'web-preview.js',
  globalName: 'CodeLabWebPreview',
  globalOverrideKey: '__CODELAB_WEB_PREVIEW_URL__',
  dataAttr: 'data-codelab-web-preview',
  validate: isWebPreviewModule
});

export const setWebPreviewChunkUrl = _webPreviewChunk.setUrl;
export const getWebPreviewChunkSync = _webPreviewChunk.getSync;
export const ensureWebPreviewChunk = _webPreviewChunk.ensure;

export function isWebPreviewChunkLoaded(): boolean {
  const g = globalThis as unknown as Record<string, unknown>;
  return isWebPreviewModule(g.CodeLabWebPreview);
}
