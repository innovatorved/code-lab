import {
  captureCurrentScriptSrc,
  loadBrowserScriptChunk,
  loadNodeChunkAsync,
  loadNodeChunkSync,
  resolveChunkUrl
} from './chunk-loader';

export * from '../packages/core/src/index';
export * from '../packages/fs/src/index';
export * from '../packages/settings/src/index';
export * from '../packages/commands/src/index';

// Re-export only eager UI core modules in the umbrella kernel; heavy modal/tab
// dialog controllers (`SettingsDialogController`, `KeybindingsEditorController`)
// are emitted as standalone lazy chunks at `dist/chunks/settings-dialog.js` and
// `dist/chunks/keybindings-editor.js`.
export {
  type ThemeKind,
  type ThemeDefinition,
  type IThemeService,
  DARK_THEME,
  LIGHT_THEME,
  HIGH_CONTRAST_THEME,
  IThemeServiceId,
  pickContrastingFg,
  parseCustomTheme,
  ThemeService
} from '../packages/ui/src/themes';
export {
  type PanelContribution,
  type LanguageContribution,
  type PluginContributions,
  type PluginActivationContext,
  type CodeLabPluginManifest,
  type RegisteredPluginInfo,
  type IPluginRegistry,
  IPluginRegistryId,
  PluginRegistry
} from '../packages/ui/src/plugin-registry';
export {
  type ModalDialogCloseReason,
  type ModalDialogOptions,
  type ModalDialogOpenOptions,
  type ModalDialogCloseOptions,
  type InertScopeHandle,
  type ApplyInertOptions,
  type OverlayFocusCloseReason,
  type OverlayFocusOptions,
  type OverlayFocusActivateOptions,
  type OverlayFocusDeactivateOptions,
  getFocusableElements,
  applyInertToBackground,
  ModalDialogController,
  OverlayFocusController
} from '../packages/ui/src/modal-dialog';
export {
  type MenuOverlayControllerOptions,
  type MenuOverlayOpenOptions,
  type MenuOverlayCloseOptions,
  getEnabledMenuItems,
  MenuOverlayController
} from '../packages/ui/src/menu-overlay';
export {
  type ObservabilitySnapshotInput,
  scoreFuzzyFileMatch,
  rankWorkspaceFiles,
  renderObservabilityPanelHtml,
  WorkbenchErrorBoundary
} from '../packages/ui/src/observability';
export {
  type CodeLabKernelOptions,
  type CodeLabKernel,
  createCodeLabKernel
} from '../packages/ui/src/kernel';
export {
  type TablistOrientation,
  type TablistSyncOptions,
  type TablistControllerOptions,
  getVisibleTabElements,
  syncTablistAria,
  TablistController
} from '../packages/ui/src/tablist-controller';
export {
  type InlineFocusLifecycleOptions,
  type InlineFocusSnapshot,
  type InlineFocusRestoreAfterRenderOptions,
  type InlineFocusCloseOptions,
  DEFAULT_IGNORED_INLINE_FOCUS_SELECTORS,
  DEFAULT_INLINE_TOOLBAR_SELECTOR,
  InlineFocusLifecycleController
} from '../packages/ui/src/inline-focus-lifecycle';
export {
  type SplitterOrientation,
  type SplitterBounds,
  type SplitterAriaOptions,
  type SplitterControllerOptions,
  syncSplitterAria,
  SplitterController
} from '../packages/ui/src/splitter-controller';
export {
  type PanelFocusToken,
  type PanelFocusGuardOptions,
  type LiveLogControllerOptions,
  type LiveLogSyncOptions,
  type LiveLogSyncResult,
  PanelFocusGuard,
  LiveLogController
} from '../packages/ui/src/panel-accessibility';
export {
  type TreeSyncOptions,
  type TreeControllerOptions,
  getVisibleTreeItems,
  syncTreeAria,
  TreeController
} from '../packages/ui/src/tree-controller';

const _capturedModularScriptSrc = captureCurrentScriptSrc();

export interface LazySettingsDialogModule {
  SettingsDialogController: new (...args: unknown[]) => unknown;
  SETTINGS_COMPONENT_CSS?: string;
  ensureSettingsStylesInjected?: (doc?: Document) => void;
  [key: string]: unknown;
}

export interface LazyKeybindingsEditorModule {
  KeybindingsEditorController: new (...args: unknown[]) => unknown;
  KEYBINDINGS_COMPONENT_CSS?: string;
  ensureKeybindingsStylesInjected?: (doc?: Document) => void;
  isLoneModifierKey?: (...args: unknown[]) => unknown;
  formatPortableChord?: (...args: unknown[]) => unknown;
  parseKeybindingsJsonc?: (...args: unknown[]) => unknown;
  serializeKeybindingsJsonc?: (...args: unknown[]) => unknown;
  doWhenClausesOverlap?: (...args: unknown[]) => unknown;
  findKeybindingConflicts?: (...args: unknown[]) => unknown;
  buildKeybindingRows?: (...args: unknown[]) => unknown;
  filterKeybindingRows?: (...args: unknown[]) => unknown;
  applyKeybindingRebind?: (...args: unknown[]) => unknown;
  applyKeybindingUnbind?: (...args: unknown[]) => unknown;
  applyKeybindingReset?: (...args: unknown[]) => unknown;
  [key: string]: unknown;
}

export interface LazyUiDialogsModule extends LazySettingsDialogModule, LazyKeybindingsEditorModule {
  [key: string]: unknown;
}

export interface LazySqlPackModule {
  createSqlEditor: (...args: unknown[]) => unknown;
  formatSql: (...args: unknown[]) => unknown;
  tokenizeSql: (...args: unknown[]) => unknown;
  highlightSql: (...args: unknown[]) => unknown;
  escapeSqlHtml: (...args: unknown[]) => unknown;
  getDialectKeywords: (...args: unknown[]) => unknown;
  getSqlBuiltinFunctions: (...args: unknown[]) => unknown;
  extractTableAliases: (...args: unknown[]) => unknown;
  completeSql: (...args: unknown[]) => unknown;
  parseSqlEngineError: (...args: unknown[]) => unknown;
  SQL_EDITOR_CSS: string;
  ensureSqlStylesInjected: (...args: unknown[]) => unknown;
  [key: string]: unknown;
}

export interface LazySqlStudioModule {
  MAX_SQL_HISTORY_ENTRIES: number;
  formatSqlIdentifier: (...args: unknown[]) => unknown;
  buildQuickPreviewQuery: (...args: unknown[]) => unknown;
  normalizeSqlSchema: (...args: unknown[]) => unknown;
  introspectSqliteSchema: (...args: unknown[]) => unknown;
  renderSqlSchemaTreeHtml: (...args: unknown[]) => unknown;
  createSqlHistoryEntry: (...args: unknown[]) => unknown;
  appendSqlHistoryEntry: (...args: unknown[]) => unknown;
  serializeSqlHistoryForStorage: (...args: unknown[]) => unknown;
  hydrateSqlHistoryFromStorage: (...args: unknown[]) => unknown;
  renderSqlResultsDrawerHtml: (...args: unknown[]) => unknown;
  handleSqlSchemaTreeKeydown: (...args: unknown[]) => unknown;
  dispatchSqlStudioClick: (...args: unknown[]) => unknown;
  dispatchSqlStudioAction: (...args: unknown[]) => unknown;
  SQL_EDITOR_CSS: string;
  SQL_STUDIO_CSS: string;
  ensureSqlStudioStylesInjected: (doc?: Document) => void;
  [key: string]: unknown;
}

let _cachedSettingsDialog: LazySettingsDialogModule | null = null;
let _settingsDialogLoadPromise: Promise<LazySettingsDialogModule | null> | null = null;
let _settingsDialogUrl: string | null = null;

let _cachedKeybindingsEditor: LazyKeybindingsEditorModule | null = null;
let _keybindingsEditorLoadPromise: Promise<LazyKeybindingsEditorModule | null> | null = null;
let _keybindingsEditorUrl: string | null = null;

let _cachedUiDialogs: LazyUiDialogsModule | null = null;
let _uiDialogsLoadPromise: Promise<LazyUiDialogsModule | null> | null = null;
let _uiDialogsUrl: string | null = null;

function isSettingsDialogModule(value: unknown): value is LazySettingsDialogModule {
  if (!value || typeof value !== 'object') return false;
  const rec = value as Record<string, unknown>;
  return typeof rec.SettingsDialogController === 'function';
}

function unwrapSettingsDialogModule(mod: unknown): LazySettingsDialogModule | null {
  if (isSettingsDialogModule(mod)) return mod;
  if (mod && typeof mod === 'object' && 'default' in mod) {
    const def = (mod as { default?: unknown }).default;
    if (isSettingsDialogModule(def)) return def;
  }
  return null;
}

function readGlobalSettingsDialog(): LazySettingsDialogModule | null {
  if (_cachedSettingsDialog) return _cachedSettingsDialog;
  const g = globalThis as unknown as {
    CodeLabSettingsDialog?: unknown;
    CodeLabUiDialogs?: unknown;
  };
  const resolved =
    unwrapSettingsDialogModule(g.CodeLabSettingsDialog) ||
    unwrapSettingsDialogModule(g.CodeLabUiDialogs);
  if (resolved) {
    _cachedSettingsDialog = resolved;
  }
  return resolved;
}

export function setSettingsDialogChunkUrl(url: string | null): void {
  _settingsDialogUrl = typeof url === 'string' && url.trim().length > 0 ? url.trim() : null;
}

export function getSettingsDialogSync(): LazySettingsDialogModule | null {
  const existing = readGlobalSettingsDialog();
  if (existing) return existing;
  const loaded = loadNodeChunkSync<LazySettingsDialogModule>(
    'chunks/settings-dialog.js',
    unwrapSettingsDialogModule,
    readGlobalSettingsDialog
  );
  if (loaded) {
    _cachedSettingsDialog = loaded;
    const g = globalThis as unknown as { CodeLabSettingsDialog?: unknown };
    g.CodeLabSettingsDialog = loaded;
  }
  return loaded;
}

export function ensureSettingsDialog(
  explicitUrl?: string
): Promise<LazySettingsDialogModule | null> {
  const sync = getSettingsDialogSync();
  if (sync) return Promise.resolve(sync);
  if (_settingsDialogLoadPromise && !explicitUrl) {
    return _settingsDialogLoadPromise;
  }

  const run = async (): Promise<LazySettingsDialogModule | null> => {
    if (typeof document !== 'undefined' && typeof document.createElement === 'function') {
      const url = resolveChunkUrl('./chunks/settings-dialog.js', {
        explicitUrl,
        configuredUrl: _settingsDialogUrl,
        globalOverrideKey: '__CODELAB_SETTINGS_DIALOG_URL__',
        capturedScriptSrc: _capturedModularScriptSrc,
        defaultFallbackPath: '/dist/chunks/settings-dialog.js'
      });
      const loaded = await loadBrowserScriptChunk<LazySettingsDialogModule>(url, {
        dataAttr: 'data-codelab-settings-dialog',
        readGlobal: readGlobalSettingsDialog
      });
      if (loaded) {
        _cachedSettingsDialog = loaded;
        return loaded;
      }
      return null;
    }

    const nodeLoaded = await loadNodeChunkAsync<LazySettingsDialogModule>(
      'chunks/settings-dialog.js',
      unwrapSettingsDialogModule,
      readGlobalSettingsDialog
    );
    if (nodeLoaded) {
      _cachedSettingsDialog = nodeLoaded;
      const g = globalThis as unknown as { CodeLabSettingsDialog?: unknown };
      g.CodeLabSettingsDialog = nodeLoaded;
    }
    return nodeLoaded;
  };

  const promise = run().finally(() => {
    if (!explicitUrl) {
      _settingsDialogLoadPromise = null;
    }
  });
  if (!explicitUrl) {
    _settingsDialogLoadPromise = promise;
  }
  return promise;
}

function isKeybindingsEditorModule(value: unknown): value is LazyKeybindingsEditorModule {
  if (!value || typeof value !== 'object') return false;
  const rec = value as Record<string, unknown>;
  return typeof rec.KeybindingsEditorController === 'function';
}

function unwrapKeybindingsEditorModule(mod: unknown): LazyKeybindingsEditorModule | null {
  if (isKeybindingsEditorModule(mod)) return mod;
  if (mod && typeof mod === 'object' && 'default' in mod) {
    const def = (mod as { default?: unknown }).default;
    if (isKeybindingsEditorModule(def)) return def;
  }
  return null;
}

function readGlobalKeybindingsEditor(): LazyKeybindingsEditorModule | null {
  if (_cachedKeybindingsEditor) return _cachedKeybindingsEditor;
  const g = globalThis as unknown as {
    CodeLabKeybindingsEditor?: unknown;
    CodeLabUiDialogs?: unknown;
  };
  const resolved =
    unwrapKeybindingsEditorModule(g.CodeLabKeybindingsEditor) ||
    unwrapKeybindingsEditorModule(g.CodeLabUiDialogs);
  if (resolved) {
    _cachedKeybindingsEditor = resolved;
  }
  return resolved;
}

export function setKeybindingsEditorChunkUrl(url: string | null): void {
  _keybindingsEditorUrl = typeof url === 'string' && url.trim().length > 0 ? url.trim() : null;
}

export function getKeybindingsEditorSync(): LazyKeybindingsEditorModule | null {
  const existing = readGlobalKeybindingsEditor();
  if (existing) return existing;
  const loaded = loadNodeChunkSync<LazyKeybindingsEditorModule>(
    'chunks/keybindings-editor.js',
    unwrapKeybindingsEditorModule,
    readGlobalKeybindingsEditor
  );
  if (loaded) {
    _cachedKeybindingsEditor = loaded;
    const g = globalThis as unknown as { CodeLabKeybindingsEditor?: unknown };
    g.CodeLabKeybindingsEditor = loaded;
  }
  return loaded;
}

export function ensureKeybindingsEditor(
  explicitUrl?: string
): Promise<LazyKeybindingsEditorModule | null> {
  const sync = getKeybindingsEditorSync();
  if (sync) return Promise.resolve(sync);
  if (_keybindingsEditorLoadPromise && !explicitUrl) {
    return _keybindingsEditorLoadPromise;
  }

  const run = async (): Promise<LazyKeybindingsEditorModule | null> => {
    if (typeof document !== 'undefined' && typeof document.createElement === 'function') {
      const url = resolveChunkUrl('./chunks/keybindings-editor.js', {
        explicitUrl,
        configuredUrl: _keybindingsEditorUrl,
        globalOverrideKey: '__CODELAB_KEYBINDINGS_EDITOR_URL__',
        capturedScriptSrc: _capturedModularScriptSrc,
        defaultFallbackPath: '/dist/chunks/keybindings-editor.js'
      });
      const loaded = await loadBrowserScriptChunk<LazyKeybindingsEditorModule>(url, {
        dataAttr: 'data-codelab-keybindings-editor',
        readGlobal: readGlobalKeybindingsEditor
      });
      if (loaded) {
        _cachedKeybindingsEditor = loaded;
        return loaded;
      }
      return null;
    }

    const nodeLoaded = await loadNodeChunkAsync<LazyKeybindingsEditorModule>(
      'chunks/keybindings-editor.js',
      unwrapKeybindingsEditorModule,
      readGlobalKeybindingsEditor
    );
    if (nodeLoaded) {
      _cachedKeybindingsEditor = nodeLoaded;
      const g = globalThis as unknown as { CodeLabKeybindingsEditor?: unknown };
      g.CodeLabKeybindingsEditor = nodeLoaded;
    }
    return nodeLoaded;
  };

  const promise = run().finally(() => {
    if (!explicitUrl) {
      _keybindingsEditorLoadPromise = null;
    }
  });
  if (!explicitUrl) {
    _keybindingsEditorLoadPromise = promise;
  }
  return promise;
}

function isUiDialogsModule(value: unknown): value is LazyUiDialogsModule {
  if (!value || typeof value !== 'object') return false;
  const rec = value as Record<string, unknown>;
  return (
    typeof rec.SettingsDialogController === 'function' &&
    typeof rec.KeybindingsEditorController === 'function'
  );
}

function unwrapUiDialogsModule(mod: unknown): LazyUiDialogsModule | null {
  if (isUiDialogsModule(mod)) return mod;
  if (mod && typeof mod === 'object' && 'default' in mod) {
    const def = (mod as { default?: unknown }).default;
    if (isUiDialogsModule(def)) return def;
  }
  return null;
}

function mergeUiDialogs(
  settings: LazySettingsDialogModule | null,
  keybindings: LazyKeybindingsEditorModule | null
): LazyUiDialogsModule | null {
  if (!settings || !keybindings) return null;
  const merged: LazyUiDialogsModule = { ...settings, ...keybindings };
  _cachedUiDialogs = merged;
  const g = globalThis as unknown as { CodeLabUiDialogs?: unknown };
  g.CodeLabUiDialogs = merged;
  return merged;
}

function readGlobalUiDialogs(): LazyUiDialogsModule | null {
  if (_cachedUiDialogs) return _cachedUiDialogs;
  const g = globalThis as unknown as { CodeLabUiDialogs?: unknown };
  const resolved = unwrapUiDialogsModule(g.CodeLabUiDialogs);
  if (resolved) {
    _cachedUiDialogs = resolved;
    return resolved;
  }
  return mergeUiDialogs(readGlobalSettingsDialog(), readGlobalKeybindingsEditor());
}

export function setUiDialogsChunkUrl(url: string | null): void {
  _uiDialogsUrl = typeof url === 'string' && url.trim().length > 0 ? url.trim() : null;
}

export function getUiDialogsSync(): LazyUiDialogsModule | null {
  const existing = readGlobalUiDialogs();
  if (existing) return existing;
  return mergeUiDialogs(getSettingsDialogSync(), getKeybindingsEditorSync());
}

export function ensureUiDialogs(explicitUrl?: string): Promise<LazyUiDialogsModule | null> {
  const sync = getUiDialogsSync();
  if (sync) return Promise.resolve(sync);
  if (_uiDialogsLoadPromise && !explicitUrl) {
    return _uiDialogsLoadPromise;
  }

  const run = async (): Promise<LazyUiDialogsModule | null> => {
    if (
      (explicitUrl || _uiDialogsUrl) &&
      typeof document !== 'undefined' &&
      typeof document.createElement === 'function'
    ) {
      const url = resolveChunkUrl('./chunks/ui-dialogs.js', {
        explicitUrl,
        configuredUrl: _uiDialogsUrl,
        globalOverrideKey: '__CODELAB_UI_DIALOGS_URL__',
        capturedScriptSrc: _capturedModularScriptSrc,
        defaultFallbackPath: '/dist/chunks/ui-dialogs.js'
      });
      const loaded = await loadBrowserScriptChunk<LazyUiDialogsModule>(url, {
        dataAttr: 'data-codelab-ui-dialogs',
        readGlobal: readGlobalUiDialogs
      });
      if (loaded) {
        _cachedUiDialogs = loaded;
        return loaded;
      }
      return null;
    }

    const [settings, keybindings] = await Promise.all([
      ensureSettingsDialog(),
      ensureKeybindingsEditor()
    ]);
    return mergeUiDialogs(settings, keybindings);
  };

  const promise = run().finally(() => {
    if (!explicitUrl) {
      _uiDialogsLoadPromise = null;
    }
  });
  if (!explicitUrl) {
    _uiDialogsLoadPromise = promise;
  }
  return promise;
}

let _cachedSqlPack: LazySqlPackModule | null = null;
let _sqlPackLoadPromise: Promise<LazySqlPackModule | null> | null = null;
let _sqlPackUrl: string | null = null;

function isRealSqlPack(value: unknown): value is LazySqlPackModule {
  if (!value || typeof value !== 'object') return false;
  const rec = value as Record<string, unknown>;
  if (rec.__codelabSqlLazy === true) return false;
  return typeof rec.createSqlEditor === 'function' && typeof rec.formatSql === 'function';
}

function unwrapSqlPack(mod: unknown): LazySqlPackModule | null {
  if (isRealSqlPack(mod)) return mod;
  if (mod && typeof mod === 'object' && 'default' in mod) {
    const def = (mod as { default?: unknown }).default;
    if (isRealSqlPack(def)) return def;
  }
  return null;
}

function readGlobalSqlPack(): LazySqlPackModule | null {
  if (_cachedSqlPack) return _cachedSqlPack;
  const g = globalThis as unknown as {
    CodeLabSql?: unknown;
    CodeLab?: { sql?: unknown; CodeLabSql?: unknown };
  };
  const candidates = [g.CodeLabSql, g.CodeLab?.sql, g.CodeLab?.CodeLabSql];
  for (const candidate of candidates) {
    const resolved = unwrapSqlPack(candidate);
    if (resolved) {
      _cachedSqlPack = resolved;
      return resolved;
    }
  }
  return null;
}

function publishSqlPack(pack: LazySqlPackModule): void {
  _cachedSqlPack = pack;
  const g = globalThis as unknown as {
    CodeLabSql?: unknown;
    CodeLab?: Record<string, unknown>;
  };
  g.CodeLabSql = pack;
  if (g.CodeLab && typeof g.CodeLab === 'object') {
    g.CodeLab.sql = pack;
    g.CodeLab.CodeLabSql = pack;
    g.CodeLab.createSqlEditor = pack.createSqlEditor;
    g.CodeLab.formatSql = pack.formatSql;
    g.CodeLab.parseSqlEngineError = pack.parseSqlEngineError;
  }
}

export function setSqlPackChunkUrl(url: string | null): void {
  _sqlPackUrl = typeof url === 'string' && url.trim().length > 0 ? url.trim() : null;
}

export function getSqlPackSync(): LazySqlPackModule | null {
  const existing = readGlobalSqlPack();
  if (existing) return existing;
  const loaded = loadNodeChunkSync<LazySqlPackModule>(
    'code-lab-sql.umd.js',
    unwrapSqlPack,
    readGlobalSqlPack
  );
  if (loaded) {
    publishSqlPack(loaded);
  }
  return loaded;
}

export function ensureSqlPack(explicitUrl?: string): Promise<LazySqlPackModule | null> {
  const sync = getSqlPackSync();
  if (sync) return Promise.resolve(sync);
  if (_sqlPackLoadPromise && !explicitUrl) {
    return _sqlPackLoadPromise;
  }

  const run = async (): Promise<LazySqlPackModule | null> => {
    if (typeof document !== 'undefined' && typeof document.createElement === 'function') {
      const url = resolveChunkUrl('./code-lab-sql.umd.js', {
        explicitUrl,
        configuredUrl: _sqlPackUrl,
        globalOverrideKey: '__CODELAB_SQL_URL__',
        capturedScriptSrc: _capturedModularScriptSrc,
        defaultFallbackPath: '/dist/code-lab-sql.umd.js'
      });
      const loaded = await loadBrowserScriptChunk<LazySqlPackModule>(url, {
        dataAttr: 'data-codelab-sql-pack',
        readGlobal: readGlobalSqlPack
      });
      if (loaded) {
        publishSqlPack(loaded);
        return loaded;
      }
      return null;
    }

    const nodeLoaded = await loadNodeChunkAsync<LazySqlPackModule>(
      'code-lab-sql.esm.js',
      unwrapSqlPack,
      readGlobalSqlPack
    );
    if (nodeLoaded) {
      publishSqlPack(nodeLoaded);
    }
    return nodeLoaded;
  };

  const promise = run().finally(() => {
    if (!explicitUrl) {
      _sqlPackLoadPromise = null;
    }
  });
  if (!explicitUrl) {
    _sqlPackLoadPromise = promise;
  }
  return promise;
}

let _cachedSqlStudio: LazySqlStudioModule | null = null;
let _sqlStudioLoadPromise: Promise<LazySqlStudioModule | null> | null = null;
let _sqlStudioUrl: string | null = null;

function isSqlStudioModule(value: unknown): value is LazySqlStudioModule {
  if (!value || typeof value !== 'object') return false;
  const rec = value as Record<string, unknown>;
  return (
    typeof rec.renderSqlSchemaTreeHtml === 'function' &&
    typeof rec.renderSqlResultsDrawerHtml === 'function'
  );
}

function unwrapSqlStudioModule(mod: unknown): LazySqlStudioModule | null {
  if (isSqlStudioModule(mod)) return mod;
  if (mod && typeof mod === 'object' && 'default' in mod) {
    const def = (mod as { default?: unknown }).default;
    if (isSqlStudioModule(def)) return def;
  }
  return null;
}

function readGlobalSqlStudio(): LazySqlStudioModule | null {
  if (_cachedSqlStudio) return _cachedSqlStudio;
  const g = globalThis as unknown as { CodeLabSqlStudio?: unknown };
  const resolved = unwrapSqlStudioModule(g.CodeLabSqlStudio);
  if (resolved) {
    _cachedSqlStudio = resolved;
  }
  return resolved;
}

export function setSqlStudioChunkUrl(url: string | null): void {
  _sqlStudioUrl = typeof url === 'string' && url.trim().length > 0 ? url.trim() : null;
}

export function getSqlStudioPackSync(): LazySqlStudioModule | null {
  const existing = readGlobalSqlStudio();
  if (existing) return existing;
  const loaded = loadNodeChunkSync<LazySqlStudioModule>(
    'chunks/sql-studio.js',
    unwrapSqlStudioModule,
    readGlobalSqlStudio
  );
  if (loaded) {
    _cachedSqlStudio = loaded;
    const g = globalThis as unknown as { CodeLabSqlStudio?: unknown };
    g.CodeLabSqlStudio = loaded;
  }
  return loaded;
}

export function ensureSqlStudioPack(explicitUrl?: string): Promise<LazySqlStudioModule | null> {
  const sync = getSqlStudioPackSync();
  if (sync) return Promise.resolve(sync);
  if (_sqlStudioLoadPromise && !explicitUrl) {
    return _sqlStudioLoadPromise;
  }

  const run = async (): Promise<LazySqlStudioModule | null> => {
    if (typeof document !== 'undefined' && typeof document.createElement === 'function') {
      const url = resolveChunkUrl('./chunks/sql-studio.js', {
        explicitUrl,
        configuredUrl: _sqlStudioUrl,
        globalOverrideKey: '__CODELAB_SQL_STUDIO_URL__',
        capturedScriptSrc: _capturedModularScriptSrc,
        defaultFallbackPath: '/dist/chunks/sql-studio.js'
      });
      const loaded = await loadBrowserScriptChunk<LazySqlStudioModule>(url, {
        dataAttr: 'data-codelab-sql-studio',
        readGlobal: readGlobalSqlStudio
      });
      if (loaded) {
        _cachedSqlStudio = loaded;
        return loaded;
      }
      return null;
    }

    const nodeLoaded = await loadNodeChunkAsync<LazySqlStudioModule>(
      'chunks/sql-studio.js',
      unwrapSqlStudioModule,
      readGlobalSqlStudio
    );
    if (nodeLoaded) {
      _cachedSqlStudio = nodeLoaded;
      const g = globalThis as unknown as { CodeLabSqlStudio?: unknown };
      g.CodeLabSqlStudio = nodeLoaded;
    }
    return nodeLoaded;
  };

  const promise = run().finally(() => {
    if (!explicitUrl) {
      _sqlStudioLoadPromise = null;
    }
  });
  if (!explicitUrl) {
    _sqlStudioLoadPromise = promise;
  }
  return promise;
}
