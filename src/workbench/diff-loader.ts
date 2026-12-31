/**
 * @innovatorved/code-lab — Lightweight Lazy Loader for `dist/chunks/diff-editor.js`
 */

import { createLazyChunkHandle } from './chunk-bridge';

export interface LazyDiffEditorModule {
  CodeLabDiffEditorManager: new (workbench: unknown) => unknown;
  computeSimpleDiff: (oldText: string, newText: string) => unknown;
  DIFF_SIDE_BY_SIDE_STORAGE_KEY: string;
  getDiffRenderSideBySidePreference: () => boolean;
  setDiffRenderSideBySidePreference: (sideBySide: boolean) => boolean;
}

function isDiffEditorModule(value: unknown): value is LazyDiffEditorModule {
  if (!value || typeof value !== 'object') return false;
  const rec = value as Record<string, unknown>;
  return (
    typeof rec.CodeLabDiffEditorManager === 'function' &&
    typeof rec.computeSimpleDiff === 'function'
  );
}

const _diffChunk = createLazyChunkHandle<LazyDiffEditorModule>({
  chunkFile: 'diff-editor.js',
  globalName: 'CodeLabDiffEditor',
  globalOverrideKey: '__CODELAB_DIFF_EDITOR_URL__',
  dataAttr: 'data-codelab-diff-editor',
  validate: isDiffEditorModule
});

export const setDiffEditorChunkUrl = _diffChunk.setUrl;
export const getDiffEditorChunkSync = _diffChunk.getSync;
export const ensureDiffEditorChunk = _diffChunk.ensure;
