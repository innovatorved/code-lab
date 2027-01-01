/**
 * @innovatorved/code-lab — Lightweight Eager Language Metadata & IntelliSense Chunk Loader
 *
 * Keeps only tiny pure metadata helpers (`getMonacoLanguageForFile`,
 * `getLanguageDisplayLabel`, `getMonacoThemeName`, `normalizeWorkspaceRelPath`,
 * `toWorkspaceModelUri`) and the chunk loader in the eager umbrella bundle.
 * Heavy IntelliSense (themes, ATA, TS/JSON/CSS/HTML/SQL providers, symbol extraction)
 * lives in `dist/chunks/intellisense.js`.
 */

import { createLazyChunkHandle } from './chunk-bridge';

export interface MonacoUriLike {
  path?: string;
  toString?: () => string;
}

export interface MonacoPositionLike {
  lineNumber: number;
  column: number;
}

export interface MonacoRangeLike {
  startLineNumber: number;
  startColumn: number;
  endLineNumber: number;
  endColumn: number;
}

export interface MonacoTextModelLike {
  uri?: MonacoUriLike | string;
  getLineCount?: () => number;
  getLineContent: (lineNumber: number) => string;
  getValue?: () => string;
  getLanguageId?: () => string;
  getWordUntilPosition: (pos: MonacoPositionLike) => {
    word: string;
    startColumn: number;
    endColumn: number;
  };
  getWordAtPosition: (
    pos: MonacoPositionLike
  ) => { word: string; startColumn: number; endColumn: number } | null;
}

export interface MonacoChangeEventLike {
  changes?: Array<{ text: string; range: MonacoRangeLike }>;
}

export interface MonacoEditorLike {
  onDidChangeModelContent?: (
    cb: (event: MonacoChangeEventLike) => void
  ) => { dispose: () => void } | undefined;
  getModel?: () => MonacoTextModelLike | null;
  executeEdits: (
    source: string,
    edits: Array<{ range: MonacoRangeLike; text: string; forceMoveMarkers?: boolean }>
  ) => void;
  setPosition: (pos: MonacoPositionLike) => void;
}

export interface MonacoTsDefaultsLike {
  setCompilerOptions?: (opts: Record<string, unknown>) => void;
  setEagerModelSync?: (value: boolean) => void;
  setDiagnosticsOptions?: (opts: Record<string, unknown>) => void;
  addExtraLib?: (content: string, filePath?: string) => { dispose?: () => void } | undefined;
}

export interface MonacoNamespaceLike {
  Uri?: {
    file?: (path: string) => MonacoUriLike;
    parse?: (uri: string) => MonacoUriLike;
  };
  Range?: new (
    startLine: number,
    startCol: number,
    endLine: number,
    endCol: number
  ) => MonacoRangeLike;
  editor?: {
    defineTheme?: (name: string, data: Record<string, unknown>) => void;
    registerEditorOpener?: (opener: {
      openCodeEditor: (
        source: unknown,
        resource: MonacoUriLike | string,
        selectionOrPosition?: Partial<MonacoRangeLike & MonacoPositionLike>
      ) => boolean;
    }) => { dispose: () => void };
  };
  languages?: {
    CompletionItemKind?: Record<string, number>;
    CompletionItemInsertTextRule?: Record<string, number>;
    registerCompletionItemProvider?: (
      lang: string,
      provider: {
        triggerCharacters?: string[];
        provideCompletionItems: (
          model: MonacoTextModelLike,
          position: MonacoPositionLike
        ) => { suggestions: Array<Record<string, unknown>> };
      }
    ) => { dispose: () => void };
    registerHoverProvider?: (
      lang: string,
      provider: {
        provideHover: (
          model: MonacoTextModelLike,
          position: MonacoPositionLike
        ) => Record<string, unknown> | null;
      }
    ) => { dispose: () => void };
    typescript?: {
      ScriptTarget?: Record<string, number>;
      ModuleKind?: Record<string, number>;
      ModuleResolutionKind?: Record<string, number>;
      JsxEmit?: Record<string, number>;
      typescriptDefaults?: MonacoTsDefaultsLike;
      javascriptDefaults?: MonacoTsDefaultsLike;
    };
    json?: {
      jsonDefaults?: {
        setDiagnosticsOptions?: (opts: Record<string, unknown>) => void;
      };
    };
  };
}

export interface LazyIntellisenseModule {
  registerCodeLabMonacoThemes?: (monaco: MonacoNamespaceLike | null | undefined) => boolean;
  initializeMonacoIntelligence?: (
    monaco: MonacoNamespaceLike | null | undefined,
    getFiles: () => Record<string, string>
  ) => void;
  syncTsConfigToMonaco?: (
    monaco: MonacoNamespaceLike | null | undefined,
    files: Record<string, string>,
    workspacePrefix?: string
  ) => void;
  WorkspaceAtaController?: new (monaco: MonacoNamespaceLike, options?: unknown) => unknown;
  registerCrossFileEditorOpener?: (
    monaco: MonacoNamespaceLike | null | undefined,
    openHandler: (relPath: string, line: number, column: number) => boolean,
    workspacePrefix?: string
  ) => { dispose: () => void } | null;
  attachAutoCloseTagBehavior?: (
    monaco: MonacoNamespaceLike | null | undefined,
    editor: MonacoEditorLike | null | undefined
  ) => { dispose: () => void } | null;
  extractDocumentSymbols?: (filePath: string, content: string) => unknown[];
  findEnclosingSymbolAtLine?: (symbols: unknown[], line: number) => unknown;
  fromWorkspaceModelUri?: (
    uri: MonacoUriLike | string | null | undefined,
    workspacePrefix?: string
  ) => string | null;
  parseJsoncSafe?: (raw: string) => Record<string, unknown> | null;
  extractBarePackageSpecifiers?: (files: Record<string, string>) => string[];
}

function isIntellisenseModule(value: unknown): value is LazyIntellisenseModule {
  if (!value || typeof value !== 'object') return false;
  const rec = value as Record<string, unknown>;
  return (
    typeof rec.initializeMonacoIntelligence === 'function' &&
    typeof rec.extractDocumentSymbols === 'function'
  );
}

const _intellisenseChunk = createLazyChunkHandle<LazyIntellisenseModule>({
  chunkFile: 'intellisense.js',
  globalName: 'CodeLabIntellisense',
  globalOverrideKey: '__CODELAB_INTELLISENSE_URL__',
  dataAttr: 'data-codelab-intellisense',
  validate: isIntellisenseModule
});

export const setIntellisenseChunkUrl = _intellisenseChunk.setUrl;
export const getIntellisenseChunkSync = _intellisenseChunk.getSync;
export const ensureIntellisenseChunk = _intellisenseChunk.ensure;

/**
 * Registers Charcoal Ink (Dark), Warm Paper (Light), and High Contrast themes on Monaco.
 */
export function registerCodeLabMonacoThemes(
  monaco: MonacoNamespaceLike | null | undefined
): boolean {
  if (!monaco || !monaco.editor || typeof monaco.editor.defineTheme !== 'function') {
    return false;
  }
  try {
    monaco.editor.defineTheme('codelab-dark-modern', {
      base: 'vs-dark',
      inherit: true,
      rules: [
        { token: 'comment', foreground: '8E8E98', fontStyle: 'italic' },
        { token: 'keyword', foreground: 'C084FC' },
        { token: 'keyword.control', foreground: 'C084FC' },
        { token: 'keyword.operator', foreground: 'A1A1AA' },
        { token: 'storage', foreground: 'C084FC' },
        { token: 'type', foreground: '2DD4BF' },
        { token: 'type.identifier', foreground: '2DD4BF' },
        { token: 'class', foreground: '2DD4BF' },
        { token: 'interface', foreground: '2DD4BF' },
        { token: 'function', foreground: 'FCD34D' },
        { token: 'identifier.function', foreground: 'FCD34D' },
        { token: 'variable', foreground: 'E4E4E7' },
        { token: 'variable.predefined', foreground: '2DD4BF' },
        { token: 'constant', foreground: 'FB923C' },
        { token: 'string', foreground: '86EFAC' },
        { token: 'string.key.json', foreground: 'E4E4E7' },
        { token: 'string.value.json', foreground: '86EFAC' },
        { token: 'number', foreground: 'FB923C' },
        { token: 'regexp', foreground: 'FB923C' },
        { token: 'tag', foreground: 'C084FC' },
        { token: 'attribute.name', foreground: 'FCD34D' },
        { token: 'attribute.value', foreground: '86EFAC' },
        { token: 'delimiter', foreground: 'A1A1AA' }
      ],
      colors: {
        'editor.background': '#0f0f10',
        'editor.foreground': '#f4f4f5',
        'editorLineNumber.foreground': '#8e8e97',
        'editorLineNumber.dimmedForeground': '#808089',
        'editorLineNumber.activeForeground': '#f4f4f5',
        'editorCursor.foreground': '#f4f4f5',
        'editor.selectionBackground': '#28282b',
        'editor.inactiveSelectionBackground': '#1f1f22',
        'editor.lineHighlightBackground': '#18181a99',
        'editor.lineHighlightBorder': '#00000000',
        'editorGutter.background': '#0f0f10',
        'editorGutter.modifiedBackground': '#fbbf24',
        'editorGutter.addedBackground': '#34d399',
        'editorGutter.deletedBackground': '#f87171',
        'editorWidget.background': '#18181a',
        'editorWidget.border': '#686870',
        'editorSuggestWidget.background': '#18181a',
        'editorSuggestWidget.border': '#686870',
        'editorSuggestWidget.selectedBackground': '#28282b',
        'editorSuggestWidget.highlightForeground': '#ffffff',
        'editorHoverWidget.background': '#18181a',
        'editorHoverWidget.border': '#686870',
        'editorIndentGuide.background1': '#1d1d20',
        'editorIndentGuide.activeBackground1': '#3a3a3e',
        'editorBracketMatch.background': '#28282b80',
        'editorBracketMatch.border': '#a1a1aa',
        focusBorder: '#a1a1aa',
        'scrollbarSlider.background': '#3a3a3e66',
        'scrollbarSlider.hoverBackground': '#52525b99',
        'scrollbarSlider.activeBackground': '#71717acc',
        'diffEditor.insertedTextBackground': '#10b9811c',
        'diffEditor.removedTextBackground': '#ef44441c'
      }
    });

    monaco.editor.defineTheme('codelab-light-modern', {
      base: 'vs',
      inherit: true,
      rules: [
        { token: 'comment', foreground: '5E5E5E', fontStyle: 'italic' },
        { token: 'keyword', foreground: '7E22CE' },
        { token: 'keyword.control', foreground: '7E22CE' },
        { token: 'keyword.operator', foreground: '5C5C5C' },
        { token: 'storage', foreground: '7E22CE' },
        { token: 'type', foreground: '0F766E' },
        { token: 'type.identifier', foreground: '0F766E' },
        { token: 'class', foreground: '0F766E' },
        { token: 'interface', foreground: '0F766E' },
        { token: 'function', foreground: '854D0E' },
        { token: 'identifier.function', foreground: '854D0E' },
        { token: 'variable', foreground: '171717' },
        { token: 'variable.predefined', foreground: '0F766E' },
        { token: 'constant', foreground: 'C2410C' },
        { token: 'string', foreground: '0F6B32' },
        { token: 'string.key.json', foreground: '171717' },
        { token: 'string.value.json', foreground: '0F6B32' },
        { token: 'number', foreground: 'C2410C' },
        { token: 'regexp', foreground: 'C2410C' },
        { token: 'tag', foreground: '7E22CE' },
        { token: 'attribute.name', foreground: '854D0E' },
        { token: 'attribute.value', foreground: '0F6B32' },
        { token: 'delimiter', foreground: '5C5C5C' }
      ],
      colors: {
        'editor.background': '#ffffff',
        'editor.foreground': '#171717',
        'editorLineNumber.foreground': '#666666',
        'editorLineNumber.dimmedForeground': '#6e6e6e',
        'editorLineNumber.activeForeground': '#171717',
        'editorCursor.foreground': '#171717',
        'editor.selectionBackground': '#dde3ea',
        'editor.inactiveSelectionBackground': '#f0f0f0',
        'editor.lineHighlightBackground': '#f7f7f7',
        'editor.lineHighlightBorder': '#00000000',
        'editorGutter.background': '#ffffff',
        'editorGutter.modifiedBackground': '#9a3b04',
        'editorGutter.addedBackground': '#067647',
        'editorGutter.deletedBackground': '#b42318',
        'editorWidget.background': '#ffffff',
        'editorWidget.border': '#8a8a8a',
        'editorSuggestWidget.background': '#ffffff',
        'editorSuggestWidget.border': '#8a8a8a',
        'editorSuggestWidget.selectedBackground': '#e6e6e6',
        'editorSuggestWidget.highlightForeground': '#171717',
        'editorHoverWidget.background': '#ffffff',
        'editorHoverWidget.border': '#8a8a8a',
        'editorIndentGuide.background1': '#ededed',
        'editorIndentGuide.activeBackground1': '#d4d4d4',
        'editorBracketMatch.background': '#e6e6e6',
        'editorBracketMatch.border': '#404040',
        focusBorder: '#404040',
        'scrollbarSlider.background': '#d4d4d480',
        'scrollbarSlider.hoverBackground': '#a3a3a399',
        'scrollbarSlider.activeBackground': '#6b6b6bb3',
        'diffEditor.insertedTextBackground': '#0676471a',
        'diffEditor.removedTextBackground': '#b423181a'
      }
    });

    monaco.editor.defineTheme('codelab-hc-black', {
      base: 'hc-black',
      inherit: true,
      rules: [],
      colors: {
        'editor.background': '#000000',
        'editor.foreground': '#ffffff',
        'editor.selectionBackground': '#3f3f46',
        contrastBorder: '#ffffff'
      }
    });
    return true;
  } catch (err) {
    void err;
    return false;
  }
}

export function getMonacoThemeName(
  resolvedTheme: string,
  monaco?: MonacoNamespaceLike | null
): string {
  const hasCustomThemes = monaco ? registerCodeLabMonacoThemes(monaco) : false;
  if (resolvedTheme === 'light') {
    return hasCustomThemes ? 'codelab-light-modern' : 'vs';
  }
  if (resolvedTheme === 'high-contrast') {
    return hasCustomThemes ? 'codelab-hc-black' : 'hc-black';
  }
  return hasCustomThemes ? 'codelab-dark-modern' : 'vs-dark';
}

const INTELLISENSE_LANGUAGE_IDS = new Set([
  'typescript',
  'javascript',
  'json',
  'html',
  'css',
  'scss',
  'less',
  'sql'
]);

/**
 * Returns true when a file benefits from loading `dist/chunks/intellisense.js`
 * (JS, TS, JSON, HTML, CSS/SCSS/Less, or SQL).
 */
export function isIntellisenseLanguageFile(filePath: string, fallbackLang = ''): boolean {
  const raw = String(filePath || '').trim();
  if (!raw || raw === '__welcome__' || raw === '__settings__') return false;
  const lower = (raw.split('/').pop() || raw).toLowerCase();
  if (lower === 'tsconfig.json' || lower === 'jsconfig.json' || lower === 'package.json') {
    return true;
  }
  const dotIdx = lower.lastIndexOf('.');
  const ext = dotIdx >= 0 ? lower.slice(dotIdx) : '';
  const mapped = EXT_LANG_MAP[ext] || (fallbackLang ? FALLBACK_LANG_MAP[fallbackLang] : '');
  return Boolean(mapped && INTELLISENSE_LANGUAGE_IDS.has(mapped));
}

const EXT_LANG_MAP: Record<string, string> = {
  '.ts': 'typescript',
  '.tsx': 'typescript',
  '.mts': 'typescript',
  '.cts': 'typescript',
  '.js': 'javascript',
  '.jsx': 'javascript',
  '.mjs': 'javascript',
  '.cjs': 'javascript',
  '.json': 'json',
  '.jsonc': 'json',
  '.prettierrc': 'json',
  '.eslintrc': 'json',
  '.css': 'css',
  '.scss': 'scss',
  '.less': 'less',
  '.html': 'html',
  '.htm': 'html',
  '.md': 'markdown',
  '.mdx': 'markdown',
  '.markdown': 'markdown',
  '.py': 'python',
  '.pyw': 'python',
  '.cpp': 'cpp',
  '.cc': 'cpp',
  '.cxx': 'cpp',
  '.c': 'cpp',
  '.h': 'cpp',
  '.hpp': 'cpp',
  '.hxx': 'cpp',
  '.sql': 'sql',
  '.sh': 'shell',
  '.bash': 'shell',
  '.zsh': 'shell',
  '.yml': 'yaml',
  '.yaml': 'yaml',
  '.xml': 'xml',
  '.svg': 'xml',
  '.toml': 'ini',
  '.ini': 'ini',
  '.conf': 'ini',
  '.txt': 'plaintext',
  '.log': 'plaintext'
};

const FALLBACK_LANG_MAP: Record<string, string> = {
  ts: 'typescript',
  py: 'python',
  cpp: 'cpp',
  sql: 'sql'
};

/**
 * Maps a workspace filename to its exact Monaco language ID.
 */
export function getMonacoLanguageForFile(filePath: string, fallbackLang = 'javascript'): string {
  const raw = String(filePath || '').trim();
  if (!raw || raw === '__welcome__') return 'markdown';
  const lower = (raw.split('/').pop() || raw).toLowerCase();

  if (lower === 'dockerfile' || lower.startsWith('dockerfile.')) return 'dockerfile';
  if (lower === 'makefile' || lower === 'gnumakefile') return 'makefile';
  if (lower === '.gitignore' || lower === '.npmrc' || lower.startsWith('.env')) return 'ini';

  const dotIdx = lower.lastIndexOf('.');
  const ext = dotIdx >= 0 ? lower.slice(dotIdx) : '';
  return EXT_LANG_MAP[ext] || FALLBACK_LANG_MAP[fallbackLang] || 'javascript';
}

export interface MonacoLanguageEntry {
  readonly id: string;
  readonly label: string;
  readonly aliases?: readonly string[];
}

export const MONACO_LANGUAGE_LABELS: Readonly<Record<string, string>> = {
  typescript: 'TypeScript',
  javascript: 'JavaScript',
  json: 'JSON',
  css: 'CSS',
  scss: 'SCSS',
  less: 'Less',
  html: 'HTML',
  markdown: 'Markdown',
  python: 'Python',
  cpp: 'C++',
  sql: 'SQL',
  shell: 'Shell Script',
  yaml: 'YAML',
  xml: 'XML',
  ini: 'Properties',
  dockerfile: 'Dockerfile',
  makefile: 'Makefile',
  plaintext: 'Plain Text'
};

export const SUPPORTED_MONACO_LANGUAGES: readonly MonacoLanguageEntry[] = [
  { id: 'plaintext', label: 'Plain Text', aliases: ['text', 'txt'] },
  { id: 'javascript', label: 'JavaScript', aliases: ['js', 'jsx', 'mjs', 'cjs'] },
  { id: 'typescript', label: 'TypeScript', aliases: ['ts', 'tsx', 'mts', 'cts'] },
  { id: 'json', label: 'JSON', aliases: ['jsonc'] },
  { id: 'html', label: 'HTML', aliases: ['htm'] },
  { id: 'css', label: 'CSS' },
  { id: 'scss', label: 'SCSS' },
  { id: 'less', label: 'Less' },
  { id: 'markdown', label: 'Markdown', aliases: ['md', 'mdx'] },
  { id: 'python', label: 'Python', aliases: ['py'] },
  { id: 'cpp', label: 'C++', aliases: ['c', 'cc', 'cxx', 'h', 'hpp'] },
  { id: 'sql', label: 'SQL', aliases: ['postgres', 'sqlite'] },
  { id: 'shell', label: 'Shell Script', aliases: ['sh', 'bash', 'zsh'] },
  { id: 'yaml', label: 'YAML', aliases: ['yml'] },
  { id: 'xml', label: 'XML', aliases: ['svg'] },
  { id: 'ini', label: 'Properties', aliases: ['ini', 'toml', 'conf'] },
  { id: 'dockerfile', label: 'Dockerfile', aliases: ['docker'] },
  { id: 'makefile', label: 'Makefile', aliases: ['make'] }
];

export function getLanguageDisplayLabelById(langId: string): string {
  const key = String(langId || '')
    .trim()
    .toLowerCase();
  if (!key) return 'Plain Text';
  if (MONACO_LANGUAGE_LABELS[key]) return MONACO_LANGUAGE_LABELS[key];
  return key.charAt(0).toUpperCase() + key.slice(1);
}

/**
 * Human-readable VS Code Status Bar language mode label.
 */
export function getLanguageDisplayLabel(filePath: string, fallbackLang = 'js'): string {
  const raw = String(filePath || '').trim();
  if (!raw || raw === '__welcome__') return 'Welcome';
  const lower = (raw.split('/').pop() || raw).toLowerCase();
  if (lower.endsWith('.tsx')) return 'TypeScript JSX';
  if (lower.endsWith('.jsx')) return 'JavaScript JSX';
  if (lower.endsWith('.jsonc') || lower === 'tsconfig.json' || lower === 'jsconfig.json')
    return 'JSON with Comments';
  const langId = getMonacoLanguageForFile(raw, fallbackLang);
  return MONACO_LANGUAGE_LABELS[langId] || 'Plain Text';
}

export function normalizeWorkspaceRelPath(filePath: string): string {
  let clean = String(filePath || '')
    .replace(/\\/g, '/')
    .trim();
  const wsMatch = clean.match(/^(?:file:\/\/)?\/workspace(?:-[^/]+)?\/(.*)$/);
  if (wsMatch) {
    clean = wsMatch[1];
  } else if (clean.startsWith('file:///')) {
    clean = clean.slice('file:///'.length);
  }
  return clean.replace(/^\/+/, '');
}

/**
 * Builds a canonical `file:///workspace[-instance]/<relPath>` Monaco Uri so multi-file TS/JS imports resolve cleanly.
 */
export function toWorkspaceModelUri(
  monaco: MonacoNamespaceLike | null | undefined,
  filePath: string,
  workspacePrefix = '/workspace'
): MonacoUriLike | undefined {
  const clean = normalizeWorkspaceRelPath(filePath);
  const normPrefix = (
    '/' + String(workspacePrefix || '/workspace').replace(/^\/+|\/+$/g, '')
  ).replace(/\/+$/, '');
  if (!monaco || !monaco.Uri) return undefined;
  if (typeof monaco.Uri.file === 'function') {
    return monaco.Uri.file(`${normPrefix}/${clean}`);
  }
  if (typeof monaco.Uri.parse === 'function') {
    return monaco.Uri.parse(`file://${normPrefix}/${clean}`);
  }
  return undefined;
}
