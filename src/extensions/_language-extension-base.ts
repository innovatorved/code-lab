import type { DiagnosticItem } from '../diagnostics';

export interface LanguageSymbolDoc {
  label: string;
  detail: string;
  documentation: string;
  insertText?: string;
}

export interface WorkspaceLanguageSymbol {
  name: string;
  kind: string;
  detail: string;
  doc?: string;
  params: string[];
  file: string;
  line: number;
  col: number;
}

export interface MonacoWordRange {
  startLineNumber: number;
  endLineNumber: number;
  startColumn: number;
  endColumn: number;
}

export type MonacoEnumRecord = Record<string, number>;

export interface MemberCompletionContext {
  fullSource: string;
  linePrefix: string;
  range: MonacoWordRange;
  CIK: MonacoEnumRecord;
  CITR: MonacoEnumRecord;
}

export interface MonacoPositionLike {
  lineNumber: number;
  column: number;
}

export interface MonacoWordInfoLike {
  word: string;
  startColumn: number;
  endColumn: number;
}

export interface MonacoModelLike {
  uri?: { path?: string };
  getWordUntilPosition: (position: MonacoPositionLike) => MonacoWordInfoLike;
  getWordAtPosition: (position: MonacoPositionLike) => MonacoWordInfoLike | null;
  getValue: () => string;
  getLineContent: (lineNumber: number) => string;
}

export interface MonacoSignatureHelpProviderConfig {
  signatureHelpTriggerCharacters: string[];
  provideSignatureHelp: (model: MonacoModelLike, position: MonacoPositionLike) => unknown;
}

export interface MonacoLanguageServiceInstance {
  languages?: {
    CompletionItemKind?: MonacoEnumRecord;
    CompletionItemInsertTextRule?: MonacoEnumRecord;
    registerCompletionItemProvider: (
      languageId: string,
      provider: {
        triggerCharacters: string[];
        provideCompletionItems: (
          model: MonacoModelLike,
          position: MonacoPositionLike
        ) => { suggestions: Array<Record<string, unknown>> };
      }
    ) => unknown;
    registerHoverProvider: (
      languageId: string,
      provider: {
        provideHover: (
          model: MonacoModelLike,
          position: MonacoPositionLike
        ) => { range: MonacoWordRange; contents: Array<{ value: string }> } | null;
      }
    ) => unknown;
    registerSignatureHelpProvider?: (
      languageId: string,
      provider: MonacoSignatureHelpProviderConfig
    ) => unknown;
    registerDefinitionProvider?: (
      languageId: string,
      provider: {
        provideDefinition: (
          model: MonacoModelLike,
          position: MonacoPositionLike
        ) => { uri: unknown; range: MonacoWordRange } | null;
      }
    ) => unknown;
  };
  Uri?: {
    file?: (path: string) => unknown;
  };
}

interface WindowWithMonacoMarkers {
  monaco?: MonacoLanguageServiceInstance & {
    MarkerSeverity: { Error: number; Warning: number };
    editor: {
      setModelMarkers: (
        model: unknown,
        owner: string,
        markers: Array<Record<string, unknown>>
      ) => void;
    };
  };
}

export interface LanguageWorkbenchHostLike {
  files?: Record<string, string>;
  enabledLanguages?: Set<string>;
  guidedConfig?: Record<string, unknown>;
  _diagnosticsStore?: {
    setFileDiagnostics?: (file: string, sourceKey: string, items: DiagnosticItem[]) => void;
    clear?: (sourceKey?: string) => void;
    add?: (item: DiagnosticItem) => void;
  } | null;
  models?: { get?: (file: string) => unknown } | null;
  activeFile?: string;
  editor?: { getModel: () => unknown } | null;
  _monacoReadyHooks?: Array<(monaco: never) => void>;
  _appendTerminalOutput?: (stream: 'stdout' | 'stderr', text: string) => void;
  setLanguage?: (lang: string) => unknown;
  _refreshToolbarAndTabs?: () => unknown;
  _renderShell?: () => unknown;
  _bindEvents?: () => unknown;
  _renderFileLists?: () => unknown;
  container?: unknown;
}

export interface MonacoLanguageServiceConfig<
  TSym extends WorkspaceLanguageSymbol = WorkspaceLanguageSymbol
> {
  languageId: string;
  displayName: string;
  defaultFilename: string;
  triggerCharacters: string[];
  builtins: Record<string, LanguageSymbolDoc>;
  collectWorkspaceSymbols: (source: string, uriPath?: string) => TSym[];
  resolveWorkspaceSymbolKind: (kind: string, CIK: MonacoEnumRecord) => number;
  provideMemberCompletions?: (
    ctx: MemberCompletionContext
  ) => Array<Record<string, unknown>> | null | undefined;
  lookupBuiltinHover?: (
    word: string,
    builtins: Record<string, LanguageSymbolDoc>
  ) => LanguageSymbolDoc | null;
  filterWorkspaceSymbol?: (sym: TSym) => boolean;
  signatureHelpProvider?: MonacoSignatureHelpProviderConfig;
  onWorkspaceFilesGetter?: (getter: () => Record<string, string>) => void;
}

export interface LanguageLintHandlerOptions<TWorkbench = LanguageWorkbenchHostLike> {
  filePattern: RegExp;
  sourceKey: string;
  analyze: (code: string, file: string, workbench: TWorkbench) => DiagnosticItem[];
}

export interface LanguageWorkbenchFilesOptions {
  files?: Record<string, string>;
  starterFiles?: Record<string, string>;
  solutionFiles?: Record<string, string>;
}

export interface LanguageExtensionPlugin<TWorkbench, TOptions, TResult = unknown> {
  (workbench: TWorkbench, runOpts?: TOptions): TResult;
  extensionName: string;
  languageId: string;
  install: LanguageExtensionPlugin<TWorkbench, TOptions, TResult>;
}

export interface LanguageExtensionFactoryConfig<
  TOptions,
  TToolchain,
  TWorkbench = never,
  TInstallResult = unknown
> {
  extensionName: string;
  languageId: string;
  createHeadlessToolchain: (options: TOptions) => TToolchain;
  install: (workbench: TWorkbench, options?: TOptions) => TInstallResult;
}

const _monacoInstancesByLanguage = new Map<string, WeakSet<object>>();

function getLanguageInstances(languageId: string): WeakSet<object> {
  let instances = _monacoInstancesByLanguage.get(languageId);
  if (!instances) {
    instances = new WeakSet<object>();
    _monacoInstancesByLanguage.set(languageId, instances);
  }
  return instances;
}

function defaultBuiltinHoverLookup(
  word: string,
  builtins: Record<string, LanguageSymbolDoc>
): LanguageSymbolDoc | null {
  return builtins[word] || null;
}

/**
 * Registers Monaco completion, hover, optional signature help, and workspace definition
 * providers for a language extension with per-language WeakSet idempotency guarding.
 */
export function registerMonacoLanguageService<
  TSym extends WorkspaceLanguageSymbol = WorkspaceLanguageSymbol
>(
  monacoInstance: unknown,
  config: MonacoLanguageServiceConfig<TSym>,
  getWorkspaceFiles?: () => Record<string, string>
): boolean {
  if (typeof getWorkspaceFiles === 'function' && config.onWorkspaceFilesGetter) {
    config.onWorkspaceFilesGetter(getWorkspaceFiles);
  }
  const monaco = monacoInstance as MonacoLanguageServiceInstance | null | undefined;
  if (!monaco || !monaco.languages) return false;

  const instances = getLanguageInstances(config.languageId);
  if (instances.has(monaco)) return true;
  instances.add(monaco);

  const symbolFilter = config.filterWorkspaceSymbol || (() => true);
  const builtinHoverLookup = config.lookupBuiltinHover || defaultBuiltinHoverLookup;

  try {
    const CIK = monaco.languages.CompletionItemKind || {};
    const CITR = monaco.languages.CompletionItemInsertTextRule || {};

    monaco.languages.registerCompletionItemProvider(config.languageId, {
      triggerCharacters: config.triggerCharacters,
      provideCompletionItems(model: MonacoModelLike, position: MonacoPositionLike) {
        const wordInfo = model.getWordUntilPosition(position);
        const range: MonacoWordRange = {
          startLineNumber: position.lineNumber,
          endLineNumber: position.lineNumber,
          startColumn: wordInfo.startColumn,
          endColumn: wordInfo.endColumn
        };
        const fullSource = typeof model.getValue === 'function' ? model.getValue() : '';
        const linePrefix =
          typeof model.getLineContent === 'function'
            ? String(model.getLineContent(position.lineNumber) || '').slice(0, position.column - 1)
            : '';

        if (config.provideMemberCompletions) {
          const memberSuggestions = config.provideMemberCompletions({
            fullSource,
            linePrefix,
            range,
            CIK,
            CITR
          });
          if (memberSuggestions !== null && memberSuggestions !== undefined) {
            return { suggestions: memberSuggestions };
          }
        }

        const seen = new Set<string>();
        const suggestions: Array<Record<string, unknown>> = Object.keys(config.builtins).map(
          (key) => {
            const item = config.builtins[key];
            seen.add(item.label);
            return {
              label: item.label,
              kind: CIK.Function ?? 1,
              detail: item.detail,
              documentation: { value: item.documentation },
              insertText: item.insertText || item.label,
              insertTextRules: CITR.InsertAsSnippet,
              range
            };
          }
        );

        const wsSyms = config.collectWorkspaceSymbols(
          fullSource,
          model.uri?.path || config.defaultFilename
        );
        for (const sym of wsSyms) {
          if (seen.has(sym.name)) continue;
          seen.add(sym.name);
          suggestions.push({
            label: sym.name,
            kind: config.resolveWorkspaceSymbolKind(sym.kind, CIK),
            detail: sym.detail,
            documentation: { value: sym.doc ?? `Defined in \`${sym.file}:${sym.line}\`` },
            insertText:
              sym.kind === 'function' ? `${sym.name}(${sym.params.length ? '$1' : ''})` : sym.name,
            insertTextRules: CITR.InsertAsSnippet,
            range
          });
        }

        return { suggestions };
      }
    });

    monaco.languages.registerHoverProvider(config.languageId, {
      provideHover(model: MonacoModelLike, position: MonacoPositionLike) {
        const word = model.getWordAtPosition(position);
        if (!word) return null;

        const item = builtinHoverLookup(word.word, config.builtins);
        if (item) {
          return {
            range: {
              startLineNumber: position.lineNumber,
              endLineNumber: position.lineNumber,
              startColumn: word.startColumn,
              endColumn: word.endColumn
            },
            contents: [
              { value: `**${item.label}** — \`${item.detail}\`` },
              { value: item.documentation }
            ]
          };
        }

        const wsSyms = config.collectWorkspaceSymbols(
          model.getValue?.() || '',
          model.uri?.path || config.defaultFilename
        );
        const wsHit = wsSyms.find((s) => s.name === word.word && symbolFilter(s));
        if (wsHit) {
          return {
            range: {
              startLineNumber: position.lineNumber,
              endLineNumber: position.lineNumber,
              startColumn: word.startColumn,
              endColumn: word.endColumn
            },
            contents: [
              { value: `\`\`\`${config.languageId}\n${wsHit.detail}\n\`\`\`` },
              { value: wsHit.doc ?? `Defined in \`${wsHit.file}:${wsHit.line}\`` }
            ]
          };
        }
        return null;
      }
    });

    if (
      config.signatureHelpProvider &&
      typeof monaco.languages.registerSignatureHelpProvider === 'function'
    ) {
      monaco.languages.registerSignatureHelpProvider(
        config.languageId,
        config.signatureHelpProvider
      );
    }

    if (typeof monaco.languages.registerDefinitionProvider === 'function' && monaco.Uri) {
      monaco.languages.registerDefinitionProvider(config.languageId, {
        provideDefinition(model: MonacoModelLike, position: MonacoPositionLike) {
          const word = model.getWordAtPosition(position);
          if (!word) return null;
          const wsSyms = config.collectWorkspaceSymbols(
            model.getValue?.() || '',
            model.uri?.path || config.defaultFilename
          );
          const hit = wsSyms.find((s) => s.name === word.word && symbolFilter(s));
          if (!hit) return null;
          const uri =
            typeof monaco.Uri?.file === 'function'
              ? monaco.Uri.file('/workspace/' + hit.file.replace(/^\/+/, ''))
              : model.uri;
          return {
            uri,
            range: {
              startLineNumber: hit.line,
              startColumn: hit.col,
              endLineNumber: hit.line,
              endColumn: hit.col + hit.name.length
            }
          };
        }
      });
    }

    return true;
  } catch (err) {
    if (typeof console !== 'undefined' && console.warn) {
      console.warn(`[${config.displayName} Monaco Intelligence Error]:`, err);
    }
    return false;
  }
}

/**
 * Builds a synchronous static lint handler that dispatches diagnostics to
 * `workbench._diagnosticsStore` and mirrors them onto Monaco model markers.
 */
export function createLanguageLintHandler<TWorkbench extends LanguageWorkbenchHostLike>(
  workbench: TWorkbench,
  options: LanguageLintHandlerOptions<TWorkbench>
): (file: string, code: string) => void {
  return (file: string, code: string) => {
    if (!file || !options.filePattern.test(file)) return;
    const diags = options.analyze(String(code ?? ''), file, workbench);
    const store = workbench ? workbench._diagnosticsStore : null;
    if (store && typeof store.setFileDiagnostics === 'function') {
      store.setFileDiagnostics(file, options.sourceKey, diags);
    } else if (store && typeof store.clear === 'function' && typeof store.add === 'function') {
      store.clear(options.sourceKey);
      for (const d of diags) {
        store.add(d);
      }
    }
    const winMonaco =
      typeof window !== 'undefined' ? (window as unknown as WindowWithMonacoMarkers).monaco : null;
    if (winMonaco) {
      const model =
        (workbench.models &&
          typeof workbench.models.get === 'function' &&
          workbench.models.get(file)) ||
        (workbench.activeFile === file && workbench.editor ? workbench.editor.getModel() : null);
      if (model) {
        const markers = diags.map((d) => ({
          startLineNumber: d.line,
          startColumn: d.col || 1,
          endLineNumber: d.endLine || d.line,
          endColumn: d.endCol || (d.col || 1) + 20,
          message: d.message,
          severity:
            d.severity === 'error'
              ? winMonaco.MarkerSeverity.Error
              : winMonaco.MarkerSeverity.Warning
        }));
        winMonaco.editor.setModelMarkers(model, options.sourceKey, markers);
      }
    }
  };
}

/**
 * Registers a Monaco language service immediately (if `window.monaco` is ready)
 * and queues it on `workbench._monacoReadyHooks` for async Monaco loads.
 */
export function attachMonacoLanguageService<TMonaco = unknown>(
  workbench: LanguageWorkbenchHostLike,
  registerFn: (monacoInstance: TMonaco, getWorkspaceFiles?: () => Record<string, string>) => boolean
): void {
  const getWsFiles = () => (workbench && workbench.files ? workbench.files : {});
  const winMonaco =
    typeof window !== 'undefined' ? (window as unknown as WindowWithMonacoMarkers).monaco : null;
  if (winMonaco) {
    registerFn(winMonaco as unknown as TMonaco, getWsFiles);
  }
  if (!Array.isArray(workbench._monacoReadyHooks)) {
    workbench._monacoReadyHooks = [];
  }
  workbench._monacoReadyHooks.push((monaco: TMonaco) => {
    registerFn(monaco, getWsFiles);
  });
}

/**
 * Adds `languageId` to `workbench.enabledLanguages`, initializing the Set with `['js', languageId]`
 * if not already present.
 */
export function registerWorkbenchLanguage(
  workbench: LanguageWorkbenchHostLike,
  languageId: string
): void {
  if (!workbench.enabledLanguages || !(workbench.enabledLanguages instanceof Set)) {
    workbench.enabledLanguages = new Set(['js', languageId]);
  } else {
    workbench.enabledLanguages.add(languageId);
  }
}

/**
 * Merges language-scoped `files`, `starterFiles`, and `solutionFiles` onto the workbench
 * and its `guidedConfig` using the given language key prefix (`'cpp'` or `'py'`).
 */
export function mergeLanguageWorkbenchFiles(
  workbench: LanguageWorkbenchHostLike,
  keyPrefix: string,
  options: LanguageWorkbenchFilesOptions
): void {
  const wbRecord = workbench as unknown as Record<string, unknown>;
  const filesKey = `${keyPrefix}Files`;
  const starterKey = `${keyPrefix}StarterFiles`;
  const solutionKey = `${keyPrefix}SolutionFiles`;

  if (options.files && typeof options.files === 'object') {
    wbRecord[filesKey] = {
      ...((wbRecord[filesKey] as Record<string, string> | undefined) || {}),
      ...options.files
    };
    if (workbench.guidedConfig) {
      workbench.guidedConfig[filesKey] = {
        ...((workbench.guidedConfig[filesKey] as Record<string, string> | undefined) || {}),
        ...options.files
      };
    }
  }
  if (options.starterFiles && typeof options.starterFiles === 'object') {
    if (!workbench.guidedConfig) workbench.guidedConfig = {};
    workbench.guidedConfig[starterKey] = {
      ...((workbench.guidedConfig[starterKey] as Record<string, string> | undefined) || {}),
      ...options.starterFiles
    };
  }
  if (options.solutionFiles && typeof options.solutionFiles === 'object') {
    if (!workbench.guidedConfig) workbench.guidedConfig = {};
    workbench.guidedConfig[solutionKey] = {
      ...((workbench.guidedConfig[solutionKey] as Record<string, string> | undefined) || {}),
      ...options.solutionFiles
    };
  }
}

/**
 * Triggers optional toolchain preloading and logs preload warnings to the workbench terminal.
 */
export function preloadToolchainWithWarning(
  workbench: LanguageWorkbenchHostLike,
  toolchain: { ensureLoaded: () => Promise<unknown> },
  options: { preload?: boolean },
  displayName: string
): void {
  if (options.preload) {
    toolchain.ensureLoaded().catch((err: unknown) => {
      if (typeof workbench._appendTerminalOutput === 'function') {
        const msg = err instanceof Error ? err.message : String(err);
        workbench._appendTerminalOutput(
          'stderr',
          `[${displayName} Toolchain preload warning]: ${msg}\n`
        );
      }
    });
  }
}

/**
 * Activates the language or refreshes workbench toolbar/tabs/shell after extension installation.
 */
export function finalizeWorkbenchLanguageInstall(
  workbench: LanguageWorkbenchHostLike,
  languageId: string,
  options: { activate?: boolean }
): void {
  if (options.activate && typeof workbench.setLanguage === 'function') {
    workbench.setLanguage(languageId);
  } else if (typeof workbench._refreshToolbarAndTabs === 'function') {
    workbench._refreshToolbarAndTabs();
  } else if (typeof workbench._renderShell === 'function' && workbench.container) {
    workbench._renderShell();
    if (typeof workbench._bindEvents === 'function') workbench._bindEvents();
    if (typeof workbench._renderFileLists === 'function') workbench._renderFileLists();
  }
}

/**
 * Creates a 3-mode extension factory supporting:
 * 1. Headless toolchain mode (`workbenchOrOptions === null`)
 * 2. Plugin factory mode (`undefined` or options object) with `extensionName`, `languageId`, and `install`
 * 3. Direct workbench installation mode
 */
export function createLanguageExtensionFactory<
  TOptions,
  TToolchain,
  TWorkbench = never,
  TInstallResult = unknown
>(
  config: LanguageExtensionFactoryConfig<TOptions, TToolchain, TWorkbench, TInstallResult>
): (
  workbenchOrOptions?: unknown,
  maybeOptions?: TOptions
) => TInstallResult | TToolchain | LanguageExtensionPlugin<TWorkbench, TOptions, TInstallResult> {
  return (workbenchOrOptions?: unknown, maybeOptions?: TOptions) => {
    if (workbenchOrOptions === null) {
      return config.createHeadlessToolchain((maybeOptions || {}) as TOptions);
    }
    if (
      workbenchOrOptions === undefined ||
      (typeof workbenchOrOptions === 'object' &&
        !('enabledLanguages' in workbenchOrOptions) &&
        !('container' in workbenchOrOptions) &&
        !('_renderShell' in workbenchOrOptions))
    ) {
      const opts = (workbenchOrOptions || {}) as TOptions;
      const pluginFn = (wb: TWorkbench, runOpts?: TOptions): TInstallResult => {
        return config.install(wb, { ...opts, ...(runOpts || {}) } as TOptions);
      };
      const plugin = pluginFn as LanguageExtensionPlugin<TWorkbench, TOptions, TInstallResult>;
      plugin.extensionName = config.extensionName;
      plugin.languageId = config.languageId;
      plugin.install = plugin;
      return plugin;
    }
    return config.install(workbenchOrOptions as TWorkbench, maybeOptions);
  };
}
