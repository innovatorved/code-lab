/**
 * @innovatorved/code-lab — Lightweight Lazy Loader for `dist/chunks/scm-panel.js`
 *
 * Keeps only the chunk handle in the eager umbrella bundle. The 57 Source Control,
 * GitHub Clone, and Merge Conflict workbench methods and `src/scm.ts` live in
 * `dist/chunks/scm-panel.js` (with `dist/chunks/isogit-runtime.js` remaining lazy).
 */

import { createLazyChunkLoader, loadNodeChunkAsync, type LazyChunkLoader } from '../chunk-loader';
import { createLazyChunkHandle } from './chunk-bridge';
import type { WorkbenchMethodFn } from './web-preview-loader';

export interface LazyIsoGitRuntimeLike {
  init: (...args: unknown[]) => Promise<void>;
  add: (...args: unknown[]) => Promise<void>;
  commit: (...args: unknown[]) => Promise<string>;
  currentBranch: (...args: unknown[]) => Promise<string | void>;
  listBranches: (...args: unknown[]) => Promise<string[]>;
  log: (...args: unknown[]) => Promise<unknown[]>;
}

function isValidIsoGitRuntimeLike(candidate: unknown): candidate is LazyIsoGitRuntimeLike {
  if (!candidate || typeof candidate !== 'object') return false;
  const obj = candidate as Record<string, unknown>;
  return (
    typeof obj.init === 'function' &&
    typeof obj.add === 'function' &&
    typeof obj.commit === 'function' &&
    typeof obj.currentBranch === 'function' &&
    typeof obj.listBranches === 'function' &&
    typeof obj.log === 'function'
  );
}

function unwrapIsoGitRuntimeLike(mod: unknown): LazyIsoGitRuntimeLike | null {
  if (isValidIsoGitRuntimeLike(mod)) return mod;
  if (mod && typeof mod === 'object' && 'default' in mod) {
    const def = (mod as { default?: unknown }).default;
    if (isValidIsoGitRuntimeLike(def)) return def;
  }
  return null;
}

const _isoGitRuntimeLoader: LazyChunkLoader<LazyIsoGitRuntimeLike> =
  createLazyChunkLoader<LazyIsoGitRuntimeLike>({
    chunkFile: 'isogit-runtime.js',
    globalName: 'CodeLabIsoGitRuntime',
    globalOverrideKey: '__CODELAB_ISOGIT_RUNTIME_URL__',
    dataAttr: 'data-codelab-isogit-runtime',
    scriptPattern: /\/(?:code-lab|shell)(?:\.esm)?\.js(?:[?#]|$)/,
    validate: isValidIsoGitRuntimeLike,
    loadInNode: () =>
      loadNodeChunkAsync<LazyIsoGitRuntimeLike>(
        'chunks/isogit-runtime.js',
        unwrapIsoGitRuntimeLike,
        () => _isoGitRuntimeLoader.getLoaded()
      )
  });

export function registerIsoGitRuntimeFacade(runtime: LazyIsoGitRuntimeLike | null): void {
  _isoGitRuntimeLoader.register(runtime);
}

export function configureIsoGitRuntimeUrlFacade(url: string | null): void {
  _isoGitRuntimeLoader.configureUrl(url);
}

export function loadIsoGitRuntimeFacade(
  explicitUrl?: string
): Promise<LazyIsoGitRuntimeLike | null> {
  return _isoGitRuntimeLoader.load(explicitUrl);
}

export interface LazyScmPanelModule {
  SCM_PANEL_METHODS: Record<string, WorkbenchMethodFn>;
  CodeLabScm: Record<string, unknown>;
}

function isScmPanelModule(value: unknown): value is LazyScmPanelModule {
  if (!value || typeof value !== 'object') return false;
  const rec = value as Record<string, unknown>;
  return (
    Boolean(rec.SCM_PANEL_METHODS && typeof rec.SCM_PANEL_METHODS === 'object') &&
    Boolean(rec.CodeLabScm && typeof rec.CodeLabScm === 'object')
  );
}

const _scmPanelChunk = createLazyChunkHandle<LazyScmPanelModule>({
  chunkFile: 'scm-panel.js',
  globalName: 'CodeLabScmPanel',
  globalOverrideKey: '__CODELAB_SCM_PANEL_URL__',
  dataAttr: 'data-codelab-scm-panel',
  validate: isScmPanelModule
});

export const setScmPanelChunkUrl = _scmPanelChunk.setUrl;
export const getScmPanelChunkSync = _scmPanelChunk.getSync;
export const ensureScmPanelChunk = _scmPanelChunk.ensure;

export function isScmPanelChunkLoaded(): boolean {
  const g = globalThis as unknown as Record<string, unknown>;
  return isScmPanelModule(g.CodeLabScmPanel);
}
