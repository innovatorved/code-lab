/**
 * Standalone lazy runtime chunk for Monaco Language Intelligence (themes, TS/JS config sync,
 * ATA controller, auto-close tags, cross-file navigation, and symbol extraction).
 * Bundled to `dist/chunks/intellisense.js` by `tools/bundle.js` and loaded on demand
 * by `src/workbench.ts`.
 */

import {
  attachAutoCloseTagBehavior,
  extractBarePackageSpecifiers,
  extractDocumentSymbols,
  findEnclosingSymbolAtLine,
  fromWorkspaceModelUri,
  getLanguageDisplayLabel,
  getMonacoLanguageForFile,
  getMonacoThemeName,
  initializeMonacoIntelligence,
  normalizeWorkspaceRelPath,
  parseJsoncSafe,
  registerCodeLabMonacoThemes,
  registerCrossFileEditorOpener,
  syncTsConfigToMonaco,
  toWorkspaceModelUri,
  WorkspaceAtaController
} from '../workbench/intellisense';

export type {
  CodeLabSymbolItem,
  MonacoChangeEventLike,
  MonacoEditorLike,
  MonacoNamespaceLike,
  MonacoPositionLike,
  MonacoRangeLike,
  MonacoTextModelLike,
  MonacoTsDefaultsLike,
  MonacoUriLike,
  SymbolKindName,
  WorkspaceAtaControllerOptions,
  WorkspaceFilesGetter
} from '../workbench/intellisense';

export {
  attachAutoCloseTagBehavior,
  extractBarePackageSpecifiers,
  extractDocumentSymbols,
  findEnclosingSymbolAtLine,
  fromWorkspaceModelUri,
  getLanguageDisplayLabel,
  getMonacoLanguageForFile,
  getMonacoThemeName,
  initializeMonacoIntelligence,
  normalizeWorkspaceRelPath,
  parseJsoncSafe,
  registerCodeLabMonacoThemes,
  registerCrossFileEditorOpener,
  syncTsConfigToMonaco,
  toWorkspaceModelUri,
  WorkspaceAtaController
};

export default {
  attachAutoCloseTagBehavior,
  extractBarePackageSpecifiers,
  extractDocumentSymbols,
  findEnclosingSymbolAtLine,
  fromWorkspaceModelUri,
  getLanguageDisplayLabel,
  getMonacoLanguageForFile,
  getMonacoThemeName,
  initializeMonacoIntelligence,
  normalizeWorkspaceRelPath,
  parseJsoncSafe,
  registerCodeLabMonacoThemes,
  registerCrossFileEditorOpener,
  syncTsConfigToMonaco,
  toWorkspaceModelUri,
  WorkspaceAtaController
};
