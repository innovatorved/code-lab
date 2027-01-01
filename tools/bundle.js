/**
 * Build script for @innovatorved/code-lab
 *
 * Concatenates modular source files in src/ into:
 *   1. dist/code-lab.js       (standalone UMD/IIFE bundle)
 *   2. dist/code-lab.esm.js   (standalone ESM bundle)
 *   3. dist/runtime.js        (headless runtime IIFE bundle)
 *   4. dist/runtime.esm.js    (headless runtime ESM bundle)
 *   5. dist/shell.js          (POSIX shell IIFE bundle)
 *   6. dist/shell.esm.js      (POSIX shell ESM bundle)
 *   7. dist/terminal.js       (PTY terminal IIFE bundle)
 *   8. dist/terminal.esm.js   (PTY terminal ESM bundle)
 *   9. dist/code-lab.css      (standalone stylesheet)
 *  10. dist/code-lab.d.ts     (TypeScript definitions)
 */

const fs = require('fs');
const os = require('os');
const path = require('path');
const { execFileSync } = require('child_process');
const esbuild = require('esbuild');
const { createUmbrellaExternalsPlugin, assertNoUmbrellaDuplication } = require('./chunk-externals');

const PKG_DIR = path.resolve(__dirname, '..');
const SRC_DIR = path.join(PKG_DIR, 'src');
const DIST_DIR = path.join(PKG_DIR, 'dist');

const PKG = JSON.parse(fs.readFileSync(path.join(PKG_DIR, 'package.json'), 'utf8'));
const PKG_VERSION = PKG.version;
if (!PKG_VERSION || !/^\d+\.\d+\.\d+(?:[-+].+)?$/.test(PKG_VERSION)) {
  throw new Error(`package.json has an invalid version: ${JSON.stringify(PKG_VERSION)}`);
}

// Resolve project binaries from node_modules so the build is hermetic: no
// network, no dependency on whatever `npx` happens to download today.
function localBin(name) {
  const file = path.join(
    PKG_DIR,
    'node_modules',
    '.bin',
    process.platform === 'win32' ? `${name}.cmd` : name
  );
  return fs.existsSync(file) ? file : name;
}

function minifyCss(cssText) {
  return esbuild
    .transformSync(cssText, { loader: 'css', minify: true })
    .code.trim()
    .replace(/\[data-cl-theme=(light|dark|high-contrast)\]/g, '[data-cl-theme="$1"]')
    .replace(/\[data-cl-sql-theme=(light|dark)\]/g, '[data-cl-sql-theme="$1"]');
}

const INLINE_CSS_TARGETS = [
  {
    relPath: path.join('packages', 'sql', 'src', 'styles.ts'),
    constName: 'SQL_EDITOR_CSS'
  },
  {
    relPath: path.join('packages', 'sql', 'src', 'styles.ts'),
    constName: 'SQL_STUDIO_CSS'
  },
  {
    relPath: path.join('packages', 'ui', 'src', 'settings-dialog.ts'),
    constName: 'SETTINGS_COMPONENT_CSS'
  },
  {
    relPath: path.join('packages', 'ui', 'src', 'keybindings-editor.ts'),
    constName: 'KEYBINDINGS_COMPONENT_CSS'
  }
];

function extractInlineCssLiteral(relPath, constName) {
  const fullPath = path.join(PKG_DIR, relPath);
  const source = fs.readFileSync(fullPath, 'utf8');
  const pattern = new RegExp(`export const ${constName}\\s*=\\s*\`([\\s\\S]*?)\`;`);
  const match = pattern.exec(source);
  if (!match) {
    throw new Error(`Failed to locate inline CSS template literal ${constName} in ${relPath}`);
  }
  return match[1];
}

const MINIFIED_INLINE_CSS_MAP = INLINE_CSS_TARGETS.map((target) => {
  const raw = extractInlineCssLiteral(target.relPath, target.constName);
  const minified = minifyCss(raw);
  const emittedLiteral = esbuild
    .transformSync('var _=`' + raw + '`;', { loader: 'js', minify: true })
    .code.trim()
    .replace(/^var _=/, '')
    .replace(/;$/, '');
  if (emittedLiteral.length < 100) {
    throw new Error(`Unexpectedly short emitted CSS literal for ${target.constName}`);
  }
  return { ...target, raw, minified, emittedLiteral };
});

function replaceInlineCssInBundle(bundleCode, targetNames) {
  let out = bundleCode;
  for (const name of targetNames) {
    const entry = MINIFIED_INLINE_CSS_MAP.find((item) => item.constName === name);
    if (!entry) {
      throw new Error(`Unknown inline CSS target: ${name}`);
    }
    if (out.includes(entry.emittedLiteral)) {
      out = out.split(entry.emittedLiteral).join(JSON.stringify(entry.minified));
    } else if (out.includes('`' + entry.raw + '`')) {
      out = out.split('`' + entry.raw + '`').join(JSON.stringify(entry.minified));
    } else {
      throw new Error(`Expected built bundle to contain inline CSS literal for ${name}`);
    }
  }
  return out;
}

function stripInlineCssInBundle(bundleCode, targetNames) {
  let out = bundleCode;
  for (const name of targetNames) {
    const entry = MINIFIED_INLINE_CSS_MAP.find((item) => item.constName === name);
    if (!entry) {
      throw new Error(`Unknown inline CSS target: ${name}`);
    }
    if (out.includes(entry.emittedLiteral)) {
      out = out.split(entry.emittedLiteral).join('""');
    } else if (out.includes('`' + entry.raw + '`')) {
      out = out.split('`' + entry.raw + '`').join('""');
    } else {
      throw new Error(`Expected built bundle to contain inline CSS literal for ${name}`);
    }
  }
  return out;
}

function bundleIifeWithMinifiedCss(entry, globalName, cssTargetNames, extraOpts = {}) {
  const result = esbuild.buildSync({
    entryPoints: [path.join(PKG_DIR, entry)],
    bundle: true,
    minify: true,
    format: 'iife',
    globalName,
    write: false,
    absWorkingDir: PKG_DIR,
    ...extraOpts
  });
  return replaceInlineCssInBundle(result.outputFiles[0].text, cssTargetNames);
}

function bundleIifeWithStrippedCss(entry, globalName, cssTargetNames, extraOpts = {}) {
  const result = esbuild.buildSync({
    entryPoints: [path.join(PKG_DIR, entry)],
    bundle: true,
    minify: true,
    format: 'iife',
    globalName,
    write: false,
    absWorkingDir: PKG_DIR,
    ...extraOpts
  });
  return stripInlineCssInBundle(result.outputFiles[0].text, cssTargetNames);
}

function bundleIife(entry, globalName, extraArgs = []) {
  try {
    return execFileSync(
      localBin('esbuild'),
      [entry, '--bundle', '--minify', '--format=iife', `--global-name=${globalName}`, ...extraArgs],
      { cwd: PKG_DIR, encoding: 'utf8', maxBuffer: 32 * 1024 * 1024 }
    );
  } catch (err) {
    throw new Error(`Failed to bundle ${entry}: ${err.message}`);
  }
}

const runtimeCode = bundleIife('src/runtime.ts', 'CodeLabRuntime');
const shellCode = bundleIife('src/shell.ts', 'CodeLabShell');
const terminalCode = bundleIife('src/terminal.ts', 'CodeLabTerminal');
const workbenchSource = fs.readFileSync(path.join(SRC_DIR, 'workbench.ts'), 'utf8');
const cssPath = path.join(SRC_DIR, 'code-lab.css');

// Single source of truth for the shipped SDK version. Fail the build if the
// injection point disappears rather than silently shipping a stale version.
const VERSION_SENTINEL = /const CODELAB_VERSION = '[^']*';/;
if (!VERSION_SENTINEL.test(workbenchSource)) {
  throw new Error(
    'src/workbench.ts must declare `const CODELAB_VERSION = ...` for the build to inject package.json.version'
  );
}
const workbenchCode =
  `const CODELAB_VERSION = '${PKG_VERSION}';\n` +
  bundleIife('src/workbench.ts', 'CodeLabWorkbenchBundle', [
    `--define:__CODELAB_VERSION__=${JSON.stringify(PKG_VERSION)}`
  ]);

// Shared preview-CSP module. Written as real, strict TypeScript and bundled to a
// classic script (`var CodeLabCsp`) that is embedded in BOTH the workbench
// bundle and the preview service worker — one policy implementation, no
// "keep this string in sync" comment.
const cspCode = bundleIife('src/csp.ts', 'CodeLabCsp');
const loggerCode = bundleIife('src/logger.ts', 'CodeLabLogger');
const npmSpecCode = bundleIife('src/npm-spec.ts', 'CodeLabNpmSpec');
const pathCode = bundleIife('src/path.ts', 'CodeLabPath');
const terminalLineControllerCode = bundleIife(
  'src/terminal-line-controller.ts',
  'CodeLabTerminalLineController'
);
const htmlCode = bundleIife('src/html.ts', 'CodeLabHtml');
const zipCode = bundleIife('src/zip.ts', 'CodeLabZip');
const storageCode = bundleIife('src/storage.ts', 'CodeLabStorage');
const searchCode = bundleIife('src/search.ts', 'CodeLabSearch');
const diagnosticsCode = bundleIife('src/diagnostics.ts', 'CodeLabDiagnostics');
const scmCode = bundleIife('src/scm.ts', 'CodeLabScm');
const workbenchComponentsCode = bundleIife('src/workbench/index.ts', 'CodeLabWorkbenchComponents');
const umbrellaExtCode = bundleIife('src/extensions/umbrella.ts', 'CodeLabUmbrellaExt');
const modularKernelCode = bundleIife('src/modular-kernel.ts', 'CodeLabModular');
const sqlIifeMinCode = bundleIifeWithStrippedCss('packages/sql/src/index.ts', 'CodeLabSqlCore', [
  'SQL_EDITOR_CSS'
]);

const LAZY_BRIDGES_SNIPPET = esbuild
  .transformSync(
    `
  const _SETTINGS_DIALOG_EXPORTS = [
    'SettingsDialogController',
    'SETTINGS_COMPONENT_CSS',
    'ensureSettingsStylesInjected'
  ];
  for (let _i = 0; _i < _SETTINGS_DIALOG_EXPORTS.length; _i++) {
    const _key = _SETTINGS_DIALOG_EXPORTS[_i];
    if (!Object.hasOwn(CodeLabModular, _key)) {
      Object.defineProperty(CodeLabModular, _key, {
        enumerable: true,
        configurable: true,
        get: function () {
          const _settings = CodeLabModular.getSettingsDialogSync();
          return _settings ? _settings[_key] : undefined;
        }
      });
    }
  }
  const _KEYBINDINGS_EDITOR_EXPORTS = [
    'KeybindingsEditorController',
    'KEYBINDINGS_COMPONENT_CSS',
    'ensureKeybindingsStylesInjected',
    'isLoneModifierKey',
    'formatPortableChord',
    'parseKeybindingsJsonc',
    'serializeKeybindingsJsonc',
    'doWhenClausesOverlap',
    'findKeybindingConflicts',
    'buildKeybindingRows',
    'filterKeybindingRows',
    'applyKeybindingRebind',
    'applyKeybindingUnbind',
    'applyKeybindingReset',
    'MAX_SQL_IMPORT_BYTES',
    'DEFAULT_SQL_IMPORT_BATCH_SIZE',
    'detectCsvDelimiter',
    'parseCsvData',
    'parseJsonData',
    'inferSqlColumnTypes',
    'buildCreateTableSql',
    'coerceImportValue',
    'buildImportInsertBatches',
    'SqlImportWizardController'
  ];
  for (let _i = 0; _i < _KEYBINDINGS_EDITOR_EXPORTS.length; _i++) {
    const _key = _KEYBINDINGS_EDITOR_EXPORTS[_i];
    if (!Object.hasOwn(CodeLabModular, _key)) {
      Object.defineProperty(CodeLabModular, _key, {
        enumerable: true,
        configurable: true,
        get: function () {
          const _kb = CodeLabModular.getKeybindingsEditorSync();
          return _kb ? _kb[_key] : undefined;
        }
      });
    }
  }
  const _makeLazySqlMethod = function (_method) {
    return function () {
      const _pack = CodeLabModular.getSqlPackSync();
      if (_pack && typeof _pack[_method] === 'function') {
        return _pack[_method].apply(_pack, arguments);
      }
      throw new Error(
        '[CodeLab] CodeLab.sql.' +
          _method +
          '() is lazy-loaded in browsers. Call await CodeLab.ensureSqlPack() or import "@innovatorved/code-lab/sql" first.'
      );
    };
  };
  const CodeLabSql = {
    createSqlEditor: _makeLazySqlMethod('createSqlEditor'),
    formatSql: _makeLazySqlMethod('formatSql'),
    tokenizeSql: _makeLazySqlMethod('tokenizeSql'),
    highlightSql: _makeLazySqlMethod('highlightSql'),
    escapeSqlHtml: _makeLazySqlMethod('escapeSqlHtml'),
    getDialectKeywords: _makeLazySqlMethod('getDialectKeywords'),
    getSqlBuiltinFunctions: _makeLazySqlMethod('getSqlBuiltinFunctions'),
    extractTableAliases: _makeLazySqlMethod('extractTableAliases'),
    completeSql: _makeLazySqlMethod('completeSql'),
    parseSqlEngineError: _makeLazySqlMethod('parseSqlEngineError'),
    normalizeSqlResultSet: _makeLazySqlMethod('normalizeSqlResultSet'),
    normalizeSqlResultSets: _makeLazySqlMethod('normalizeSqlResultSets'),
    serializeSqlResultToCsv: _makeLazySqlMethod('serializeSqlResultToCsv'),
    serializeSqlResultToJson: _makeLazySqlMethod('serializeSqlResultToJson'),
    serializeSqlResultToMarkdown: _makeLazySqlMethod('serializeSqlResultToMarkdown'),
    createSqlResultsViewer: _makeLazySqlMethod('createSqlResultsViewer'),
    ensureSqlStylesInjected: _makeLazySqlMethod('ensureSqlStylesInjected'),
    ensureSqlPack: CodeLabModular.ensureSqlPack
  };
  Object.defineProperty(CodeLabSql, '__codelabSqlLazy', {
    value: true,
    enumerable: false,
    configurable: true
  });
  Object.defineProperty(CodeLabSql, 'SQL_EDITOR_CSS', {
    enumerable: true,
    configurable: true,
    get: function () {
      const _pack = CodeLabModular.getSqlPackSync();
      return _pack ? _pack.SQL_EDITOR_CSS : '';
    }
  });
  const _defineLazyWorkbenchExports = function (_keys, _getChunk) {
    const _targets = [CodeLabWorkbenchComponents];
    if (
      CodeLabWorkbenchComponents &&
      CodeLabWorkbenchComponents.CodeLabWorkbenchComponents &&
      CodeLabWorkbenchComponents.CodeLabWorkbenchComponents !== CodeLabWorkbenchComponents
    ) {
      _targets.push(CodeLabWorkbenchComponents.CodeLabWorkbenchComponents);
    }
    for (let _t = 0; _t < _targets.length; _t++) {
      const _target = _targets[_t];
      if (!_target) continue;
      for (let _i = 0; _i < _keys.length; _i++) {
        const _key = _keys[_i];
        if (!Object.prototype.hasOwnProperty.call(_target, _key)) {
          Object.defineProperty(_target, _key, {
            enumerable: true,
            configurable: true,
            get: function () {
              const _chunk = _getChunk();
              return _chunk ? _chunk[_key] : undefined;
            }
          });
        }
      }
    }
  };
  _defineLazyWorkbenchExports(
    ['XtermTerminalEngine', 'getXtermTheme', 'XTERM_CSS', 'ensureXtermStylesInjected'],
    function () {
      return CodeLabWorkbenchComponents &&
        typeof CodeLabWorkbenchComponents.getXtermChunkSync === 'function'
        ? CodeLabWorkbenchComponents.getXtermChunkSync()
        : null;
    }
  );
  _defineLazyWorkbenchExports(
    [
      'CodeLabDiffEditorManager',
      'computeSimpleDiff',
      'DIFF_SIDE_BY_SIDE_STORAGE_KEY',
      'getDiffRenderSideBySidePreference',
      'setDiffRenderSideBySidePreference'
    ],
    function () {
      return CodeLabWorkbenchComponents &&
        typeof CodeLabWorkbenchComponents.getDiffEditorChunkSync === 'function'
        ? CodeLabWorkbenchComponents.getDiffEditorChunkSync()
        : null;
    }
  );
  _defineLazyWorkbenchExports(
    [
      'fromWorkspaceModelUri',
      'parseJsoncSafe',
      'syncTsConfigToMonaco',
      'extractBarePackageSpecifiers',
      'WorkspaceAtaController',
      'registerCrossFileEditorOpener',
      'attachAutoCloseTagBehavior',
      'initializeMonacoIntelligence',
      'extractDocumentSymbols',
      'findEnclosingSymbolAtLine'
    ],
    function () {
      return CodeLabWorkbenchComponents &&
        typeof CodeLabWorkbenchComponents.getIntellisenseChunkSync === 'function'
        ? CodeLabWorkbenchComponents.getIntellisenseChunkSync()
        : null;
    }
  );
  const _CL_UNSET = {};
  let _clCspOverride = _CL_UNSET;
  let _clScmOverride = _CL_UNSET;
  const _getLazyCspMod = function () {
    if (_clCspOverride !== _CL_UNSET) return _clCspOverride;
    const _chunk =
      CodeLabWorkbenchComponents &&
      typeof CodeLabWorkbenchComponents.getWebPreviewChunkSync === 'function'
        ? CodeLabWorkbenchComponents.getWebPreviewChunkSync()
        : null;
    return _chunk && _chunk.CodeLabCsp ? _chunk.CodeLabCsp : null;
  };
  const _scmIsoGitFallback = {
    registerIsoGitRuntime: function (rt) {
      if (
        CodeLabWorkbenchComponents &&
        typeof CodeLabWorkbenchComponents.registerIsoGitRuntimeFacade === 'function'
      ) {
        CodeLabWorkbenchComponents.registerIsoGitRuntimeFacade(rt);
      }
    },
    configureIsoGitRuntimeUrl: function (url) {
      if (
        CodeLabWorkbenchComponents &&
        typeof CodeLabWorkbenchComponents.configureIsoGitRuntimeUrlFacade === 'function'
      ) {
        CodeLabWorkbenchComponents.configureIsoGitRuntimeUrlFacade(url);
      }
    },
    loadIsoGitRuntime: function (explicitUrl) {
      if (
        CodeLabWorkbenchComponents &&
        typeof CodeLabWorkbenchComponents.loadIsoGitRuntimeFacade === 'function'
      ) {
        return CodeLabWorkbenchComponents.loadIsoGitRuntimeFacade(explicitUrl);
      }
      return Promise.resolve(null);
    }
  };
  const _getLazyScmMod = function () {
    if (_clScmOverride !== _CL_UNSET) return _clScmOverride;
    const _chunk =
      CodeLabWorkbenchComponents &&
      typeof CodeLabWorkbenchComponents.getScmPanelChunkSync === 'function'
        ? CodeLabWorkbenchComponents.getScmPanelChunkSync()
        : null;
    return _chunk && _chunk.CodeLabScm ? _chunk.CodeLabScm : _scmIsoGitFallback;
  };
  const _makeLazyModuleProxy = function (_getter) {
    return new Proxy(
      {},
      {
        get: function (_t, _prop) {
          const _m = _getter();
          return _m ? _m[_prop] : undefined;
        },
        has: function (_t, _prop) {
          const _m = _getter();
          return _m ? _prop in _m : false;
        },
        ownKeys: function () {
          const _m = _getter();
          return _m ? Reflect.ownKeys(_m) : [];
        },
        getOwnPropertyDescriptor: function (_t, _prop) {
          const _m = _getter();
          const _d = _m ? Object.getOwnPropertyDescriptor(_m, _prop) : undefined;
          return _d ? Object.assign({}, _d, { configurable: true }) : undefined;
        }
      }
    );
  };
  const CodeLabCsp = _makeLazyModuleProxy(_getLazyCspMod);
  const CodeLabScm = _makeLazyModuleProxy(_getLazyScmMod);
  const _makeLazyScmMethod = function (_method) {
    return function () {
      const _m = _getLazyScmMod();
      if (_m && typeof _m[_method] === 'function') {
        return _m[_method].apply(_m, arguments);
      }
      throw new Error(
        '[CodeLab] ' +
          _method +
          '() is lazy-loaded in browsers. Call await CodeLabWorkbenchComponents.ensureScmPanelChunk() first.'
      );
    };
  };
  const _lazyCreateGitState = _makeLazyScmMethod('createGitState');
  const _lazyComputeGitStatus = _makeLazyScmMethod('computeGitStatus');
  const _lazyStageFile = _makeLazyScmMethod('stageFile');
  const _lazyUnstageFile = _makeLazyScmMethod('unstageFile');
  const _lazyCommitChanges = _makeLazyScmMethod('commitChanges');
  const _lazyComputeShortCommitHash = _makeLazyScmMethod('computeShortCommitHash');
  const _defineLazyGlobal = function (_host, _key, _getter, _setter) {
    try {
      Object.defineProperty(_host, _key, {
        enumerable: true,
        configurable: true,
        get: _getter,
        set: _setter
      });
    } catch (_err) {
      void _err;
    }
  };`,
    { loader: 'js', minify: true }
  )
  .code.trim();

const BANNER = `/**
 * ============================================================
 * @innovatorved/code-lab v${PKG_VERSION} — Standalone Browser Code IDE & Virtual Runtime
 * ============================================================
 * Features:
 *   - Sandboxed Web Worker Execution Engine with Multi-Instance Isolation & Watchdog Timer
 *   - First-Class Node.js and Bun Runtimes (Bun.serve, bun:test, bun:sqlite, Bun.*)
 *   - Full POSIX Shell AST & 73 UNIX Coreutils (pipes, redirects, globs, env vars, git & git clone)
 *   - Interactive PTY Terminal Emulator with inline prompt, Tab completion & ANSI colors
 *   - Persistent HTTP/TCP Servers, CLI curl & Live Port/HTTP Preview
 *   - Modular VS Code Workbench: File Tree, Tabs, Command Palette, Diff Viewer
 *   - Modular Opt-In Guided Lab Extension (stepper, hints, solution diff, JS/TS switcher)
 *   - Zero-Auth Public GitHub Repository Cloning (git clone, workbench.cloneRepo, <code-lab repo="...">)
 *   - Third-Party Imperative SDK (getFiles, setFiles, getFile, setFile, cloneRepo, on, off, use, exportWorkspace)
 * ============================================================
 */
`;

const IIFE_BUNDLE = `${BANNER}(function (root) {
  'use strict';

  // --- Module 0: Structured Logger, Safe HTML & Leaf Engines ---
${loggerCode}
${pathCode}
${terminalLineControllerCode}
${htmlCode}
${zipCode}
${storageCode}
${searchCode}
${diagnosticsCode}
${workbenchComponentsCode}
  root.CodeLabPath = CodeLabPath;
  root.CodeLabZip = CodeLabZip;
  root.CodeLabStorage = CodeLabStorage;
  root.CodeLabSearch = CodeLabSearch;
  root.CodeLabDiagnostics = CodeLabDiagnostics;
  root.CodeLabWorkbenchComponents = CodeLabWorkbenchComponents;

  // --- Module 1: Runtime Engine ---
${runtimeCode}
  root.CodeLabRuntime = CodeLabRuntime;
  if (typeof window !== 'undefined') window.VirtualNodeRuntime = CodeLabRuntime;

  // --- Module 2: POSIX Shell & Coreutils ---
${shellCode}
  root.CodeLabShell = CodeLabShell;
  root.createPosixShell = CodeLabShell.createPosixShell;
  root.PosixShell = CodeLabShell.PosixShell;
  root.parseShellCommand = CodeLabShell.parseShellCommand;
  root.tokenizeShell = CodeLabShell.tokenizeShell;
  root.COREUTILS = CodeLabShell.COREUTILS;
  root.createVirtualPortTable = CodeLabShell.createVirtualPortTable;
  root.parseGitHubRepoUrl = CodeLabShell.parseGitHubRepoUrl;
  root.cloneGitHubRepository = CodeLabShell.cloneGitHubRepository;

  // --- Module 3: PTY Terminal Engine ---
${terminalCode}
  root.CodeLabTerminal = CodeLabTerminal;
  root.PTYTerminalEngine = CodeLabTerminal.PTYTerminalEngine;
  root.createPTYTerminalEngine = CodeLabTerminal.createPTYTerminalEngine;
  root.createTerminal = CodeLabTerminal.createTerminal;
  root.ansiToHtml = CodeLabTerminal.ansiToHtml;
  root.parseAnsiToHtml = CodeLabTerminal.parseAnsiToHtml;

  // --- Module 3.5: Modular Packages (@code-lab/*) & Lazy SQL/UI/Preview/SCM Bridges ---
${modularKernelCode}
${LAZY_BRIDGES_SNIPPET}
  _defineLazyGlobal(root, 'CodeLabCsp', _getLazyCspMod, function (v) { _clCspOverride = v; });
  _defineLazyGlobal(root, 'CodeLabScm', _getLazyScmMod, function (v) { _clScmOverride = v; });
  root.CodeLabModular = CodeLabModular;
  root.CodeLabNpmSpec = CodeLabModular;
  root.CodeLabSql = CodeLabSql;

  // --- Module 4: IDE Workbench & Web Component ---
${workbenchCode}
  root.CodeLab = CodeLabWorkbenchBundle.CodeLab;
  root.CodeLabWorkbench = CodeLabWorkbenchBundle.CodeLabWorkbench;
  if (CodeLabWorkbenchBundle.CodeLabElement) {
    root.CodeLabElement = CodeLabWorkbenchBundle.CodeLabElement;
  }

  // --- Module 5: Language Extensions ---
${umbrellaExtCode}

  const CodeLab = root.CodeLab;
  const CodeLabWorkbench = root.CodeLabWorkbench;
  const CodeLabElement = root.CodeLabElement;
  if (CodeLab && CodeLab.extensions) {
    CodeLab.extensions.guidedLab = CodeLabUmbrellaExt.guidedLabExtension;
    CodeLab.extensions.javascript = CodeLabUmbrellaExt.javascriptExtension;
    CodeLab.extensions.typescript = CodeLabUmbrellaExt.typescriptExtension;
    CodeLab.extensions.cpp = CodeLabUmbrellaExt.cppExtension;
    CodeLab.extensions.python = CodeLabUmbrellaExt.pythonExtension;
  }
  if (CodeLab) {
    CodeLab.sql = CodeLabSql;
    CodeLab.CodeLabSql = CodeLabSql;
    CodeLab.ensureSqlPack = CodeLabModular.ensureSqlPack;
    CodeLab.ensureSqlStudioPack = CodeLabModular.ensureSqlStudioPack;
    CodeLab.ensureSettingsDialog = CodeLabModular.ensureSettingsDialog;
    CodeLab.ensureKeybindingsEditor = CodeLabModular.ensureKeybindingsEditor;
    CodeLab.ensureUiDialogs = CodeLabModular.ensureUiDialogs;
    CodeLab.createSqlEditor = CodeLabSql.createSqlEditor;
    CodeLab.formatSql = CodeLabSql.formatSql;
    CodeLab.parseSqlEngineError = CodeLabSql.parseSqlEngineError;
    CodeLab.modular = CodeLabModular;
    CodeLab.createCodeLabKernel = CodeLabModular.createCodeLabKernel;
    CodeLab.ServiceContainer = CodeLabModular.ServiceContainer;
    CodeLab.ConfigurationService = CodeLabModular.ConfigurationService;
    CodeLab.CommandRegistry = CodeLabModular.CommandRegistry;
    CodeLab.ContextKeyService = CodeLabModular.ContextKeyService;
    CodeLab.KeybindingService = CodeLabModular.KeybindingService;
    CodeLab.ThemeService = CodeLabModular.ThemeService;
    CodeLab.PluginRegistry = CodeLabModular.PluginRegistry;
    CodeLab.FileSystemService = CodeLabModular.FileSystemService;
    CodeLab.parseJsonc = CodeLabModular.parseJsonc;
    CodeLab.validateJsonSchema = CodeLabModular.validateJsonSchema;
  }

  // Support CommonJS / Node.js / Bundlers
  if (typeof module !== 'undefined' && module.exports) {
    module.exports = Object.assign({}, CodeLab, {
      CodeLab: CodeLab,
      CodeLabWorkbench: CodeLabWorkbench,
      CodeLabElement: CodeLabElement,
      CodeLabRuntime: CodeLabRuntime,
      CodeLabShell: CodeLabShell,
      CodeLabTerminal: CodeLabTerminal,
      CodeLabSql: CodeLabSql,
      CodeLabModular: CodeLabModular,
      sql: CodeLabSql,
      modular: CodeLabModular,
      ensureSqlPack: CodeLabModular.ensureSqlPack,
      ensureSqlStudioPack: CodeLabModular.ensureSqlStudioPack,
      ensureSettingsDialog: CodeLabModular.ensureSettingsDialog,
      ensureKeybindingsEditor: CodeLabModular.ensureKeybindingsEditor,
      ensureUiDialogs: CodeLabModular.ensureUiDialogs,
      createSqlEditor: CodeLabSql.createSqlEditor,
      formatSql: CodeLabSql.formatSql,
      tokenizeSql: CodeLabSql.tokenizeSql,
      highlightSql: CodeLabSql.highlightSql,
      completeSql: CodeLabSql.completeSql,
      extractTableAliases: CodeLabSql.extractTableAliases,
      parseSqlEngineError: CodeLabSql.parseSqlEngineError,
      createCodeLabKernel: CodeLabModular.createCodeLabKernel,
      ServiceContainer: CodeLabModular.ServiceContainer,
      createServiceId: CodeLabModular.createServiceId,
      DisposableStore: CodeLabModular.DisposableStore,
      Emitter: CodeLabModular.Emitter,
      ConfigurationService: CodeLabModular.ConfigurationService,
      CommandRegistry: CodeLabModular.CommandRegistry,
      ContextKeyService: CodeLabModular.ContextKeyService,
      KeybindingService: CodeLabModular.KeybindingService,
      ThemeService: CodeLabModular.ThemeService,
      PluginRegistry: CodeLabModular.PluginRegistry,
      FileSystemService: CodeLabModular.FileSystemService,
      MemoryBackend: CodeLabModular.MemoryBackend,
      parseJsonc: CodeLabModular.parseJsonc,
      validateJsonSchema: CodeLabModular.validateJsonSchema,
      createPosixShell: CodeLabShell ? CodeLabShell.createPosixShell : null,
      cloneGitHubRepository: CodeLabShell ? CodeLabShell.cloneGitHubRepository : null,
      parseGitHubRepoUrl: CodeLabShell ? CodeLabShell.parseGitHubRepoUrl : null,
      GitHubCloneError: CodeLabShell ? CodeLabShell.GitHubCloneError : null,
      createTerminal: CodeLabTerminal ? CodeLabTerminal.createTerminal : null,
      createPTYTerminalEngine: CodeLabTerminal ? CodeLabTerminal.createPTYTerminalEngine : null,
      PTYTerminalEngine: CodeLabTerminal ? CodeLabTerminal.PTYTerminalEngine : null,
      executeInVirtualRuntime: CodeLabRuntime.executeInVirtualRuntime,
      executeInWorker: CodeLabRuntime.executeInWorker,
      cancelWorkerExecution: CodeLabRuntime.cancelWorkerExecution,
      destroyWorkerPool: CodeLabRuntime.destroyWorkerPool,
      clearReplSession: CodeLabRuntime.clearReplSession,
      preloadNpmPackages: CodeLabRuntime.preloadNpmPackages,
      transpileTS: CodeLabRuntime.transpileTS,
      transpileForBrowser: CodeLabRuntime.transpileForBrowser,
      createVirtualFs: CodeLabRuntime.createVirtualFs,
      createVirtualHttp: CodeLabRuntime.createVirtualHttp,
      createVirtualNet: CodeLabRuntime.createVirtualNet,
      createVirtualPortTable: CodeLabRuntime.createVirtualPortTable,
      createVirtualWasi: CodeLabRuntime.createVirtualWasi,
      executeWasiModule: CodeLabRuntime.executeWasiModule,
      WasiExitSignal: CodeLabRuntime.WasiExitSignal,
      createSqliteDatabase: CodeLabRuntime.createSqliteDatabase,
      createWorkerRuntimeSource: CodeLabRuntime.createWorkerRuntimeSource,
      CodeLabCsp: CodeLabCsp,
      CodeLabLogger: CodeLabLogger,
      CodeLabHtml: CodeLabHtml,
      html: CodeLabHtml.html,
      raw: CodeLabHtml.raw,
      isSafeHtml: CodeLabHtml.isSafeHtml,
      escapeHtml: CodeLabHtml.escapeHtml,
      CodeLabError: CodeLabLogger.CodeLabError,
      isCodeLabError: CodeLabLogger.isCodeLabError,
      createLogger: CodeLabLogger.createLogger,
      DEFAULT_LOGGER: CodeLabLogger.DEFAULT_LOGGER,
      LOG_PREFIX: CodeLabLogger.LOG_PREFIX,
      CodeLabZip: CodeLabZip,
      zip: CodeLabZip,
      createZip: CodeLabZip.createZip,
      extractZip: CodeLabZip.extractZip,
      extractZipAsync: CodeLabZip.extractZipAsync,
      extractZipDetailed: CodeLabZip.extractZipDetailed,
      isBinaryBytes: CodeLabZip.isBinaryBytes,
      stripCommonRootFolder: CodeLabZip.stripCommonRootFolder,
      computeCrc32: CodeLabZip.computeCrc32,
      sanitizeZipPath: CodeLabZip.sanitizeZipPath,
      CodeLabStorage: CodeLabStorage,
      storage: CodeLabStorage,
      WorkspaceStorage: CodeLabStorage.WorkspaceStorage,
      createWorkspaceStorage: CodeLabStorage.createWorkspaceStorage,
      CodeLabSearch: CodeLabSearch,
      search: CodeLabSearch,
      searchInFiles: CodeLabSearch.searchInFiles,
      replaceInFiles: CodeLabSearch.replaceInFiles,
      matchesGlob: CodeLabSearch.matchesGlob,
      escapeRegex: CodeLabSearch.escapeRegex,
      applyPreserveCase: CodeLabSearch.applyPreserveCase,
      computeMatchReplacement: CodeLabSearch.computeMatchReplacement,
      normalizeSearchPath: CodeLabSearch.normalizeSearchPath,
      CodeLabDiagnostics: CodeLabDiagnostics,
      diagnostics: CodeLabDiagnostics,
      DiagnosticsStore: CodeLabDiagnostics.DiagnosticsStore,
      createDiagnosticsStore: CodeLabDiagnostics.createDiagnosticsStore,
      CodeLabScm: CodeLabScm,
      scm: CodeLabScm,
      createGitState: _lazyCreateGitState,
      computeGitStatus: _lazyComputeGitStatus,
      stageFile: _lazyStageFile,
      unstageFile: _lazyUnstageFile,
      commitChanges: _lazyCommitChanges,
      computeShortCommitHash: _lazyComputeShortCommitHash,
      CodeLabWorkbenchComponents: CodeLabWorkbenchComponents,
      default: CodeLab
    });
  }
})(typeof globalThis !== 'undefined' ? globalThis : typeof window !== 'undefined' ? window : this);
`;

const ESM_BUNDLE = `${BANNER}const _root = typeof globalThis !== 'undefined' ? globalThis : typeof window !== 'undefined' ? window : {};

// --- Module 0: Structured Logger, Safe HTML & Leaf Engines ---
${loggerCode}
${pathCode}
${terminalLineControllerCode}
${htmlCode}
${zipCode}
${storageCode}
${searchCode}
${diagnosticsCode}
${workbenchComponentsCode}
_root.CodeLabPath = CodeLabPath;
_root.CodeLabZip = CodeLabZip;
_root.CodeLabStorage = CodeLabStorage;
_root.CodeLabSearch = CodeLabSearch;
_root.CodeLabDiagnostics = CodeLabDiagnostics;
_root.CodeLabWorkbenchComponents = CodeLabWorkbenchComponents;

// --- Module 1: Runtime Engine ---
${runtimeCode}
_root.CodeLabRuntime = CodeLabRuntime;
if (typeof window !== 'undefined') window.VirtualNodeRuntime = CodeLabRuntime;

// --- Module 2: POSIX Shell & Coreutils ---
${shellCode}
_root.CodeLabShell = CodeLabShell;
_root.createPosixShell = CodeLabShell.createPosixShell;
_root.PosixShell = CodeLabShell.PosixShell;
_root.parseShellCommand = CodeLabShell.parseShellCommand;
_root.tokenizeShell = CodeLabShell.tokenizeShell;
_root.COREUTILS = CodeLabShell.COREUTILS;
_root.createVirtualPortTable = CodeLabShell.createVirtualPortTable;
_root.parseGitHubRepoUrl = CodeLabShell.parseGitHubRepoUrl;
_root.cloneGitHubRepository = CodeLabShell.cloneGitHubRepository;

// --- Module 3: PTY Terminal Engine ---
${terminalCode}
_root.CodeLabTerminal = CodeLabTerminal;
_root.PTYTerminalEngine = CodeLabTerminal.PTYTerminalEngine;
_root.createPTYTerminalEngine = CodeLabTerminal.createPTYTerminalEngine;
_root.createTerminal = CodeLabTerminal.createTerminal;
_root.ansiToHtml = CodeLabTerminal.ansiToHtml;
_root.parseAnsiToHtml = CodeLabTerminal.parseAnsiToHtml;

// --- Module 3.5: Modular Packages (@code-lab/*) & Lazy SQL/UI/Preview/SCM Bridges ---
${modularKernelCode}
${LAZY_BRIDGES_SNIPPET}
_defineLazyGlobal(_root, 'CodeLabCsp', _getLazyCspMod, function (v) { _clCspOverride = v; });
_defineLazyGlobal(_root, 'CodeLabScm', _getLazyScmMod, function (v) { _clScmOverride = v; });
_root.CodeLabModular = CodeLabModular;
_root.CodeLabNpmSpec = CodeLabModular;
_root.CodeLabSql = CodeLabSql;

// --- Module 4: IDE Workbench & Web Component ---
${workbenchCode}
_root.CodeLab = CodeLabWorkbenchBundle.CodeLab;
_root.CodeLabWorkbench = CodeLabWorkbenchBundle.CodeLabWorkbench;
if (CodeLabWorkbenchBundle.CodeLabElement) {
  _root.CodeLabElement = CodeLabWorkbenchBundle.CodeLabElement;
}

// --- Module 5: Language Extensions ---
${umbrellaExtCode}

const CodeLabWorkbench = _root.CodeLabWorkbench;
const CodeLabElement = _root.CodeLabElement;
const CodeLab = _root.CodeLab;
if (CodeLab && CodeLab.extensions) {
  CodeLab.extensions.guidedLab = CodeLabUmbrellaExt.guidedLabExtension;
  CodeLab.extensions.javascript = CodeLabUmbrellaExt.javascriptExtension;
  CodeLab.extensions.typescript = CodeLabUmbrellaExt.typescriptExtension;
  CodeLab.extensions.cpp = CodeLabUmbrellaExt.cppExtension;
  CodeLab.extensions.python = CodeLabUmbrellaExt.pythonExtension;
}
if (CodeLab) {
  CodeLab.sql = CodeLabSql;
  CodeLab.CodeLabSql = CodeLabSql;
  CodeLab.ensureSqlPack = CodeLabModular.ensureSqlPack;
  CodeLab.ensureSqlStudioPack = CodeLabModular.ensureSqlStudioPack;
  CodeLab.ensureSettingsDialog = CodeLabModular.ensureSettingsDialog;
  CodeLab.ensureKeybindingsEditor = CodeLabModular.ensureKeybindingsEditor;
  CodeLab.ensureUiDialogs = CodeLabModular.ensureUiDialogs;
  CodeLab.createSqlEditor = CodeLabSql.createSqlEditor;
  CodeLab.formatSql = CodeLabSql.formatSql;
  CodeLab.parseSqlEngineError = CodeLabSql.parseSqlEngineError;
  CodeLab.modular = CodeLabModular;
  CodeLab.createCodeLabKernel = CodeLabModular.createCodeLabKernel;
  CodeLab.ServiceContainer = CodeLabModular.ServiceContainer;
  CodeLab.ConfigurationService = CodeLabModular.ConfigurationService;
  CodeLab.CommandRegistry = CodeLabModular.CommandRegistry;
  CodeLab.ContextKeyService = CodeLabModular.ContextKeyService;
  CodeLab.KeybindingService = CodeLabModular.KeybindingService;
  CodeLab.ThemeService = CodeLabModular.ThemeService;
  CodeLab.PluginRegistry = CodeLabModular.PluginRegistry;
  CodeLab.FileSystemService = CodeLabModular.FileSystemService;
  CodeLab.parseJsonc = CodeLabModular.parseJsonc;
  CodeLab.validateJsonSchema = CodeLabModular.validateJsonSchema;
}
const sql = CodeLabSql;
const modular = CodeLabModular;
const ensureSqlPack = CodeLabModular.ensureSqlPack;
const ensureSqlStudioPack = CodeLabModular.ensureSqlStudioPack;
const ensureSettingsDialog = CodeLabModular.ensureSettingsDialog;
const ensureKeybindingsEditor = CodeLabModular.ensureKeybindingsEditor;
const ensureUiDialogs = CodeLabModular.ensureUiDialogs;
const createSqlEditor = CodeLabSql.createSqlEditor;
const formatSql = CodeLabSql.formatSql;
const tokenizeSql = CodeLabSql.tokenizeSql;
const highlightSql = CodeLabSql.highlightSql;
const completeSql = CodeLabSql.completeSql;
const extractTableAliases = CodeLabSql.extractTableAliases;
const parseSqlEngineError = CodeLabSql.parseSqlEngineError;
const createCodeLabKernel = CodeLabModular.createCodeLabKernel;
const ServiceContainer = CodeLabModular.ServiceContainer;
const createServiceId = CodeLabModular.createServiceId;
const DisposableStore = CodeLabModular.DisposableStore;
const Emitter = CodeLabModular.Emitter;
const ConfigurationService = CodeLabModular.ConfigurationService;
const CommandRegistry = CodeLabModular.CommandRegistry;
const ContextKeyService = CodeLabModular.ContextKeyService;
const KeybindingService = CodeLabModular.KeybindingService;
const ThemeService = CodeLabModular.ThemeService;
const PluginRegistry = CodeLabModular.PluginRegistry;
const FileSystemService = CodeLabModular.FileSystemService;
const MemoryBackend = CodeLabModular.MemoryBackend;
const parseJsonc = CodeLabModular.parseJsonc;
const validateJsonSchema = CodeLabModular.validateJsonSchema;

const executeInVirtualRuntime = CodeLabRuntime.executeInVirtualRuntime;
const executeInWorker = CodeLabRuntime.executeInWorker;
const cancelWorkerExecution = CodeLabRuntime.cancelWorkerExecution;
const destroyWorkerPool = CodeLabRuntime.destroyWorkerPool;
const clearReplSession = CodeLabRuntime.clearReplSession;
const preloadNpmPackages = CodeLabRuntime.preloadNpmPackages;
const transpileTS = CodeLabRuntime.transpileTS;
const transpileForBrowser = CodeLabRuntime.transpileForBrowser;
const createVirtualFs = CodeLabRuntime.createVirtualFs;
const createVirtualHttp = CodeLabRuntime.createVirtualHttp;
const createVirtualNet = CodeLabRuntime.createVirtualNet;
const createVirtualPortTable = CodeLabRuntime.createVirtualPortTable;
const createVirtualWasi = CodeLabRuntime.createVirtualWasi;
const executeWasiModule = CodeLabRuntime.executeWasiModule;
const WasiExitSignal = CodeLabRuntime.WasiExitSignal;
const createSqliteDatabase = CodeLabRuntime.createSqliteDatabase;
const createWorkerRuntimeSource = CodeLabRuntime.createWorkerRuntimeSource;
const createPosixShell = CodeLabShell ? CodeLabShell.createPosixShell : null;
const cloneGitHubRepository = CodeLabShell ? CodeLabShell.cloneGitHubRepository : null;
const parseGitHubRepoUrl = CodeLabShell ? CodeLabShell.parseGitHubRepoUrl : null;
const GitHubCloneError = CodeLabShell ? CodeLabShell.GitHubCloneError : null;
const createTerminal = CodeLabTerminal ? CodeLabTerminal.createTerminal : null;
const createPTYTerminalEngine = CodeLabTerminal ? CodeLabTerminal.createPTYTerminalEngine : null;
const PTYTerminalEngine = CodeLabTerminal ? CodeLabTerminal.PTYTerminalEngine : null;

const mount = CodeLab ? CodeLab.mount : null;
const create = CodeLab ? CodeLab.create : null;
const unmount = CodeLab ? CodeLab.unmount : null;
const version = CodeLab ? CodeLab.version : '${PKG_VERSION}';
const renderMarkdown = CodeLab ? CodeLab.renderMarkdown : null;
const renderSimpleMarkdown = CodeLab ? CodeLab.renderSimpleMarkdown : null;
const cloneRepo = CodeLab ? CodeLab.cloneRepo : null;
const extensions = CodeLab ? CodeLab.extensions : null;
const DEFAULT_WELCOME_TEMPLATES = CodeLab ? CodeLab.DEFAULT_WELCOME_TEMPLATES : [];
const WELCOME_TEMPLATE_CATEGORIES = CodeLab ? CodeLab.WELCOME_TEMPLATE_CATEGORIES : [];
const filterWelcomeTemplates = CodeLab ? CodeLab.filterWelcomeTemplates : null;
const CodeLabError = CodeLabLogger.CodeLabError;
const isCodeLabError = CodeLabLogger.isCodeLabError;
const createLogger = CodeLabLogger.createLogger;
const DEFAULT_LOGGER = CodeLabLogger.DEFAULT_LOGGER;
const LOG_PREFIX = CodeLabLogger.LOG_PREFIX;
const Logger = CodeLab ? CodeLab.Logger : CodeLabLogger;
const html = CodeLabHtml.html;
const raw = CodeLabHtml.raw;
const isSafeHtml = CodeLabHtml.isSafeHtml;
const escapeHtml = CodeLabHtml.escapeHtml;
const Html = CodeLab ? CodeLab.Html : CodeLabHtml;
const zip = CodeLabZip;
const createZip = CodeLabZip.createZip;
const extractZip = CodeLabZip.extractZip;
const extractZipAsync = CodeLabZip.extractZipAsync;
const extractZipDetailed = CodeLabZip.extractZipDetailed;
const isBinaryBytes = CodeLabZip.isBinaryBytes;
const stripCommonRootFolder = CodeLabZip.stripCommonRootFolder;
const computeCrc32 = CodeLabZip.computeCrc32;
const sanitizeZipPath = CodeLabZip.sanitizeZipPath;
const storage = CodeLabStorage;
const WorkspaceStorage = CodeLabStorage.WorkspaceStorage;
const createWorkspaceStorage = CodeLabStorage.createWorkspaceStorage;
const search = CodeLabSearch;
const searchInFiles = CodeLabSearch.searchInFiles;
const replaceInFiles = CodeLabSearch.replaceInFiles;
const matchesGlob = CodeLabSearch.matchesGlob;
const escapeRegex = CodeLabSearch.escapeRegex;
const applyPreserveCase = CodeLabSearch.applyPreserveCase;
const computeMatchReplacement = CodeLabSearch.computeMatchReplacement;
const normalizeSearchPath = CodeLabSearch.normalizeSearchPath;
const diagnostics = CodeLabDiagnostics;
const DiagnosticsStore = CodeLabDiagnostics.DiagnosticsStore;
const createDiagnosticsStore = CodeLabDiagnostics.createDiagnosticsStore;
const scm = CodeLabScm;
const createGitState = _lazyCreateGitState;
const computeGitStatus = _lazyComputeGitStatus;
const stageFile = _lazyStageFile;
const unstageFile = _lazyUnstageFile;
const commitChanges = _lazyCommitChanges;
const computeShortCommitHash = _lazyComputeShortCommitHash;

export {
  CodeLab,
  CodeLabWorkbench,
  CodeLabWorkbench as Workbench,
  CodeLabElement,
  CodeLabRuntime,
  CodeLabRuntime as Runtime,
  CodeLabShell,
  CodeLabShell as Shell,
  CodeLabTerminal,
  CodeLabTerminal as Terminal,
  mount,
  create,
  unmount,
  version,
  renderMarkdown,
  renderSimpleMarkdown,
  cloneRepo,
  extensions,
  CodeLabCsp,
  CodeLabLogger,
  Logger,
  CodeLabHtml,
  Html,
  html,
  raw,
  isSafeHtml,
  escapeHtml,
  CodeLabError,
  isCodeLabError,
  createLogger,
  DEFAULT_LOGGER,
  LOG_PREFIX,
  CodeLabZip,
  zip,
  createZip,
  extractZip,
  extractZipAsync,
  extractZipDetailed,
  isBinaryBytes,
  stripCommonRootFolder,
  computeCrc32,
  sanitizeZipPath,
  CodeLabStorage,
  storage,
  WorkspaceStorage,
  createWorkspaceStorage,
  CodeLabSearch,
  search,
  searchInFiles,
  replaceInFiles,
  matchesGlob,
  escapeRegex,
  applyPreserveCase,
  computeMatchReplacement,
  normalizeSearchPath,
  CodeLabDiagnostics,
  diagnostics,
  DiagnosticsStore,
  createDiagnosticsStore,
  CodeLabScm,
  scm,
  createGitState,
  computeGitStatus,
  stageFile,
  unstageFile,
  commitChanges,
  computeShortCommitHash,
  createPosixShell,
  cloneGitHubRepository,
  parseGitHubRepoUrl,
  GitHubCloneError,
  createTerminal,
  createPTYTerminalEngine,
  PTYTerminalEngine,
  executeInVirtualRuntime,
  executeInWorker,
  cancelWorkerExecution,
  destroyWorkerPool,
  clearReplSession,
  preloadNpmPackages,
  transpileTS,
  transpileForBrowser,
  createVirtualFs,
  createVirtualHttp,
  createVirtualNet,
  createVirtualPortTable,
  createVirtualWasi,
  executeWasiModule,
  WasiExitSignal,
  createSqliteDatabase,
  createWorkerRuntimeSource,
  CodeLabWorkbenchComponents,
  DEFAULT_WELCOME_TEMPLATES,
  WELCOME_TEMPLATE_CATEGORIES,
  filterWelcomeTemplates,
  CodeLabSql,
  CodeLabModular,
  CodeLabModular as Modular,
  sql,
  modular,
  ensureSqlPack,
  ensureSqlStudioPack,
  ensureSettingsDialog,
  ensureKeybindingsEditor,
  ensureUiDialogs,
  createSqlEditor,
  formatSql,
  tokenizeSql,
  highlightSql,
  completeSql,
  extractTableAliases,
  parseSqlEngineError,
  createCodeLabKernel,
  ServiceContainer,
  createServiceId,
  DisposableStore,
  Emitter,
  ConfigurationService,
  CommandRegistry,
  ContextKeyService,
  KeybindingService,
  ThemeService,
  PluginRegistry,
  FileSystemService,
  MemoryBackend,
  parseJsonc,
  validateJsonSchema
};
export default CodeLab;
`;

const RUNTIME_IIFE = `${BANNER}(function (root) {
  'use strict';
${loggerCode}
${npmSpecCode}
  if (typeof CodeLabNpmSpec !== 'undefined') root.CodeLabNpmSpec = CodeLabNpmSpec;
${runtimeCode}
  root.CodeLabRuntime = CodeLabRuntime;
  if (typeof window !== 'undefined') window.VirtualNodeRuntime = CodeLabRuntime;

  if (typeof module !== 'undefined' && module.exports) {
    module.exports = root.CodeLabRuntime;
  }
})(typeof globalThis !== 'undefined' ? globalThis : typeof window !== 'undefined' ? window : this);
`;

const RUNTIME_ESM = `${BANNER}const _root = typeof globalThis !== 'undefined' ? globalThis : typeof window !== 'undefined' ? window : {};
${loggerCode}
${npmSpecCode}
if (typeof CodeLabNpmSpec !== 'undefined') _root.CodeLabNpmSpec = CodeLabNpmSpec;
${runtimeCode}
_root.CodeLabRuntime = CodeLabRuntime;
if (typeof window !== 'undefined') window.VirtualNodeRuntime = CodeLabRuntime;

const VirtualBuffer = CodeLabRuntime.VirtualBuffer;
const VirtualCrypto = CodeLabRuntime.VirtualCrypto;
const VirtualZlib = CodeLabRuntime.VirtualZlib;
const VirtualPath = CodeLabRuntime.VirtualPath;
const VirtualOs = CodeLabRuntime.VirtualOs;
const VirtualAssert = CodeLabRuntime.VirtualAssert;
const EventEmitter = CodeLabRuntime.EventEmitter;
const VirtualUtil = CodeLabRuntime.VirtualUtil;
const VirtualUrl = CodeLabRuntime.VirtualUrl;
const VirtualQuerystring = CodeLabRuntime.VirtualQuerystring;
const VirtualStream = CodeLabRuntime.VirtualStream;
const VirtualStreamPromises = CodeLabRuntime.VirtualStreamPromises;
const VirtualStringDecoder = CodeLabRuntime.VirtualStringDecoder;
const VirtualDns = CodeLabRuntime.VirtualDns;
const createVirtualFs = CodeLabRuntime.createVirtualFs;
const createVirtualHttp = CodeLabRuntime.createVirtualHttp;
const createVirtualNet = CodeLabRuntime.createVirtualNet;
const transpileTS = CodeLabRuntime.transpileTS;
const transpileForBrowser = CodeLabRuntime.transpileForBrowser;
const preloadNpmPackages = CodeLabRuntime.preloadNpmPackages;
const createVirtualPortTable = CodeLabRuntime.createVirtualPortTable;
const createVirtualWasi = CodeLabRuntime.createVirtualWasi;
const executeWasiModule = CodeLabRuntime.executeWasiModule;
const WasiExitSignal = CodeLabRuntime.WasiExitSignal;
const createSqliteDatabase = CodeLabRuntime.createSqliteDatabase;
const executeInVirtualRuntime = CodeLabRuntime.executeInVirtualRuntime;
const createWorkerRuntimeSource = CodeLabRuntime.createWorkerRuntimeSource;
const cancelWorkerExecution = CodeLabRuntime.cancelWorkerExecution;
const destroyWorkerPool = CodeLabRuntime.destroyWorkerPool;
const clearReplSession = CodeLabRuntime.clearReplSession;
const executeInWorker = CodeLabRuntime.executeInWorker;

export {
  CodeLabRuntime,
  VirtualBuffer,
  VirtualCrypto,
  VirtualZlib,
  VirtualPath,
  VirtualOs,
  VirtualAssert,
  EventEmitter,
  VirtualUtil,
  VirtualUrl,
  VirtualQuerystring,
  VirtualStream,
  VirtualStreamPromises,
  VirtualStringDecoder,
  VirtualDns,
  createVirtualFs,
  createVirtualHttp,
  createVirtualNet,
  transpileTS,
  transpileForBrowser,
  preloadNpmPackages,
  createVirtualPortTable,
  createVirtualWasi,
  executeWasiModule,
  WasiExitSignal,
  createSqliteDatabase,
  executeInVirtualRuntime,
  createWorkerRuntimeSource,
  cancelWorkerExecution,
  destroyWorkerPool,
  clearReplSession,
  executeInWorker
};
export default CodeLabRuntime;
`;

const SHELL_IIFE = `${BANNER}(function (root) {
  'use strict';
${loggerCode}
${npmSpecCode}
  if (typeof CodeLabNpmSpec !== 'undefined') root.CodeLabNpmSpec = CodeLabNpmSpec;
${htmlCode}
  if (typeof CodeLabHtml !== 'undefined' && !root.CodeLabHtml) root.CodeLabHtml = CodeLabHtml;
${pathCode}
  if (typeof CodeLabPath !== 'undefined') root.CodeLabPath = CodeLabPath;
${scmCode}
  if (typeof CodeLabScm !== 'undefined') root.CodeLabScm = CodeLabScm;
${shellCode}
  root.CodeLabShell = CodeLabShell;
  root.createPosixShell = CodeLabShell.createPosixShell;
  root.PosixShell = CodeLabShell.PosixShell;
  root.parseShellCommand = CodeLabShell.parseShellCommand;
  root.tokenizeShell = CodeLabShell.tokenizeShell;
  root.COREUTILS = CodeLabShell.COREUTILS;
  root.createVirtualPortTable = CodeLabShell.createVirtualPortTable;
  root.parseGitHubRepoUrl = CodeLabShell.parseGitHubRepoUrl;
  root.cloneGitHubRepository = CodeLabShell.cloneGitHubRepository;

  if (typeof module !== 'undefined' && module.exports) {
    module.exports = root.CodeLabShell;
  }
})(typeof globalThis !== 'undefined' ? globalThis : typeof window !== 'undefined' ? window : this);
`;

const SHELL_ESM = `${BANNER}const _root = typeof globalThis !== 'undefined' ? globalThis : typeof window !== 'undefined' ? window : {};
${loggerCode}
${npmSpecCode}
if (typeof CodeLabNpmSpec !== 'undefined') _root.CodeLabNpmSpec = CodeLabNpmSpec;
${htmlCode}
if (typeof CodeLabHtml !== 'undefined' && !_root.CodeLabHtml) _root.CodeLabHtml = CodeLabHtml;
${pathCode}
if (typeof CodeLabPath !== 'undefined') _root.CodeLabPath = CodeLabPath;
${scmCode}
if (typeof CodeLabScm !== 'undefined') _root.CodeLabScm = CodeLabScm;
${shellCode}
_root.CodeLabShell = CodeLabShell;
_root.createPosixShell = CodeLabShell.createPosixShell;
_root.PosixShell = CodeLabShell.PosixShell;
_root.parseShellCommand = CodeLabShell.parseShellCommand;
_root.tokenizeShell = CodeLabShell.tokenizeShell;
_root.COREUTILS = CodeLabShell.COREUTILS;
_root.createVirtualPortTable = CodeLabShell.createVirtualPortTable;
_root.parseGitHubRepoUrl = CodeLabShell.parseGitHubRepoUrl;
_root.cloneGitHubRepository = CodeLabShell.cloneGitHubRepository;

const createPosixShell = CodeLabShell.createPosixShell;
const PosixShell = CodeLabShell.PosixShell;
const parseShellCommand = CodeLabShell.parseShellCommand;
const tokenizeShell = CodeLabShell.tokenizeShell;
const COREUTILS = CodeLabShell.COREUTILS;
const PosixPath = CodeLabShell.PosixPath;
const expandGlob = CodeLabShell.expandGlob;
const createVirtualPortTable = CodeLabShell.createVirtualPortTable;
const parseGitHubRepoUrl = CodeLabShell.parseGitHubRepoUrl;
const cloneGitHubRepository = CodeLabShell.cloneGitHubRepository;
const GitHubCloneError = CodeLabShell.GitHubCloneError;
const setGitHubToken = CodeLabShell.setGitHubToken;
const getGitHubToken = CodeLabShell.getGitHubToken;
const clearGitHubToken = CodeLabShell.clearGitHubToken;
const hasGitHubToken = CodeLabShell.hasGitHubToken;
const classifyGitHubApiResponse = CodeLabShell.classifyGitHubApiResponse;
const fetchGitHubRemote = CodeLabShell.fetchGitHubRemote;
const pullGitHubRemote = CodeLabShell.pullGitHubRemote;
const pushGitHubRemote = CodeLabShell.pushGitHubRemote;
const createGitHubPullRequest = CodeLabShell.createGitHubPullRequest;

export {
  CodeLabShell,
  createPosixShell,
  PosixShell,
  parseShellCommand,
  tokenizeShell,
  COREUTILS,
  PosixPath,
  expandGlob,
  createVirtualPortTable,
  parseGitHubRepoUrl,
  cloneGitHubRepository,
  GitHubCloneError,
  setGitHubToken,
  getGitHubToken,
  clearGitHubToken,
  hasGitHubToken,
  classifyGitHubApiResponse,
  fetchGitHubRemote,
  pullGitHubRemote,
  pushGitHubRemote,
  createGitHubPullRequest
};
export default CodeLabShell;
`;

const TERMINAL_IIFE = `${BANNER}(function (root) {
  'use strict';
${loggerCode}
${htmlCode}
  if (typeof CodeLabHtml !== 'undefined' && !root.CodeLabHtml) root.CodeLabHtml = CodeLabHtml;
${terminalCode}
  root.CodeLabTerminal = CodeLabTerminal;
  root.PTYTerminalEngine = CodeLabTerminal.PTYTerminalEngine;
  root.createPTYTerminalEngine = CodeLabTerminal.createPTYTerminalEngine;
  root.createTerminal = CodeLabTerminal.createTerminal;
  root.ansiToHtml = CodeLabTerminal.ansiToHtml;
  root.parseAnsiToHtml = CodeLabTerminal.parseAnsiToHtml;

  if (typeof module !== 'undefined' && module.exports) {
    module.exports = root.CodeLabTerminal;
  }
})(typeof globalThis !== 'undefined' ? globalThis : typeof window !== 'undefined' ? window : this);
`;

const TERMINAL_ESM = `${BANNER}const _root = typeof globalThis !== 'undefined' ? globalThis : typeof window !== 'undefined' ? window : {};
${loggerCode}
${htmlCode}
if (typeof CodeLabHtml !== 'undefined' && !_root.CodeLabHtml) _root.CodeLabHtml = CodeLabHtml;
${terminalCode}
_root.CodeLabTerminal = CodeLabTerminal;
_root.PTYTerminalEngine = CodeLabTerminal.PTYTerminalEngine;
_root.createPTYTerminalEngine = CodeLabTerminal.createPTYTerminalEngine;
_root.createTerminal = CodeLabTerminal.createTerminal;
_root.ansiToHtml = CodeLabTerminal.ansiToHtml;
_root.parseAnsiToHtml = CodeLabTerminal.parseAnsiToHtml;

const PTYTerminalEngine = CodeLabTerminal.PTYTerminalEngine;
const createTerminal = CodeLabTerminal.createTerminal;
const createPTYTerminalEngine = CodeLabTerminal.createPTYTerminalEngine;
const ansiToHtml = CodeLabTerminal.ansiToHtml;
const parseAnsiToHtml = CodeLabTerminal.parseAnsiToHtml;
const escapeHtml = CodeLabTerminal.escapeHtml;
const ANSI_CODE_MAP = CodeLabTerminal.ANSI_CODE_MAP;
const ansi256ToColor = CodeLabTerminal.ansi256ToColor;
const resolveAnsiControlCodes = CodeLabTerminal.resolveAnsiControlCodes;

export {
  CodeLabTerminal,
  PTYTerminalEngine,
  createTerminal,
  createPTYTerminalEngine,
  ansiToHtml,
  parseAnsiToHtml,
  escapeHtml,
  ANSI_CODE_MAP,
  ansi256ToColor,
  resolveAnsiControlCodes
};
export default CodeLabTerminal;
`;

const DTS_CONTENT = `/**
 * TypeScript Definitions for @innovatorved/code-lab v${PKG_VERSION}
 */

export interface CodeLabStep {
  id: string;
  title: string;
  concept?: string;
  targetFile?: string;
  targetSymbol?: string;
  instructions: string | string[];
  hint?: string;
  testNames?: string[];
  /** \`language: 'sh'\` + linux extension: shell script run as root in the guest when the step opens. */
  setup?: string;
  /** \`language: 'sh'\` + linux extension: shell script run as root on Verify; exit status 0 passes. */
  check?: string;
  /** Timeout for \`setup\` / \`check\` in milliseconds (default 15000, max 300000). */
  timeoutMs?: number;
}

export interface CodeLabTestError {
  name: string;
  message: string;
  stack: string;
  actual?: string;
  expected?: string;
  operator?: string;
}

export interface CodeLabTestResultItem {
  index: number;
  name: string;
  status: 'pass' | 'fail';
  passed: boolean;
  durationMs: number;
  error: CodeLabTestError | null;
}

export interface CodeLabFsSnapshotItem {
  path: string;
  size: number;
  isDirectory: boolean;
  mtimeMs: number;
  preview?: string;
  hexPreview?: string;
}

export interface CodeLabHttpTraceItem {
  protocol?: string;
  method?: string;
  port: number;
  url?: string;
  status?: number;
  durationMs: number;
}

export interface CodeLabExecutionOptions {
  files?: Record<string, string>;
  entry?: string;
  mode?: 'run' | 'test' | 'repl';
  replCode?: string;
  printReplResult?: boolean;
  testFilter?: string | string[] | null;
  timeoutMs?: number;
  maxOutputBytes?: number;
  maxConsoleCalls?: number;
  instanceId?: string;
  concurrent?: boolean;
  argv?: string[] | null;
  pid?: number;
  isBackground?: boolean;
  vfs?: any;
  activePortTable?: any;
  packages?: Record<string, any>;
  npmModules?: Record<string, any>;
  onStdout?: (text: string) => void;
  onStderr?: (text: string) => void;
  onTestResult?: (testResult: CodeLabTestResultItem) => void;
}

export interface CodeLabExecutionResult {
  ok: boolean;
  exitCode: number;
  durationMs: number;
  stdout: string;
  stderr: string;
  outputTruncated?: boolean;
  timedOut?: boolean;
  cancelled?: boolean;
  error?: { message: string; stack?: string };
  testResults: CodeLabTestResultItem[];
  testSummary?: {
    total: number;
    passed: number;
    failed: number;
  };
  fsSnapshot: CodeLabFsSnapshotItem[];
  httpTrace: CodeLabHttpTraceItem[];
  replValue?: string;
  replResult?: string;
}

export interface CodeLabCloneOptions {
  intoRoot?: boolean;
  targetDir?: string;
  branch?: string;
  depth?: number;
  maxFiles?: number;
  maxFileSize?: number;
  concurrency?: number;
  clearExisting?: boolean;
  signal?: AbortSignal;
}

/** Per-directive allowlists for the Web Preview Content-Security-Policy. */
export interface CodeLabPreviewCspSources {
  scriptSrc?: string[];
  styleSrc?: string[];
  imgSrc?: string[];
  fontSrc?: string[];
  connectSrc?: string[];
  mediaSrc?: string[];
  workerSrc?: string[];
  frameSrc?: string[];
}

export interface CodeLabPreviewCsp extends CodeLabPreviewCspSources {
  /**
   * - balanced (default) allows the CDNs the built-in preview server resolves
   *   bare imports to (jsDelivr, esm.sh), plus fonts.googleapis.com.
   * - strict blocks every remote host; only same-origin, data: and blob:.
   * - custom uses only the allowlists you provide.
   */
  mode?: 'strict' | 'balanced' | 'custom';
}

/** Payload emitted when a preview document violates its Content-Security-Policy. */
export interface CodeLabPreviewViolation {
  directive: string;
  blockedURI: string;
}

/**
 * Build, validate and describe Web Preview Content-Security-Policies.
 * Bundled into both the workbench and dist/preview-sw.js.
 */
export interface CodeLabCspAPI {
  buildPreviewPolicy(options?: {
    mode?: 'strict' | 'balanced' | 'custom';
    hostOrigin?: string;
    frameAncestors?: string;
  } & CodeLabPreviewCspSources): string;
  normalizePreviewCspConfig(raw: unknown): {
    mode: 'strict' | 'balanced' | 'custom';
    allow: CodeLabPreviewCspSources;
  };
  describePreviewNetwork(config: unknown): string[];
  buildPreviewShims(): string;
  normalizeOrigin(raw: unknown): string | null;
  PREVIEW_SHIM_MARKER: string;
}

export declare const CodeLabCsp: CodeLabCspAPI;

export type CodeLabLogLevel = 'debug' | 'info' | 'warn' | 'error';
export type LogLevel = CodeLabLogLevel;

export interface CodeLabLogSink {
  debug?: (...args: unknown[]) => void;
  info?: (...args: unknown[]) => void;
  warn?: (...args: unknown[]) => void;
  error?: (...args: unknown[]) => void;
}

export interface CodeLabLoggerOptions {
  logger?: CodeLabLogSink | null;
  debug?: boolean;
  prefix?: string;
}

export type CreateLoggerOptions = CodeLabLoggerOptions;

export interface CodeLabLogger {
  debug: (...args: unknown[]) => void;
  info: (...args: unknown[]) => void;
  warn: (...args: unknown[]) => void;
  error: (...args: unknown[]) => void;
}

export type Logger = CodeLabLogger;

export type CodeLabErrorCode =
  | 'E_SAVE'
  | 'E_PERSISTENCE'
  | 'E_INSTALL'
  | 'E_PREVIEW'
  | 'E_RUNTIME'
  | 'E_SHELL'
  | 'E_CLONE'
  | 'E_CONFIG';

export interface CodeLabErrorOptions {
  cause?: unknown;
  recoverable?: boolean;
  details?: Record<string, unknown>;
  context?: Record<string, unknown>;
}

export declare class CodeLabError extends Error {
  readonly code: CodeLabErrorCode;
  readonly options: CodeLabErrorOptions;
  readonly cause?: unknown;
  readonly recoverable: boolean;
  readonly details?: Record<string, unknown>;
  readonly context?: Record<string, unknown>;
  constructor(code: CodeLabErrorCode, message: string, options?: CodeLabErrorOptions);
}

export declare function isCodeLabError(value: unknown): value is CodeLabError;
export declare function createLogger(options?: CodeLabLoggerOptions): CodeLabLogger;
export declare const DEFAULT_LOGGER: CodeLabLogger;
export declare const LOG_PREFIX = '[code-lab]';

export interface SafeHtml {
  readonly __html: string;
  toString(): string;
}

export declare function escapeHtml(value: unknown): string;
export declare function raw(trustedHtml: string): SafeHtml;
export declare function isSafeHtml(value: unknown): value is SafeHtml;
export declare function html(strings: TemplateStringsArray, ...values: unknown[]): SafeHtml;

export interface ExtractZipOptions {
  skipBinary?: boolean;
  maxFileBytes?: number;
  maxTotalBytes?: number;
  stripCommonRoot?: boolean | 'auto';
}

export interface ExtractZipDetailedResult {
  files: Record<string, string>;
  skippedBinary: number;
  skippedOversized: number;
  skippedUnsafe: number;
  strippedRoot: string | null;
  totalEntries: number;
}

export declare function computeCrc32(data: string | Uint8Array | ArrayBuffer): number;
export declare function sanitizeZipPath(rawPath: string): string;
export declare function isBinaryBytes(data: Uint8Array | ArrayBuffer): boolean;
export declare function stripCommonRootFolder(
  files: Record<string, string>,
  mode?: boolean | 'auto'
): { files: Record<string, string>; strippedRoot: string | null };
export declare function createZip(files: Record<string, string | Uint8Array>): Uint8Array;
export declare function extractZip(
  data: Uint8Array | ArrayBuffer,
  options?: ExtractZipOptions
): Record<string, string> | Promise<Record<string, string>>;
export declare function extractZipAsync(
  data: Uint8Array | ArrayBuffer,
  options?: ExtractZipOptions
): Promise<Record<string, string>>;
export declare function extractZipDetailed(
  data: Uint8Array | ArrayBuffer,
  options?: ExtractZipOptions
): Promise<ExtractZipDetailedResult>;
export declare const CodeLabZip: {
  computeCrc32: typeof computeCrc32;
  sanitizeZipPath: typeof sanitizeZipPath;
  isBinaryBytes: typeof isBinaryBytes;
  stripCommonRootFolder: typeof stripCommonRootFolder;
  createZip: typeof createZip;
  extractZip: typeof extractZip;
  extractZipAsync: typeof extractZipAsync;
  extractZipDetailed: typeof extractZipDetailed;
};

export interface WorkspaceProjectData {
  id: string;
  name?: string;
  files?: Record<string, string>;
  updatedAt?: number;
  [key: string]: unknown;
}

export interface WorkspaceProjectSummary {
  id: string;
  name: string;
  updatedAt: number;
  fileCount: number;
}

export interface LocalHistoryEntry {
  id: string;
  workspaceId: string;
  filePath: string;
  content: string;
  timestamp: number;
  label?: string;
  source?: 'save' | 'autosave' | 'restore';
  size: number;
}

export interface SaveLocalHistoryInput {
  id?: string;
  workspaceId: string;
  filePath: string;
  content: string;
  timestamp?: number;
  label?: string;
  source?: 'save' | 'autosave' | 'restore';
}

export interface SaveLocalHistoryResult {
  ok: boolean;
  recorded: boolean;
  entry?: LocalHistoryEntry;
  backend: 'indexeddb' | 'memory';
  reason?: string;
}

export declare class WorkspaceStorage {
  constructor(options?: Record<string, unknown>);
  getBackendType(): 'indexeddb' | 'localstorage' | 'memory';
  saveProject(project: WorkspaceProjectData): Promise<boolean>;
  loadProject(id: string): Promise<WorkspaceProjectData | null>;
  listProjects(): Promise<WorkspaceProjectSummary[]>;
  deleteProject(id: string): Promise<boolean>;
  listLocalHistory(workspaceId: string, filePath: string): Promise<LocalHistoryEntry[]>;
  saveLocalHistoryEntry(input: SaveLocalHistoryInput): Promise<SaveLocalHistoryResult>;
  clearLocalHistory(workspaceId: string, filePath: string): Promise<boolean>;
}
export declare function createWorkspaceStorage(options?: Record<string, unknown>): WorkspaceStorage;
export declare const CodeLabStorage: {
  LOCAL_HISTORY_MAX_ENTRIES: number;
  LOCAL_HISTORY_MAX_BYTES: number;
  WorkspaceStorage: typeof WorkspaceStorage;
  createWorkspaceStorage: typeof createWorkspaceStorage;
};

export interface SearchOptions {
  query: string;
  caseSensitive?: boolean;
  wholeWord?: boolean;
  regex?: boolean;
  preserveCase?: boolean;
  targetFiles?: string[];
  excludeMatches?: Array<{ file: string; line: number; col: number }>;
  include?: string;
  exclude?: string;
}

export declare function searchInFiles(files: Record<string, string>, options: SearchOptions): any;
export declare function replaceInFiles(files: Record<string, string>, options: SearchOptions, replacement: string): any;
export declare function matchesGlob(filePath: string, globPattern?: string): boolean;
export declare function escapeRegex(literal: string): string;
export declare function applyPreserveCase(matchText: string, replacement: string): string;
export declare function computeMatchReplacement(matchText: string, query: string, replacement: string, options?: SearchOptions, context?: { lineText: string; matchIndex: number }): string;
export declare function normalizeSearchPath(rawPath: string): string;
export declare const CodeLabSearch: {
  searchInFiles: typeof searchInFiles;
  replaceInFiles: typeof replaceInFiles;
  matchesGlob: typeof matchesGlob;
  escapeRegex: typeof escapeRegex;
  applyPreserveCase: typeof applyPreserveCase;
  computeMatchReplacement: typeof computeMatchReplacement;
  normalizeSearchPath: typeof normalizeSearchPath;
};

export declare class DiagnosticsStore {
  add(item: any): void;
  remove(id: string): void;
  clear(source?: string): void;
  getAll(filter?: any): any[];
  getByFile(file: string): any[];
  subscribe(listener: (items: any[]) => void): () => void;
}
export declare function createDiagnosticsStore(): DiagnosticsStore;
export declare const CodeLabDiagnostics: {
  DiagnosticsStore: typeof DiagnosticsStore;
  createDiagnosticsStore: typeof createDiagnosticsStore;
};

export declare function createGitState(initialFiles?: Record<string, string>, branch?: string): any;
export declare function computeGitStatus(vfsFiles: Record<string, string>, repoRoot: string, gitState: any): any;
export declare function stageFile(path: string, vfsFiles: Record<string, string>, gitState: any): boolean;
export declare function unstageFile(path: string, gitState: any): boolean;
export declare function commitChanges(message: string, author: string | undefined, gitState: any): any;
export declare function computeShortCommitHash(input: string): string;
export declare const CodeLabScm: {
  createGitState: typeof createGitState;
  computeGitStatus: typeof computeGitStatus;
  stageFile: typeof stageFile;
  unstageFile: typeof unstageFile;
  commitChanges: typeof commitChanges;
  computeShortCommitHash: typeof computeShortCommitHash;
};

export interface CodeLabSaveStateEvent {
  state: 'saved' | 'failed';
  key: string;
  error?: CodeLabError;
}

export interface CodeLabOptions {
  /** Unique identifier used for localStorage persistence */
  id?: string;
  labId?: string;
  buildId?: string;
  /** Title displayed in the IDE header */
  title?: string;
  /** Subtitle / summary displayed in the guide panel when README.md is absent */
  summary?: string;
  /** Content-Security-Policy applied to Web Preview documents */
  previewCsp?: CodeLabPreviewCsp | 'strict' | 'balanced' | 'custom';
  /**
   * Origin used to serve previews from a different origin than the IDE.
   * Requires the preview relay (apps/preview-origin), which has not shipped
   * yet: the option is currently ignored with a console warning rather than
   * silently returning 503s.
   */
  previewOrigin?: string;
  /** Initial workbench mode ('guided' | 'sandbox') */
  mode?: 'guided' | 'sandbox';
  /** Initial workspace language ('js' | 'ts' | 'cpp' | 'py') */
  language?: 'js' | 'ts' | 'cpp' | 'py' | 'sql' | 'sh';
  lang?: 'js' | 'ts' | 'cpp' | 'py' | 'sql' | 'sh';
  /** Enabled languages in the language switcher */
  languages?: Array<'js' | 'ts' | 'cpp' | 'py' | 'sql' | 'sh'>;
  /** Explicit theme override ('dark' | 'light' | 'high-contrast' | 'auto') */
  theme?: 'dark' | 'light' | 'high-contrast' | 'auto';
  /** SQL dialect ('postgres' | 'sqlite') when running SQL queries or labs */
  sqlDialect?: 'postgres' | 'sqlite';
  /** SQL schema metadata for completions, hover badges, and verification */
  sqlSchema?: Record<string, any> | null;
  /** Pluggable async SQL query runner for Guided Labs and playgrounds */
  sqlRunner?: (request: any) => Promise<any> | any;
  /** Explicit SQL files maps */
  sqlFiles?: Record<string, string>;
  sqlSolutionFiles?: Record<string, string>;
  sqlStarterFiles?: Record<string, string>;
  /** Initial workspace/embed configuration overrides */
  /** Initial user-customizable settings (or locked overrides when \`lockSettings: true\`). */
  settings?: Record<string, any>;
  /** Initial Layer 2 user settings (editable in Settings UI). */
  userSettings?: Record<string, any>;
  /** Alias for \`userSettings\` default seed values. */
  defaultSettings?: Record<string, any>;
  /** Alias for \`settings\` configuration map. */
  config?: Record<string, any>;
  /** Locked Layer 4 setting overrides (cannot be changed via Settings UI). */
  overrides?: Record<string, any>;
  /** When true, \`settings\` is applied as locked Layer 4 overrides instead of editable user defaults. */
  lockSettings?: boolean;
  /** Show the JS/TS/C++/PY/SQL language switcher in the top toolbar. */
  showLanguageSelector?: boolean;
  /** Force showing or hiding the file explorer in single-file SQL mode */
  showExplorer?: boolean;
  /** Editor engine preference ('sql' | 'monaco') */
  editorEngine?: 'sql' | 'monaco';
  /** Set to false to disable localStorage persistence and use in-memory state only */
  persistState?: boolean;
  /** Explicitly opt in to running .codelab/tasks.json folderOpen tasks automatically on mount (default: false) */
  allowAutomaticTasks?: boolean;
  /** Custom log sink or logger instance */
  logger?: CodeLabLogSink | CodeLabLogger | null;
  /** Enable verbose debug logging */
  debug?: boolean;
  /** Shortcut for setting logger level */
  logLevel?: LogLevel;
  /** Public GitHub repository URL or owner/repo shorthand to automatically clone on mount */
  repo?: string;
  githubRepo?: string;
  /** Optional GitHub branch/tag/SHA to clone when repo is specified */
  branch?: string;
  /** Reference/solution files map (filename -> source content) */
  files?: Record<string, string>;
  /** Explicit reference solution files map (JavaScript) */
  solutionFiles?: Record<string, string>;
  /** Initial starter files map for guided mode (JavaScript) */
  starterFiles?: Record<string, string>;
  /** Explicit TypeScript files map for sandbox mode */
  tsFiles?: Record<string, string>;
  tsSolutionFiles?: Record<string, string>;
  /** Explicit TypeScript starter files map for guided mode */
  tsStarterFiles?: Record<string, string>;
  /** Explicit C++ files map for sandbox mode */
  cppFiles?: Record<string, string>;
  cppSolutionFiles?: Record<string, string>;
  /** Explicit C++ starter files map for guided mode */
  cppStarterFiles?: Record<string, string>;
  /** Explicit Python files map for sandbox mode */
  pyFiles?: Record<string, string>;
  pySolutionFiles?: Record<string, string>;
  /** Explicit Python starter files map for guided mode */
  pyStarterFiles?: Record<string, string>;
  /** Explicit shell-script files map for sandbox mode (\`language: 'sh'\`) */
  shFiles?: Record<string, string>;
  shSolutionFiles?: Record<string, string>;
  /** Explicit shell-script starter files map for guided mode */
  shStarterFiles?: Record<string, string>;
  /** Python toolchain configuration */
  python?: {
    preloadPackages?: string[];
    cdnBaseUrl?: string;
  };
  /** Modular extensions or plugins to install on mount */
  extensions?: Array<any>;
  plugins?: Array<any>;
  /** Ordered guided steps */
  steps?: CodeLabStep[];
  /** Guided configuration object */
  guided?: {
    starterFiles?: Record<string, string>;
    tsStarterFiles?: Record<string, string>;
    cppStarterFiles?: Record<string, string>;
    pyStarterFiles?: Record<string, string>;
    steps?: CodeLabStep[];
  };
  /** Initial active step index (0-based) */
  stepIndex?: number;
  /** Demo entry point file to execute on runDemo() (default: 'demo.js' / 'demo.ts') */
  entry?: string;
  /** Test suite entry point file to execute on runTests() (default: 'test.js' / 'test.ts') */
  testEntry?: string;
  testFile?: string;
  /** Label for the back button when onClose is provided */
  backLabel?: string;
  /** Custom Monaco AMD loader base URL */
  monacoUrl?: string;
  /** Optional Help menu link overrides (set any key to null or false to hide it) */
  helpLinks?: {
    documentation?: string | null | false;
    releaseNotes?: string | null | false;
    reportIssue?: string | null | false;
  };
  /** Callback fired when the back/close button is clicked */
  onClose?: () => void;
  /** Callback fired when a guided step passes all its testNames */
  onStepComplete?: (step: CodeLabStep, stepIndex: number) => void;
  /** Callback fired when all guided steps in the lab are completed */
  onLabComplete?: (labId: string) => void;
  /** Callback fired whenever runDemo() or runTests() finishes */
  onRun?: (result: CodeLabExecutionResult) => void;
  /** Callback fired when runTests() finishes */
  onTestResult?: (result: CodeLabExecutionResult) => void;
  /** Callback fired whenever a file is edited */
  onCodeChange?: (filename: string, code: string) => void;
}

export declare class CodeLabWorkbench {
  instanceId: string;
  container: HTMLElement;
  labId: string;
  title: string;
  summary: string;
  options: CodeLabOptions;
  files: Record<string, string>;
  openTabs: string[];
  activeFile: string | null;
  mode: 'guided' | 'sandbox';
  lang: 'js' | 'ts' | 'cpp' | 'py' | 'sql' | 'sh';
  enabledLanguages: Set<'js' | 'ts' | 'cpp' | 'py' | 'sql' | 'sh'>;
  sqlDialect: 'postgres' | 'sqlite';
  sqlSchema: Record<string, any> | null;
  lastSqlResult: Record<string, any> | null;
  kernel: any;
  configuration: any;
  commands: any;
  keybindings: any;
  themes: any;
  plugins: any;
  contextKeys: any;
  activeStepIndex: number;
  completedSteps: Set<string>;
  steps: CodeLabStep[];
  cursorPos: { lineNumber: number; column: number; ln: number; col: number };
  isRunning: boolean;
  isFullscreen: boolean;
  isZenMode: boolean;
  constructor(container: HTMLElement | string, options?: CodeLabOptions);
  runDemo(): Promise<void>;
  runTests(filterTestNames?: string | string[] | null): Promise<void>;
  verifyCurrentStep(payloadOverride?: any): Promise<void>;
  runSql(modeOverride?: 'run' | 'verify' | 'explain', payloadOverride?: any): Promise<any>;
  setSqlSchema(schema: Record<string, any> | null): this;
  setSqlDialect(dialect: 'postgres' | 'sqlite'): this;
  openSettings(): void;
  closeSettings(): void;
  openWorkspaceSettingsJson(): void;
  toggleZenMode(): boolean;
  importDroppedFiles(
    fileList: FileList | File[] | Array<{ file: File; relativePath: string }>,
    targetFolder?: string,
    options?: { stripCommonRoot?: boolean }
  ): Promise<string[]>;
  importDroppedDataTransfer(dataTransfer: DataTransfer, targetFolder?: string): Promise<string[]>;
  promptImportZip(): boolean;
  promptImportFolder(): boolean;
  runTask(idOrLabel: string): Promise<any>;
  registerPlugin(manifest: Record<string, any>): { dispose(): void };
  stopExecution(): void;
  cancelExecution(): void;
  selectStep(idx: number, shouldJump?: boolean): void;
  openFile(filename: string, symbolToFind?: string): void;
  closeTab(filename: string): void;
  closeOtherTabs(keepPath: string): void;
  closeAllTabs(): void;
  createFile(rawName: string): string | null;
  createFolder(rawFolderPath: string): boolean;
  renameFile(oldPath: string, newPath: string): boolean;
  renameFolder(oldPrefix: string, newPrefix: string): boolean;
  duplicateFile(path: string): string | null;
  moveFile(oldPath: string, newPath: string): boolean;
  movePath(sourcePath: string, targetFolder: string): boolean;
  startInlineCreate(type: 'file' | 'folder', folderPrefix?: string): void;
  startInlineRename(type: 'file' | 'folder', targetPath: string): void;
  startInlineRename(oldPath: string, isFolder?: boolean): void;
  promptNewFile(folderPrefix?: string): void;
  promptNewFolder(folderPrefix?: string): void;
  deleteFile(filename: string): boolean;
  deleteFolder(folderPrefix: string): boolean;
  setMode(newMode: 'guided' | 'sandbox'): void;
  setLanguage(newLang: 'js' | 'ts' | 'cpp' | 'py' | 'sql' | 'sh'): void;
  setTheme(nextTheme: 'dark' | 'light' | 'high-contrast' | 'auto'): this;
  getTheme(): 'dark' | 'light' | 'high-contrast' | 'auto';
  switchDrawerTab(tabName: 'tests' | 'terminal' | 'problems' | 'stdin' | 'ports' | 'network' | 'inspector' | 'preview' | 'sql-results' | 'observability' | string): void;
  configure(opts?: { mode?: 'guided' | 'sandbox'; lang?: 'js' | 'ts' | 'cpp' | 'py' | 'sql' | 'sh'; stepIndex?: number; onClose?: () => void }): void;
  runCode(): Promise<any>;
  runProject(): Promise<any>;
  runEntry(): Promise<any>;
  runActiveFile(): Promise<any>;
  shareSnapshot(): Promise<void>;
  formatActiveDocument(): Promise<void>;
  toggleWebPreview(): void;
  runSelectedCode(): Promise<any>;
  openCommandPalette(mode?: 'commands' | 'files'): void;
  closeCommandPalette(): void;
  openContextMenu(x: number, y: number, items: Array<{ label?: string; action?: () => void; danger?: boolean; separator?: boolean }>): void;
  closeContextMenu(): void;
  showPackagesModal(): void;
  addNpmPackage(rawSpec: string): void;
  showCloneRepoModal(): void;
  cloneRepo(repoUrlOrSlug: string, options?: CodeLabCloneOptions): Promise<any>;
  showSolutionModal(): void;
  showDiffModal(targetFile?: string, compareTarget?: 'solution' | 'starter'): void;
  applyReferenceSolution(): void;
  downloadFile(path?: string): { filename: string; content: string } | null;
  exportWorkspace(options?: { download?: boolean }): Record<string, any>;
  importWorkspace(snapshotOrJson: string | Record<string, any>): boolean;
  exportZip(options?: { download?: boolean; filename?: string }): Uint8Array | null;
  importZip(
    archiveBytes: Uint8Array,
    options?: { merge?: boolean; stripCommonRoot?: boolean | 'auto'; skipBinary?: boolean; showToast?: boolean }
  ): Promise<number>;
  importProjectZip(
    archiveBytes: Uint8Array,
    options?: { merge?: boolean; stripCommonRoot?: boolean | 'auto'; skipBinary?: boolean; showToast?: boolean }
  ): Promise<boolean>;
  showSearchModal(initialQuery?: string): void;
  showScmModal(): void;
  getDiagnostics(filter?: { file?: string; severity?: 'error' | 'warning' | 'info'; source?: string }): any[];
  showProblemsModal(): void;
  listTerminalSessions(): Array<{ id: string; name: string; active: boolean }>;
  createTerminalSession(name?: string): string;
  switchTerminalSession(id: string): boolean;
  closeTerminalSession(id: string): boolean;
  saveProjectToStorage(projectId?: string): Promise<boolean>;
  loadProjectFromStorage(projectId?: string): Promise<boolean>;
  getFiles(): Record<string, string>;
  setFiles(filesMap: Record<string, string>, options?: { merge?: boolean }): this;
  getFile(path: string): string | null;
  setFile(path: string, content: string, options?: { open?: boolean }): this;
  getOpenTabs(): string[];
  reset(): this;
  previewOrigin: string | null;
  previewCsp: { mode: 'strict' | 'balanced' | 'custom'; allow: CodeLabPreviewCspSources };
  logger: Logger;
  saveStatusState: 'saved' | 'failed';
  lastSaveError: CodeLabError | null;
  on(event: 'preview-violation', handler: (detail: CodeLabPreviewViolation) => void): () => void;
  on(event: 'save-state', handler: (detail: CodeLabSaveStateEvent) => void): () => void;
  on(event: 'error', handler: (detail: CodeLabError) => void): () => void;
  on(event: string, handler: (detail: any) => void): () => void;
  off(event: string, handler: (detail: any) => void): this;
  use(plugin: (workbench: CodeLabWorkbench, options?: any) => any, options?: any): this;
  closeModal(): void;
  resetLab(): void;
  toggleFullscreen(): void;
  destroy(): void;
}

export declare class CodeLabElement extends HTMLElement {
  static observedAttributes: string[];
  _instance: CodeLabWorkbench | null;
  getFiles(): Record<string, string>;
  setFiles(filesMap: Record<string, string>, options?: { merge?: boolean }): CodeLabWorkbench | undefined;
  getFile(path: string): string | null;
  setFile(path: string, content: string, options?: { open?: boolean }): CodeLabWorkbench | undefined;
  deleteFile(path: string): boolean;
  getOpenTabs(): string[];
  reset(): CodeLabWorkbench | undefined;
  on(event: string, handler: (detail: any) => void): (() => void) | undefined;
  off(event: string, handler: (detail: any) => void): CodeLabWorkbench | undefined;
  use(plugin: (workbench: CodeLabWorkbench, options?: any) => any, options?: any): CodeLabWorkbench | undefined;
  openCommandPalette(mode?: 'commands' | 'files'): void;
  showDiffModal(targetFile?: string, compareTarget?: 'solution' | 'starter'): void;
  exportWorkspace(options?: { download?: boolean }): Record<string, any> | null;
  importWorkspace(snapshotOrJson: string | Record<string, any>): boolean;
  exportZip(options?: { download?: boolean; filename?: string }): Uint8Array | null;
  importZip(
    archiveBytes: Uint8Array,
    options?: { merge?: boolean; stripCommonRoot?: boolean | 'auto'; skipBinary?: boolean; showToast?: boolean }
  ): Promise<number>;
  importProjectZip(
    archiveBytes: Uint8Array,
    options?: { merge?: boolean; stripCommonRoot?: boolean | 'auto'; skipBinary?: boolean; showToast?: boolean }
  ): Promise<boolean>;
  promptImportZip(): boolean;
  promptImportFolder(): boolean;
  showSearchModal(initialQuery?: string): void;
  showScmModal(): void;
  getDiagnostics(filter?: { file?: string; severity?: 'error' | 'warning' | 'info'; source?: string }): any[];
  showProblemsModal(): void;
  listTerminalSessions(): Array<{ id: string; name: string; active: boolean }>;
  createTerminalSession(name?: string): string | null;
  switchTerminalSession(id: string): boolean;
  closeTerminalSession(id: string): boolean;
  openSettings(): void;
  closeSettings(): void;
  openWorkspaceSettingsJson(): void;
  toggleZenMode(): boolean;
  importDroppedFiles(fileList: FileList | File[], targetFolder?: string): Promise<string[]>;
  runSql(modeOverride?: 'run' | 'verify' | 'explain', payloadOverride?: any): Promise<any>;
  setSqlSchema(schema: Record<string, any> | null): this;
  setSqlDialect(dialect: 'postgres' | 'sqlite'): this;
  runTask(idOrLabel: string): Promise<any>;
  registerPlugin(manifest: Record<string, any>): { dispose(): void };
  cloneRepo(repoUrlOrSlug: string, options?: CodeLabCloneOptions): Promise<any>;
}

export interface CodeLabRuntimeAPI {
  executeInVirtualRuntime(options?: CodeLabExecutionOptions): Promise<CodeLabExecutionResult>;
  executeInWorker(options?: CodeLabExecutionOptions): Promise<CodeLabExecutionResult>;
  cancelWorkerExecution(reason?: string, instanceId?: string): boolean;
  destroyWorkerPool(): void;
  preloadNpmPackages(files?: Record<string, string>, onProgress?: (pkg: string) => void): Promise<Record<string, string>>;
  preloadNpmPackages(files: Record<string, string> | undefined, existingCache: Map<string, string>, onProgress?: (pkg: string) => void): Promise<Record<string, string>>;
  transpileTS(source: string, filename?: string): string;
  transpileForBrowser(source: string, filename?: string): string;
  createVirtualFs(initialFiles?: Record<string, string>): any;
  createVirtualHttp(resourceTracker?: any, sharedTrace?: any[], activePortTable?: any): any;
  createVirtualNet(resourceTracker?: any, sharedTrace?: any[], activePortTable?: any): any;
  createVirtualPortTable(): any;
}

export declare const CodeLabRuntime: CodeLabRuntimeAPI;
export declare const executeInVirtualRuntime: CodeLabRuntimeAPI['executeInVirtualRuntime'];
export declare const executeInWorker: CodeLabRuntimeAPI['executeInWorker'];
export declare const cancelWorkerExecution: CodeLabRuntimeAPI['cancelWorkerExecution'];
export declare const destroyWorkerPool: CodeLabRuntimeAPI['destroyWorkerPool'];
export declare const preloadNpmPackages: CodeLabRuntimeAPI['preloadNpmPackages'];
export declare const transpileTS: CodeLabRuntimeAPI['transpileTS'];
export declare const transpileForBrowser: CodeLabRuntimeAPI['transpileForBrowser'];
export declare const createVirtualFs: CodeLabRuntimeAPI['createVirtualFs'];
export declare const createVirtualHttp: CodeLabRuntimeAPI['createVirtualHttp'];
export declare const createVirtualNet: CodeLabRuntimeAPI['createVirtualNet'];
export declare const createVirtualPortTable: CodeLabRuntimeAPI['createVirtualPortTable'];

export interface CodeLabShellAPI {
  createPosixShell(options?: any): any;
  PosixShell: any;
  parseShellCommand(cmd: string): any;
  tokenizeShell(cmd: string): any;
  COREUTILS: Record<string, any>;
  PosixPath: any;
  expandGlob(pattern: string, cwd: string, vfs: any): string[];
  createVirtualPortTable(): any;
  parseGitHubRepoUrl(input: string): {
    owner: string;
    repo: string;
    branch: string | null;
    commitSha: string | null;
    pullNumber: number | null;
    subpath: string | null;
    fullName: string;
    httpsUrl: string;
    gitUrl: string;
  } | null;
  cloneGitHubRepository(repoInput: string, vfs: any, options?: CodeLabCloneOptions): Promise<any>;
  GitHubCloneError: any;
}

export interface CodeLabTerminalAPI {
  PTYTerminalEngine: any;
  createTerminal(container?: HTMLElement | string | Record<string, any>, options?: any): any;
  createPTYTerminalEngine(container?: HTMLElement | string | Record<string, any>, options?: any): any;
  ansiToHtml(text: string): string;
  parseAnsiToHtml(text: string): string;
}

export declare const CodeLabShell: CodeLabShellAPI;
export declare const CodeLabTerminal: CodeLabTerminalAPI;
export declare const createPosixShell: CodeLabShellAPI['createPosixShell'];
export declare const parseGitHubRepoUrl: CodeLabShellAPI['parseGitHubRepoUrl'];
export declare const cloneGitHubRepository: CodeLabShellAPI['cloneGitHubRepository'];
export declare const GitHubCloneError: CodeLabShellAPI['GitHubCloneError'];
export declare const createTerminal: CodeLabTerminalAPI['createTerminal'];
export declare const createPTYTerminalEngine: CodeLabTerminalAPI['createPTYTerminalEngine'];
export declare const PTYTerminalEngine: any;

export interface CodeLabStatic {
  version: string;
  Workbench: typeof CodeLabWorkbench;
  CodeLabWorkbench: typeof CodeLabWorkbench;
  CodeLabElement: typeof CodeLabElement;
  Runtime: CodeLabRuntimeAPI;
  Shell: CodeLabShellAPI;
  Terminal: CodeLabTerminalAPI;
  create(container: HTMLElement | string, options?: CodeLabOptions): CodeLabWorkbench | null;
  mount(container: HTMLElement | string, options?: CodeLabOptions): CodeLabWorkbench | null;
  unmount(container: HTMLElement | string): void;
  cloneRepo(vfsOrWorkbench: any, repoInput: string, options?: CodeLabCloneOptions): Promise<any>;
  parseGitHubRepoUrl: CodeLabShellAPI['parseGitHubRepoUrl'];
  GitHubCloneError: CodeLabShellAPI['GitHubCloneError'];
  CodeLabError: typeof CodeLabError;
  isCodeLabError: typeof isCodeLabError;
  createLogger: typeof createLogger;
  Logger: {
    CodeLabError: typeof CodeLabError;
    isCodeLabError: typeof isCodeLabError;
    createLogger: typeof createLogger;
    DEFAULT_LOGGER: Logger;
    LOG_PREFIX: typeof LOG_PREFIX;
  };
  html: typeof html;
  raw: typeof raw;
  isSafeHtml: typeof isSafeHtml;
  escapeHtml: typeof escapeHtml;
  Html: {
    html: typeof html;
    raw: typeof raw;
    isSafeHtml: typeof isSafeHtml;
    escapeHtml: typeof escapeHtml;
  };
  sql: typeof CodeLabSql;
  CodeLabSql: typeof CodeLabSql;
  ensureSqlPack: typeof ensureSqlPack;
  ensureSqlStudioPack: typeof ensureSqlStudioPack;
  ensureSettingsDialog: typeof ensureSettingsDialog;
  ensureKeybindingsEditor: typeof ensureKeybindingsEditor;
  ensureUiDialogs: typeof ensureUiDialogs;
  createSqlEditor: typeof createSqlEditor;
  formatSql: typeof formatSql;
  parseSqlEngineError: typeof parseSqlEngineError;
  modular: any;
  createCodeLabKernel: (options?: any) => any;
  DEFAULT_WELCOME_TEMPLATES: readonly WelcomeTemplate[];
  WELCOME_TEMPLATE_CATEGORIES: readonly WelcomeTemplateCategory[];
  filterWelcomeTemplates: typeof filterWelcomeTemplates;
}

export type WelcomeTemplateCategory = 'Web' | 'Backend' | 'Data & SQL' | 'Python' | 'Systems';

export interface WelcomeTemplate {
  readonly id: string;
  readonly title: string;
  readonly description: string;
  readonly badge: string;
  readonly category: WelcomeTemplateCategory | string;
  readonly language: string;
  readonly entry: string;
  readonly files: Readonly<Record<string, string>>;
}

export declare const DEFAULT_WELCOME_TEMPLATES: readonly WelcomeTemplate[];
export declare const WELCOME_TEMPLATE_CATEGORIES: readonly WelcomeTemplateCategory[];
export declare function filterWelcomeTemplates<T extends Partial<WelcomeTemplate>>(
  templates: readonly T[],
  query?: string,
  category?: string
): T[];

export declare function ensureSqlPack(explicitUrl?: string): Promise<typeof CodeLabSql | null>;
export declare function ensureSqlStudioPack(explicitUrl?: string): Promise<Record<string, any> | null>;
export declare function ensureSettingsDialog(explicitUrl?: string): Promise<Record<string, any> | null>;
export declare function ensureKeybindingsEditor(explicitUrl?: string): Promise<Record<string, any> | null>;
export declare function ensureUiDialogs(explicitUrl?: string): Promise<Record<string, any> | null>;
export declare function createSqlEditor(containerEl: HTMLElement, options?: Record<string, any>): any;
export declare function formatSql(sql: string, options?: { dialect?: 'postgres' | 'sqlite'; indent?: number; keywordCase?: 'upper' | 'lower' | 'preserve' }): string;
export declare function tokenizeSql(sql: string, dialect?: 'postgres' | 'sqlite'): any[];
export declare function highlightSql(sql: string, dialect?: 'postgres' | 'sqlite', diagnostics?: readonly any[]): string;
export declare function completeSql(sql: string, cursorOffset: number, schema?: any, dialect?: 'postgres' | 'sqlite', maxItems?: number): any[];
export declare function extractTableAliases(sql: string, dialect?: 'postgres' | 'sqlite'): any;
export declare function parseSqlEngineError(error: unknown, sql: string, dialect?: 'postgres' | 'sqlite'): any;
export declare function normalizeSqlResultSet(raw: any, index?: number): any;
export declare function normalizeSqlResultSets(result: any): any[];
export declare function serializeSqlResultToCsv(resultSet: any, options?: Record<string, any>): string;
export declare function serializeSqlResultToJson(resultSet: any, options?: Record<string, any>): string;
export declare function serializeSqlResultToMarkdown(resultSet: any, options?: Record<string, any>): string;
export declare function createSqlResultsViewer(containerEl: HTMLElement, options?: Record<string, any>): any;
export declare const CodeLabSql: {
  createSqlEditor: typeof createSqlEditor;
  formatSql: typeof formatSql;
  tokenizeSql: typeof tokenizeSql;
  highlightSql: typeof highlightSql;
  completeSql: typeof completeSql;
  extractTableAliases: typeof extractTableAliases;
  parseSqlEngineError: typeof parseSqlEngineError;
  normalizeSqlResultSet: typeof normalizeSqlResultSet;
  normalizeSqlResultSets: typeof normalizeSqlResultSets;
  serializeSqlResultToCsv: typeof serializeSqlResultToCsv;
  serializeSqlResultToJson: typeof serializeSqlResultToJson;
  serializeSqlResultToMarkdown: typeof serializeSqlResultToMarkdown;
  createSqlResultsViewer: typeof createSqlResultsViewer;
  SQL_EDITOR_CSS: string;
  ensureSqlStylesInjected: (doc?: Document) => void;
};
export declare const CodeLabModular: any;
export declare const sql: typeof CodeLabSql;
export declare const modular: any;
export declare function createCodeLabKernel(options?: Record<string, any>): any;
export declare const ServiceContainer: any;
export declare const createServiceId: <T>(id: string) => { readonly id: string };
export declare const DisposableStore: any;
export declare const Emitter: any;
export declare const ConfigurationService: any;
export declare const CommandRegistry: any;
export declare const ContextKeyService: any;
export declare const KeybindingService: any;
export declare const ThemeService: any;
export declare const PluginRegistry: any;
export declare const FileSystemService: any;
export declare const MemoryBackend: any;
export declare const parseJsonc: <T = unknown>(raw: string) => { value: T | undefined; errors: readonly any[] };
export declare const validateJsonSchema: (value: unknown, schema: any, path?: string) => any[];

export declare const CodeLabWorkbenchComponents: any;
export declare const CodeLab: CodeLabStatic;
export default CodeLab;
`;

const SQL_UMD_BUNDLE = `/* @innovatorved/code-lab/sql v${PKG_VERSION} — Zero-WASM SQL Playground & Inline Editor */
(function (root) {
  'use strict';
${sqlIifeMinCode}
  var api = Object.assign({}, CodeLabSqlCore, { CodeLabSql: CodeLabSqlCore, default: CodeLabSqlCore });
  root.CodeLabSql = api;
  if (!root.CodeLab) {
    root.CodeLab = { version: '${PKG_VERSION}', createSqlEditor: api.createSqlEditor, sql: api, CodeLabSql: api };
  } else {
    root.CodeLab.createSqlEditor = api.createSqlEditor;
    root.CodeLab.sql = api;
    root.CodeLab.CodeLabSql = api;
  }
  if (typeof window !== 'undefined') {
    window.CodeLabSql = api;
    if (!window.CodeLab) {
      window.CodeLab = root.CodeLab;
    } else {
      window.CodeLab.createSqlEditor = api.createSqlEditor;
      window.CodeLab.sql = api;
      window.CodeLab.CodeLabSql = api;
    }
  }
  if (typeof module !== 'undefined' && module.exports) {
    module.exports = api;
  }
})(typeof globalThis !== 'undefined' ? globalThis : typeof window !== 'undefined' ? window : this);
`;

const SQL_ESM_BUNDLE = `/* @innovatorved/code-lab/sql v${PKG_VERSION} (ESM) */
${sqlIifeMinCode}
const CodeLabSql = CodeLabSqlCore;
const createSqlEditor = CodeLabSqlCore.createSqlEditor;
const formatSql = CodeLabSqlCore.formatSql;
const tokenizeSql = CodeLabSqlCore.tokenizeSql;
const highlightSql = CodeLabSqlCore.highlightSql;
const escapeSqlHtml = CodeLabSqlCore.escapeSqlHtml;
const getDialectKeywords = CodeLabSqlCore.getDialectKeywords;
const getSqlBuiltinFunctions = CodeLabSqlCore.getSqlBuiltinFunctions;
const extractTableAliases = CodeLabSqlCore.extractTableAliases;
const completeSql = CodeLabSqlCore.completeSql;
const parseSqlEngineError = CodeLabSqlCore.parseSqlEngineError;
const normalizeSqlResultSet = CodeLabSqlCore.normalizeSqlResultSet;
const normalizeSqlResultSets = CodeLabSqlCore.normalizeSqlResultSets;
const serializeSqlResultToCsv = CodeLabSqlCore.serializeSqlResultToCsv;
const serializeSqlResultToJson = CodeLabSqlCore.serializeSqlResultToJson;
const serializeSqlResultToMarkdown = CodeLabSqlCore.serializeSqlResultToMarkdown;
const createSqlResultsViewer = CodeLabSqlCore.createSqlResultsViewer;
const SQL_EDITOR_CSS = CodeLabSqlCore.SQL_EDITOR_CSS;
const ensureSqlStylesInjected = CodeLabSqlCore.ensureSqlStylesInjected;
const quoteSqlIdentifier = CodeLabSqlCore.quoteSqlIdentifier;
const resolveTableRowKey = CodeLabSqlCore.resolveTableRowKey;
const isIntegerSqlType = CodeLabSqlCore.isIntegerSqlType;
const isNumericSqlType = CodeLabSqlCore.isNumericSqlType;
const isBooleanSqlType = CodeLabSqlCore.isBooleanSqlType;
const validateCellValue = CodeLabSqlCore.validateCellValue;
const buildTableSelectQuery = CodeLabSqlCore.buildTableSelectQuery;
const buildTableDmlBatch = CodeLabSqlCore.buildTableDmlBatch;
if (typeof globalThis !== 'undefined') {
  globalThis.CodeLabSql = CodeLabSql;
  if (globalThis.CodeLab) {
    globalThis.CodeLab.createSqlEditor = createSqlEditor;
    globalThis.CodeLab.sql = CodeLabSql;
  }
}
export {
  CodeLabSql,
  createSqlEditor,
  formatSql,
  tokenizeSql,
  highlightSql,
  escapeSqlHtml,
  getDialectKeywords,
  getSqlBuiltinFunctions,
  extractTableAliases,
  completeSql,
  parseSqlEngineError,
  normalizeSqlResultSet,
  normalizeSqlResultSets,
  serializeSqlResultToCsv,
  serializeSqlResultToJson,
  serializeSqlResultToMarkdown,
  createSqlResultsViewer,
  SQL_EDITOR_CSS,
  ensureSqlStylesInjected,
  quoteSqlIdentifier,
  resolveTableRowKey,
  isIntegerSqlType,
  isNumericSqlType,
  isBooleanSqlType,
  validateCellValue,
  buildTableSelectQuery,
  buildTableDmlBatch
};
export default CodeLabSql;
`;

const SQL_DTS_CONTENT = [
  fs.readFileSync(path.join(PKG_DIR, 'packages/sql/src/types.ts'), 'utf8'),
  `export type SqlTokenType = 'keyword' | 'function' | 'type' | 'string' | 'number' | 'operator' | 'cast' | 'param' | 'identifier' | 'quoted-ident' | 'comment' | 'punctuation' | 'whitespace';`,
  `export interface SqlToken { readonly type: SqlTokenType; readonly value: string; readonly start: number; readonly end: number; }`,
  `export interface ParsedSqlContext { readonly aliases: ReadonlyMap<string, string>; readonly referencedTables: ReadonlySet<string>; readonly cteNames: ReadonlySet<string>; }`,
  `export declare function getDialectKeywords(dialect: SqlDialect): ReadonlySet<string>;`,
  `export declare function getSqlBuiltinFunctions(): ReadonlySet<string>;`,
  `export declare function tokenizeSql(sql: string, dialect?: SqlDialect): SqlToken[];`,
  `export declare function escapeSqlHtml(raw: string): string;`,
  `export declare function highlightSql(sql: string, dialect?: SqlDialect, diagnostics?: readonly SqlDiagnostic[]): string;`,
  `export declare function formatSql(sql: string, options?: SqlFormatOptions): string;`,
  `export declare function extractTableAliases(sql: string, dialect?: SqlDialect): ParsedSqlContext;`,
  `export declare function completeSql(sql: string, cursorOffset: number, schema?: SqlSchema | null, dialectOverride?: SqlDialect, maxItems?: number): SqlCompletionItem[];`,
  `export declare function parseSqlEngineError(error: unknown, sql: string, dialect?: SqlDialect): SqlDiagnostic;`,
  `export declare function normalizeSqlResultSet(raw: Pick<SqlResultSet, 'columns' | 'rows' | 'rowCount' | 'statement' | 'label' | 'execMs'>, index?: number): SqlNormalizedResultSet;`,
  `export declare function normalizeSqlResultSets(result: SqlRunnerResult | null | undefined): SqlNormalizedResultSet[];`,
  `export declare function serializeSqlResultToCsv(resultSet: Pick<SqlResultSet, 'columns' | 'rows' | 'rowCount'>, options?: SqlCsvSerializeOptions): string;`,
  `export declare function serializeSqlResultToJson(resultSet: Pick<SqlResultSet, 'columns' | 'rows' | 'rowCount'>, options?: SqlJsonSerializeOptions): string;`,
  `export declare function serializeSqlResultToMarkdown(resultSet: Pick<SqlResultSet, 'columns' | 'rows' | 'rowCount'>, options?: SqlMarkdownSerializeOptions): string;`,
  `export declare function createSqlResultsViewer(containerEl: HTMLElement, options?: SqlResultsViewerOptions): SqlResultsViewerInstance;`,
  `export declare const SQL_EDITOR_CSS: string;`,
  `export declare function ensureSqlStylesInjected(doc?: Document): void;`,
  `export declare function createSqlEditor(containerEl: HTMLElement, options?: SqlEditorOptions): SqlEditorInstance;`,
  `export declare const CodeLabSql: {`,
  `  createSqlEditor: typeof createSqlEditor;`,
  `  formatSql: typeof formatSql;`,
  `  tokenizeSql: typeof tokenizeSql;`,
  `  highlightSql: typeof highlightSql;`,
  `  escapeSqlHtml: typeof escapeSqlHtml;`,
  `  getDialectKeywords: typeof getDialectKeywords;`,
  `  getSqlBuiltinFunctions: typeof getSqlBuiltinFunctions;`,
  `  extractTableAliases: typeof extractTableAliases;`,
  `  completeSql: typeof completeSql;`,
  `  parseSqlEngineError: typeof parseSqlEngineError;`,
  `  normalizeSqlResultSet: typeof normalizeSqlResultSet;`,
  `  normalizeSqlResultSets: typeof normalizeSqlResultSets;`,
  `  serializeSqlResultToCsv: typeof serializeSqlResultToCsv;`,
  `  serializeSqlResultToJson: typeof serializeSqlResultToJson;`,
  `  serializeSqlResultToMarkdown: typeof serializeSqlResultToMarkdown;`,
  `  createSqlResultsViewer: typeof createSqlResultsViewer;`,
  `  SQL_EDITOR_CSS: string;`,
  `  ensureSqlStylesInjected: typeof ensureSqlStylesInjected;`,
  `};`,
  `export default CodeLabSql;`
].join('\n');

// Extract raw SQL CSS directly from packages/sql/src/styles.ts
let sqlCssContent = '';
const tmpSqlStylesPath = path.join(
  os.tmpdir(),
  `codelab-sql-styles-${process.pid}-${Date.now()}.cjs`
);
try {
  execFileSync(
    localBin('esbuild'),
    ['packages/sql/src/styles.ts', '--format=cjs', `--outfile=${tmpSqlStylesPath}`],
    { cwd: PKG_DIR }
  );
  const stylesMod = require(tmpSqlStylesPath);
  sqlCssContent = minifyCss((stylesMod && stylesMod.SQL_EDITOR_CSS) || '');
} catch (err) {
  throw new Error(`Failed to extract SQL_EDITOR_CSS: ${err.message}`);
} finally {
  fs.rmSync(tmpSqlStylesPath, { force: true });
}

fs.rmSync(DIST_DIR, { recursive: true, force: true });
fs.mkdirSync(DIST_DIR, { recursive: true });

// 1. Write to dist/*
fs.writeFileSync(path.join(DIST_DIR, 'code-lab.js'), IIFE_BUNDLE, 'utf8');
fs.writeFileSync(path.join(DIST_DIR, 'code-lab.esm.js'), ESM_BUNDLE, 'utf8');
fs.writeFileSync(path.join(DIST_DIR, 'code-lab-sql.umd.js'), SQL_UMD_BUNDLE, 'utf8');
fs.writeFileSync(path.join(DIST_DIR, 'code-lab-sql.esm.js'), SQL_ESM_BUNDLE, 'utf8');
const minSqlCss = execFileSync(localBin('esbuild'), ['--loader=css', '--minify'], {
  cwd: PKG_DIR,
  input: sqlCssContent,
  encoding: 'utf8'
}).replace(/\[data-cl-theme=(light|dark|high-contrast)\]/g, '[data-cl-theme="$1"]');
fs.writeFileSync(path.join(DIST_DIR, 'code-lab-sql.css'), minSqlCss, 'utf8');
fs.writeFileSync(path.join(DIST_DIR, 'code-lab-sql.d.ts'), SQL_DTS_CONTENT, 'utf8');
fs.writeFileSync(path.join(DIST_DIR, 'runtime.js'), RUNTIME_IIFE, 'utf8');
fs.writeFileSync(path.join(DIST_DIR, 'runtime.esm.js'), RUNTIME_ESM, 'utf8');
fs.writeFileSync(path.join(DIST_DIR, 'shell.js'), SHELL_IIFE, 'utf8');
fs.writeFileSync(path.join(DIST_DIR, 'shell.esm.js'), SHELL_ESM, 'utf8');
fs.writeFileSync(path.join(DIST_DIR, 'terminal.js'), TERMINAL_IIFE, 'utf8');
fs.writeFileSync(path.join(DIST_DIR, 'terminal.esm.js'), TERMINAL_ESM, 'utf8');
fs.writeFileSync(path.join(DIST_DIR, 'code-lab.d.ts'), DTS_CONTENT, 'utf8');

// 2. Copy CSS to dist/code-lab.css (xterm.css is embedded in dist/chunks/xterm-runtime.js)
if (fs.existsSync(cssPath)) {
  const mainCss = fs.readFileSync(cssPath, 'utf8');
  const minCss = execFileSync(localBin('esbuild'), ['--loader=css', '--minify'], {
    cwd: PKG_DIR,
    input: mainCss,
    encoding: 'utf8'
  }).replace(/\[data-cl-theme=(light|dark|high-contrast)\]/g, '[data-cl-theme="$1"]');
  fs.writeFileSync(path.join(DIST_DIR, 'code-lab.css'), minCss, 'utf8');
}

// 2b. Copy sample.html to dist/sample.html
const sampleHtmlPath = path.join(SRC_DIR, 'sample.html');
if (fs.existsSync(sampleHtmlPath)) {
  fs.copyFileSync(sampleHtmlPath, path.join(DIST_DIR, 'sample.html'));
}

// 2c. Build preview-sw.js: the shared CSP module + the worker script, so the
//     worker and the workbench can never disagree about the policy.
const previewSwPath = path.join(SRC_DIR, 'preview-sw.js');
if (fs.existsSync(previewSwPath)) {
  const swSource = fs.readFileSync(previewSwPath, 'utf8');
  const swBundle = `${BANNER}\n${cspCode}\n${swSource}`;
  fs.writeFileSync(path.join(DIST_DIR, 'preview-sw.js'), swBundle, 'utf8');
  const CLOUD_IDE_PUBLIC_ROOT = path.join(PKG_DIR, 'examples/cloud-ide/public');
  if (fs.existsSync(CLOUD_IDE_PUBLIC_ROOT)) {
    fs.writeFileSync(path.join(CLOUD_IDE_PUBLIC_ROOT, 'preview-sw.js'), swBundle, 'utf8');
  }
}

// 3. Build Extensions (guided-lab, javascript, typescript, cpp)
const EXT_DIR = path.join(DIST_DIR, 'extensions');
fs.mkdirSync(EXT_DIR, { recursive: true });

try {
  const umdFooter = (globalName) =>
    `--footer:js=if(typeof module!=="undefined"&&module.exports)module.exports=${globalName};if(typeof globalThis!=="undefined")globalThis.${globalName}=${globalName};`;
  const EXTENSIONS = [
    ['guided-lab', 'CodeLabGuidedLab'],
    ['javascript', 'CodeLabJavaScript'],
    ['typescript', 'CodeLabTypeScript'],
    ['cpp', 'CodeLabCpp'],
    ['python', 'CodeLabPython'],
    ['linux', 'CodeLabLinux']
  ];
  for (const [extName, globalName] of EXTENSIONS) {
    execFileSync(
      localBin('esbuild'),
      [
        `src/extensions/${extName}.ts`,
        '--bundle',
        '--minify',
        '--format=iife',
        `--global-name=${globalName}`,
        umdFooter(globalName),
        `--outfile=dist/extensions/${extName}.js`
      ],
      { stdio: 'inherit', cwd: PKG_DIR }
    );
    execFileSync(
      localBin('esbuild'),
      [
        `src/extensions/${extName}.ts`,
        '--bundle',
        '--minify',
        '--format=esm',
        `--outfile=dist/extensions/${extName}.esm.js`
      ],
      { stdio: 'inherit', cwd: PKG_DIR }
    );
  }
  console.log(
    '✓ Built dist/extensions/{guided-lab,javascript,typescript,cpp,python,linux}.{js,esm.js}'
  );
} catch (e) {
  console.error('Failed to bundle extensions:', e.message);
  process.exit(1);
}

// 3b. Bundle Zod schemas (the `./schemas` subpath export)
try {
  execFileSync(
    localBin('esbuild'),
    ['src/schemas.ts', '--bundle', '--minify', '--format=cjs', '--outfile=dist/schemas.js'],
    { stdio: 'inherit', cwd: PKG_DIR }
  );
  execFileSync(
    localBin('esbuild'),
    ['src/schemas.ts', '--bundle', '--minify', '--format=esm', '--outfile=dist/schemas.esm.js'],
    { stdio: 'inherit', cwd: PKG_DIR }
  );
  console.log('✓ Built dist/schemas.js & schemas.esm.js');
} catch (e) {
  console.error('Failed to bundle schemas:', e.message);
  process.exit(1);
}

// 3c. Build lazy runtime chunks (@xterm/xterm + adapter + CSS, isomorphic-git + buffer, split UI dialogs, diff-editor, intellisense, python-runtime, sql-studio, web-preview, scm-panel)
(async () => {
  const CHUNKS_DIR = path.join(DIST_DIR, 'chunks');
  fs.mkdirSync(CHUNKS_DIR, { recursive: true });
  try {
    const xtermCssPath = path.join(PKG_DIR, 'node_modules', '@xterm', 'xterm', 'css', 'xterm.css');
    const minXtermCss = fs.existsSync(xtermCssPath)
      ? minifyCss(fs.readFileSync(xtermCssPath, 'utf8'))
      : '';
    const webPreviewCssPath = path.join(SRC_DIR, 'workbench', 'web-preview.css');
    const minWebPreviewCss = fs.existsSync(webPreviewCssPath)
      ? minifyCss(fs.readFileSync(webPreviewCssPath, 'utf8')).replace(
          /\[data-cl-theme=(light|dark|high-contrast)\]/g,
          '[data-cl-theme="$1"]'
        )
      : '';
    const chunkFooterJs = (globalName) =>
      `if(typeof module!=="undefined"&&module.exports)module.exports=${globalName};if(typeof globalThis!=="undefined")globalThis.${globalName}=${globalName};`;
    // @xterm/xterm and @xterm/addon-search check `typeof globalThis.postMessage === "function"`
    // at module evaluation time and register `globalThis.addEventListener("message", ...)`.
    // In Bun, `globalThis.postMessage` exists and adding a `message` listener refs the event
    // loop indefinitely, causing Bun test processes to hang on exit. Temporarily hiding
    // `globalThis.postMessage` during chunk evaluation makes xterm fall back to `setTimeout`
    // (matching Node.js) with zero effect in browsers or Node.js.
    const xtermBunBannerJs =
      'var __clSavedPostMessage;var __clHideBunPostMessage=typeof process!=="undefined"&&!!(process.versions&&process.versions.bun)&&typeof globalThis!=="undefined"&&typeof globalThis.postMessage==="function";if(__clHideBunPostMessage){__clSavedPostMessage=globalThis.postMessage;try{globalThis.postMessage=undefined;}catch(_e){void _e;}}try{';
    const xtermBunFooterJs =
      '}finally{if(__clHideBunPostMessage){try{globalThis.postMessage=__clSavedPostMessage;}catch(_e){void _e;}}}' +
      chunkFooterJs('CodeLabXtermRuntime');
    const umbrellaExternalsPlugin = createUmbrellaExternalsPlugin(PKG_DIR);
    const CHUNKS = [
      {
        chunkName: 'xterm-runtime',
        globalName: 'CodeLabXtermRuntime',
        cssTargets: null,
        define: { __CODELAB_XTERM_CSS__: JSON.stringify(minXtermCss) },
        bannerJs: xtermBunBannerJs,
        footerJs: xtermBunFooterJs
      },
      {
        chunkName: 'isogit-runtime',
        globalName: 'CodeLabIsoGitRuntime',
        cssTargets: null,
        define: null,
        bannerJs: null,
        footerJs: null
      },
      {
        chunkName: 'settings-dialog',
        globalName: 'CodeLabSettingsDialog',
        cssTargets: ['SETTINGS_COMPONENT_CSS'],
        define: null,
        bannerJs: null,
        footerJs: null
      },
      {
        chunkName: 'keybindings-editor',
        globalName: 'CodeLabKeybindingsEditor',
        cssTargets: ['KEYBINDINGS_COMPONENT_CSS'],
        define: null,
        bannerJs: null,
        footerJs: null
      },
      {
        chunkName: 'diff-editor',
        globalName: 'CodeLabDiffEditor',
        cssTargets: null,
        define: null,
        bannerJs: null,
        footerJs: null
      },
      {
        chunkName: 'intellisense',
        globalName: 'CodeLabIntellisense',
        cssTargets: null,
        define: null,
        bannerJs: null,
        footerJs: null
      },
      {
        chunkName: 'python-runtime',
        globalName: 'CodeLabPythonRuntime',
        cssTargets: null,
        define: null,
        bannerJs: null,
        footerJs: null
      },
      {
        chunkName: 'sql-studio',
        globalName: 'CodeLabSqlStudio',
        cssTargets: ['SQL_EDITOR_CSS', 'SQL_STUDIO_CSS'],
        define: null,
        bannerJs: null,
        footerJs: null,
        entryOverride: 'packages/sql/src/studio-entry.ts'
      },
      {
        chunkName: 'web-preview',
        globalName: 'CodeLabWebPreview',
        cssTargets: null,
        define: { __CODELAB_WEB_PREVIEW_CSS__: JSON.stringify(minWebPreviewCss) },
        bannerJs: null,
        footerJs: null
      },
      {
        chunkName: 'scm-panel',
        globalName: 'CodeLabScmPanel',
        cssTargets: null,
        define: null,
        bannerJs: null,
        footerJs: null
      }
    ];
    const chunkMetafiles = [];
    for (const {
      chunkName,
      globalName,
      cssTargets,
      define,
      bannerJs,
      footerJs,
      entryOverride
    } of CHUNKS) {
      const buildOpts = {
        entryPoints: [path.join(PKG_DIR, entryOverride || `src/chunks/${chunkName}.ts`)],
        bundle: true,
        minify: true,
        format: 'iife',
        globalName,
        write: false,
        metafile: true,
        absWorkingDir: PKG_DIR,
        plugins: [umbrellaExternalsPlugin],
        footer: { js: footerJs || chunkFooterJs(globalName) }
      };
      if (define) {
        buildOpts.define = define;
      }
      if (bannerJs) {
        buildOpts.banner = { js: bannerJs };
      }
      const result = await esbuild.build(buildOpts);
      chunkMetafiles.push({ chunkName, metafile: result.metafile });
      let code = result.outputFiles[0].text;
      if (cssTargets && cssTargets.length > 0) {
        code = replaceInlineCssInBundle(code, cssTargets);
      }
      fs.writeFileSync(path.join(CHUNKS_DIR, `${chunkName}.js`), code, 'utf8');
    }
    assertNoUmbrellaDuplication(chunkMetafiles);
    console.log(
      '✓ Built dist/chunks/{xterm-runtime,isogit-runtime,settings-dialog,keybindings-editor,diff-editor,intellisense,python-runtime,sql-studio,web-preview,scm-panel}.js (0 B umbrella duplication)'
    );
  } catch (e) {
    console.error('Failed to bundle lazy runtime chunks:', e.message);
    process.exit(1);
  }

  // 4. Emit TypeScript Declarations (.d.ts)
  try {
    execFileSync(localBin('tsc'), ['--emitDeclarationOnly'], { stdio: 'inherit', cwd: PKG_DIR });
    // Because `src/modular-kernel.ts` imports workspace `packages/*/src`, `tsc`
    // infers common rootDir `.` and emits `src/*` declarations into `dist/src/*`.
    // Hoist `dist/src/**` up to `dist/**` so every `package.json#exports` `.d.ts`
    // target (`dist/runtime.d.ts`, `dist/extensions/*.d.ts`, etc.) resolves cleanly.
    const emittedSrcDir = path.join(DIST_DIR, 'src');
    if (fs.existsSync(emittedSrcDir)) {
      const hoistDir = (fromDir, toDir, depth) => {
        fs.mkdirSync(toDir, { recursive: true });
        for (const entry of fs.readdirSync(fromDir, { withFileTypes: true })) {
          const srcEntry = path.join(fromDir, entry.name);
          const dstEntry = path.join(toDir, entry.name);
          if (entry.isDirectory()) {
            hoistDir(srcEntry, dstEntry, depth + 1);
          } else if (entry.name.endsWith('.d.ts')) {
            let content = fs.readFileSync(srcEntry, 'utf8');
            const oldPrefix = '../'.repeat(depth + 1);
            const newPrefix = depth === 0 ? './' : '../'.repeat(depth);
            content = content
              .split(`'${oldPrefix}packages/`)
              .join(`'${newPrefix}packages/`)
              .split(`"${oldPrefix}packages/`)
              .join(`"${newPrefix}packages/`)
              .split(`'${oldPrefix}apps/`)
              .join(`'${newPrefix}apps/`)
              .split(`"${oldPrefix}apps/`)
              .join(`"${newPrefix}apps/`);
            fs.writeFileSync(dstEntry, content, 'utf8');
          } else {
            fs.copyFileSync(srcEntry, dstEntry);
          }
        }
      };
      hoistDir(emittedSrcDir, DIST_DIR, 0);
      fs.rmSync(emittedSrcDir, { recursive: true, force: true });
    }
    console.log('✓ Generated TypeScript declaration files in dist/');
  } catch (e) {
    console.error('tsc declaration emit failed:', e.message);
    process.exit(1);
  }

  // 5. Sync only the runtime assets Cloud IDE actually serves into examples/cloud-ide/public/dist
  const CLOUD_IDE_PUBLIC_ROOT = path.join(PKG_DIR, 'examples/cloud-ide/public');
  const CLOUD_IDE_PUBLIC_DIST = path.join(CLOUD_IDE_PUBLIC_ROOT, 'dist');
  if (fs.existsSync(CLOUD_IDE_PUBLIC_ROOT)) {
    fs.rmSync(CLOUD_IDE_PUBLIC_DIST, { recursive: true, force: true });
    fs.mkdirSync(CLOUD_IDE_PUBLIC_DIST, { recursive: true });
    const cloudIdeAssets = ['code-lab.js', 'code-lab.css', 'code-lab-sql.umd.js', 'preview-sw.js'];
    for (const asset of cloudIdeAssets) {
      const srcAsset = path.join(DIST_DIR, asset);
      if (fs.existsSync(srcAsset)) {
        fs.copyFileSync(srcAsset, path.join(CLOUD_IDE_PUBLIC_DIST, asset));
      }
    }
    // Sync lazy/opt-in extensions (cpp, python, linux) into /dist/extensions/
    fs.mkdirSync(path.join(CLOUD_IDE_PUBLIC_DIST, 'extensions'), { recursive: true });
    for (const extFile of ['cpp.js', 'python.js', 'linux.js']) {
      const srcExt = path.join(DIST_DIR, 'extensions', extFile);
      if (fs.existsSync(srcExt)) {
        fs.copyFileSync(srcExt, path.join(CLOUD_IDE_PUBLIC_DIST, 'extensions', extFile));
      }
    }
    // Sync lazy runtime chunks (@xterm/xterm, isomorphic-git, split UI dialogs, diff-editor, intellisense) into /dist/chunks/
    const srcChunksDir = path.join(DIST_DIR, 'chunks');
    if (fs.existsSync(srcChunksDir)) {
      const dstChunksDir = path.join(CLOUD_IDE_PUBLIC_DIST, 'chunks');
      fs.mkdirSync(dstChunksDir, { recursive: true });
      for (const chunkFile of fs.readdirSync(srcChunksDir)) {
        const srcChunk = path.join(srcChunksDir, chunkFile);
        if (fs.statSync(srcChunk).isFile()) {
          fs.copyFileSync(srcChunk, path.join(dstChunksDir, chunkFile));
        }
      }
    }
    console.log('✓ Synced runtime assets into examples/cloud-ide/public/dist/');
  }

  console.log(
    '✓ Built dist/code-lab.js (UMD/IIFE, ' +
      (Buffer.byteLength(IIFE_BUNDLE) / 1024).toFixed(1) +
      ' KB)'
  );
  console.log('✓ Built dist/code-lab-sql.{umd.js,esm.js,css,d.ts}');
  console.log('✓ Built dist/code-lab.esm.js (ESM)');
  console.log('✓ Built dist/runtime.js & runtime.esm.js');
  console.log('✓ Built dist/shell.js & shell.esm.js');
  console.log('✓ Built dist/terminal.js & terminal.esm.js');
  console.log('✓ Built dist/code-lab.d.ts');
  console.log('✓ Synced dist/code-lab.css');
  console.log('✓ Synced dist/sample.html');
  console.log('✓ Synced dist/preview-sw.js (Web Preview virtual loopback Service Worker)');
})().catch((err) => {
  console.error('Build failed:', err && err.message ? err.message : err);
  process.exit(1);
});
