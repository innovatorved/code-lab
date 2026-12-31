/**
 * Standalone lazy runtime chunk for the inline Monaco Diff Editor & fallback unified diff.
 * Bundled to `dist/chunks/diff-editor.js` by `tools/bundle.js` and loaded on demand
 * by `src/workbench.ts`.
 */

import {
  CodeLabDiffEditorManager,
  computeSimpleDiff,
  DIFF_SIDE_BY_SIDE_STORAGE_KEY,
  getDiffRenderSideBySidePreference,
  setDiffRenderSideBySidePreference
} from '../workbench/diff-editor';

export type {
  CustomDiffOpenOptions,
  DiffComputeResult,
  DiffMonacoDisposableLike,
  DiffMonacoEditorLike,
  DiffMonacoLineChangeLike,
  DiffMonacoModifiedEditorLike,
  DiffMonacoNamespaceLike,
  DiffMonacoTextModelLike,
  DiffWorkbenchHost,
  DiffWorkbenchModelLike,
  GitDiffOpenOptions
} from '../workbench/diff-editor';

export {
  CodeLabDiffEditorManager,
  computeSimpleDiff,
  DIFF_SIDE_BY_SIDE_STORAGE_KEY,
  getDiffRenderSideBySidePreference,
  setDiffRenderSideBySidePreference
};

export default {
  CodeLabDiffEditorManager,
  computeSimpleDiff,
  DIFF_SIDE_BY_SIDE_STORAGE_KEY,
  getDiffRenderSideBySidePreference,
  setDiffRenderSideBySidePreference
};
