#!/usr/bin/env node
'use strict';

/**
 * Regression suite for lazy-loaded heavy engines (@xterm/xterm, isomorphic-git)
 * and Zod-free standalone extension bundles (guided-lab, cpp, python).
 */

const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');
const { loadCodeLab, runtime, DIST } = require('./helpers/load');

const ROOT = path.resolve(__dirname, '..');

let passed = 0;
let failed = 0;
const failures = [];

async function test(name, fn) {
  try {
    await fn();
    passed++;
    console.log(`  \x1b[32m✓\x1b[0m ${name}`);
  } catch (err) {
    failed++;
    failures.push({ name, err });
    console.log(`  \x1b[31m✗\x1b[0m ${name}`);
    console.log(`    ${err && err.message ? err.message : err}`);
  }
}

(async () => {
  console.log('\n════════════════════════════════════════════════════════════════════════════');
  console.log('   Lazy Runtime Chunks & Zod-Free Extension Bundles Suite');
  console.log('════════════════════════════════════════════════════════════════════════════\n');

  await test('standalone extension bundles (guided-lab, cpp, python) do not bundle Zod', () => {
    for (const rel of [
      'extensions/guided-lab.js',
      'extensions/guided-lab.esm.js',
      'extensions/cpp.js',
      'extensions/cpp.esm.js',
      'extensions/python.js',
      'extensions/python.esm.js'
    ]) {
      const src = fs.readFileSync(path.join(DIST, rel), 'utf8');
      assert.ok(!/ZodError|\$ZodType/.test(src), `dist/${rel} must not bundle zod`);
    }
  });

  await test('dist/code-lab.js and dist/shell.js do not bundle zod, xterm, or isomorphic-git', () => {
    const mainSrc = fs.readFileSync(path.join(DIST, 'code-lab.js'), 'utf8');
    const shellSrc = fs.readFileSync(path.join(DIST, 'shell.js'), 'utf8');
    for (const [label, src] of [
      ['dist/code-lab.js', mainSrc],
      ['dist/shell.js', shellSrc]
    ]) {
      assert.ok(!/ZodError|\$ZodType/.test(src), `${label} must not bundle zod`);
      assert.ok(
        !/GitPackIndex|ObjectTypeError|CheckoutConflictError/.test(src),
        `${label} must not bundle isomorphic-git`
      );
      assert.ok(
        !/xterm-screen|BufferService|CoreBrowserService|SearchLineCache/.test(src),
        `${label} must not bundle @xterm/xterm or @xterm/addon-search`
      );
    }
  });

  await test('dist/code-lab.js, dist/code-lab.esm.js, and dist/code-lab.css do not inline deferred extensions, dialogs, workbench subsystems, or xterm.css', () => {
    const mainSrc = fs.readFileSync(path.join(DIST, 'code-lab.js'), 'utf8');
    const esmSrc = fs.readFileSync(path.join(DIST, 'code-lab.esm.js'), 'utf8');
    const cssSrc = fs.readFileSync(path.join(DIST, 'code-lab.css'), 'utf8');
    for (const [label, src] of [
      ['dist/code-lab.js', mainSrc],
      ['dist/code-lab.esm.js', esmSrc]
    ]) {
      assert.ok(
        !/CppToolchainManager|STANDARD_CPP20_HEADERS|BUILTIN_CPP_HEADERS/.test(src),
        `${label} must not inline src/extensions/cpp.ts`
      );
      assert.ok(
        !/PythonToolchainManager|BUILTIN_PYTHON_MODULES|PYTHON_COMPLETIONS_AND_HOVERS/.test(src),
        `${label} must not inline src/extensions/python.ts`
      );
      assert.ok(
        !/codelab-sql-styles|cl-sql-completions|cl-sql-gutter-fg|POSTGRES_KEYWORDS|SQLITE_KEYWORDS/.test(
          src
        ),
        `${label} must not inline packages/sql/src/*`
      );
      assert.ok(
        !/codelab-ui-settings-styles|cl-settings-reset-btn|cl-settings-category-tabs/.test(src),
        `${label} must not inline packages/ui/src/settings-dialog.ts`
      );
      assert.ok(
        !/cl-kb-recording|Press desired key combination|data-cl-kb-action="record"/.test(src),
        `${label} must not inline packages/ui/src/keybindings-editor.ts`
      );
      assert.ok(
        !/codelab-terminal--xterm|cl-xterm-exit-hint|RAW_REPLAY_MAX/.test(src),
        `${label} must not inline src/workbench/xterm-adapter.ts`
      );
      assert.ok(
        !/codelab-diff-fallback-row|cl-diff-layout-toggle-btn|cl-git-diff-stage-btn|cl-custom-diff-open-file-btn/.test(
          src
        ),
        `${label} must not inline src/workbench/diff-editor.ts`
      );
      assert.ok(
        !/declare namespace NodeJS|codelab-ata-cache|VOID_HTML_TAGS/.test(src),
        `${label} must not inline heavy src/workbench/intellisense.ts`
      );
      assert.ok(
        !/codelab-preview-chrome|codelab-net-toolbar|codelab-port-status--crashed|PREVIEW_SHIM_MARKER/.test(
          src
        ),
        `${label} must not inline Web Preview, Ports, Network Inspector, or src/csp.ts`
      );
      assert.ok(
        !/codelab-scm-commit-btn|cl-clone-repo-url|cl-conflict-accept-both|CONFLICT_MARKER_RE/.test(
          src
        ),
        `${label} must not inline Source Control, GitHub Clone, Merge Conflict, or src/scm.ts`
      );
    }
    assert.ok(
      !/(?:^|\})\.xterm(?:\{|\.focus\b|\.enable-mouse-events\b)|(?:^|\})\.xterm-char-measure-element\{/.test(
        cssSrc
      ) && !cssSrc.includes('The xterm.js authors'),
      'dist/code-lab.css must not inline @xterm/xterm/css/xterm.css'
    );
    assert.ok(
      !/\.cl-kb-modal\b|codelab-dialog--keybindings/.test(cssSrc),
      'dist/code-lab.css must not eagerly inline Keybindings Editor styles'
    );
    assert.ok(
      !/\.codelab-preview-chrome\{|\.codelab-net-toolbar\{|\.codelab-chaos-badge--warn\{/.test(
        cssSrc
      ),
      'dist/code-lab.css must not inline scoped Web Preview / Ports / Network CSS'
    );
  });

  await test('lazy runtime chunks (xterm, isogit, settings-dialog, keybindings-editor, diff-editor, intellisense, sql-studio, web-preview, scm-panel) are emitted in dist/chunks/ and synced to examples/cloud-ide', () => {
    loadCodeLab();
    for (const chunk of [
      'xterm-runtime.js',
      'isogit-runtime.js',
      'settings-dialog.js',
      'keybindings-editor.js',
      'diff-editor.js',
      'intellisense.js',
      'sql-studio.js',
      'web-preview.js',
      'scm-panel.js'
    ]) {
      const distChunk = path.join(DIST, 'chunks', chunk);
      assert.ok(fs.existsSync(distChunk), `Missing ${distChunk}`);
      assert.ok(fs.statSync(distChunk).size > 1024, `${chunk} unexpectedly small`);
      const cloudChunk = path.join(
        ROOT,
        'examples',
        'cloud-ide',
        'public',
        'dist',
        'chunks',
        chunk
      );
      assert.ok(fs.existsSync(cloudChunk), `Missing synced Cloud IDE chunk ${cloudChunk}`);
    }
    assert.equal(
      fs.existsSync(path.join(DIST, 'chunks', 'ui-dialogs.js')),
      false,
      'legacy coupled dist/chunks/ui-dialogs.js should not be emitted'
    );
    const xtermChunkSrc = fs.readFileSync(path.join(DIST, 'chunks', 'xterm-runtime.js'), 'utf8');
    assert.ok(
      /\bSearchAddon\b/.test(xtermChunkSrc),
      'dist/chunks/xterm-runtime.js must export SearchAddon'
    );
    const xtermMod = require(path.join(DIST, 'chunks', 'xterm-runtime.js'));
    assert.equal(
      typeof xtermMod.XtermTerminalEngine,
      'function',
      'dist/chunks/xterm-runtime.js must export XtermTerminalEngine'
    );
    assert.equal(
      typeof xtermMod.getXtermTheme,
      'function',
      'dist/chunks/xterm-runtime.js must export getXtermTheme'
    );
    assert.equal(
      typeof xtermMod.ensureXtermStylesInjected,
      'function',
      'dist/chunks/xterm-runtime.js must export ensureXtermStylesInjected'
    );
    assert.ok(
      typeof xtermMod.XTERM_CSS === 'string' && /\.xterm-viewport/.test(xtermMod.XTERM_CSS),
      'dist/chunks/xterm-runtime.js must embed minified xterm.css'
    );
    const settingsMod = require(path.join(DIST, 'chunks', 'settings-dialog.js'));
    assert.equal(
      typeof settingsMod.SettingsDialogController,
      'function',
      'dist/chunks/settings-dialog.js must export SettingsDialogController'
    );
    assert.equal(
      typeof settingsMod.ensureSettingsStylesInjected,
      'function',
      'dist/chunks/settings-dialog.js must export ensureSettingsStylesInjected'
    );
    const kbMod = require(path.join(DIST, 'chunks', 'keybindings-editor.js'));
    assert.equal(
      typeof kbMod.KeybindingsEditorController,
      'function',
      'dist/chunks/keybindings-editor.js must export KeybindingsEditorController'
    );
    assert.equal(
      typeof kbMod.ensureKeybindingsStylesInjected,
      'function',
      'dist/chunks/keybindings-editor.js must export ensureKeybindingsStylesInjected'
    );
    assert.ok(
      typeof kbMod.KEYBINDINGS_COMPONENT_CSS === 'string' &&
        /\.cl-kb-modal/.test(kbMod.KEYBINDINGS_COMPONENT_CSS),
      'dist/chunks/keybindings-editor.js must embed minified KEYBINDINGS_COMPONENT_CSS'
    );
    const diffMod = require(path.join(DIST, 'chunks', 'diff-editor.js'));
    assert.equal(
      typeof diffMod.CodeLabDiffEditorManager,
      'function',
      'dist/chunks/diff-editor.js must export CodeLabDiffEditorManager'
    );
    assert.equal(
      typeof diffMod.computeSimpleDiff,
      'function',
      'dist/chunks/diff-editor.js must export computeSimpleDiff'
    );
    const intelMod = require(path.join(DIST, 'chunks', 'intellisense.js'));
    assert.equal(
      typeof intelMod.initializeMonacoIntelligence,
      'function',
      'dist/chunks/intellisense.js must export initializeMonacoIntelligence'
    );
    assert.equal(
      typeof intelMod.syncTsConfigToMonaco,
      'function',
      'dist/chunks/intellisense.js must export syncTsConfigToMonaco'
    );
    assert.equal(
      typeof intelMod.WorkspaceAtaController,
      'function',
      'dist/chunks/intellisense.js must export WorkspaceAtaController'
    );
    assert.equal(
      typeof intelMod.extractDocumentSymbols,
      'function',
      'dist/chunks/intellisense.js must export extractDocumentSymbols'
    );
    const sqlStudioMod = require(path.join(DIST, 'chunks', 'sql-studio.js'));
    assert.equal(
      typeof sqlStudioMod.renderSqlSchemaTreeHtml,
      'function',
      'dist/chunks/sql-studio.js must export renderSqlSchemaTreeHtml'
    );
    assert.equal(
      typeof sqlStudioMod.renderSqlResultsDrawerHtml,
      'function',
      'dist/chunks/sql-studio.js must export renderSqlResultsDrawerHtml'
    );
    assert.equal(
      typeof sqlStudioMod.ensureSqlStudioStylesInjected,
      'function',
      'dist/chunks/sql-studio.js must export ensureSqlStudioStylesInjected'
    );
    assert.ok(
      typeof sqlStudioMod.SQL_STUDIO_CSS === 'string' &&
        /\.cl-sql-schema-tree/.test(sqlStudioMod.SQL_STUDIO_CSS) &&
        !sqlStudioMod.SQL_STUDIO_CSS.includes('\n  '),
      'dist/chunks/sql-studio.js must embed minified SQL_STUDIO_CSS'
    );
    const previewMod = require(path.join(DIST, 'chunks', 'web-preview.js'));
    assert.ok(
      previewMod.WEB_PREVIEW_METHODS &&
        typeof previewMod.WEB_PREVIEW_METHODS._renderWebPreview === 'function' &&
        typeof previewMod.WEB_PREVIEW_METHODS._renderPortsPanel === 'function' &&
        typeof previewMod.WEB_PREVIEW_METHODS._renderNetworkPanel === 'function',
      'dist/chunks/web-preview.js must export WEB_PREVIEW_METHODS'
    );
    assert.equal(
      typeof previewMod.ensureWebPreviewStylesInjected,
      'function',
      'dist/chunks/web-preview.js must export ensureWebPreviewStylesInjected'
    );
    assert.ok(
      typeof previewMod.WEB_PREVIEW_CSS === 'string' &&
        /\.codelab-preview-chrome/.test(previewMod.WEB_PREVIEW_CSS),
      'dist/chunks/web-preview.js must embed minified Web Preview CSS'
    );
    assert.ok(
      previewMod.CodeLabCsp && typeof previewMod.CodeLabCsp.buildPreviewPolicy === 'function',
      'dist/chunks/web-preview.js must export CodeLabCsp'
    );
    const scmPanelSrc = fs.readFileSync(path.join(DIST, 'chunks', 'scm-panel.js'), 'utf8');
    assert.ok(
      !/GitPackIndex|ObjectTypeError|CheckoutConflictError/.test(scmPanelSrc),
      'dist/chunks/scm-panel.js must not bundle isomorphic-git'
    );
    const scmPanelMod = require(path.join(DIST, 'chunks', 'scm-panel.js'));
    assert.ok(
      scmPanelMod.SCM_PANEL_METHODS &&
        typeof scmPanelMod.SCM_PANEL_METHODS._renderScmSidebar === 'function' &&
        typeof scmPanelMod.SCM_PANEL_METHODS.cloneRepo === 'function' &&
        typeof scmPanelMod.SCM_PANEL_METHODS.showCloneRepoModal === 'function' &&
        typeof scmPanelMod.SCM_PANEL_METHODS.pullGitHubChanges === 'function' &&
        typeof scmPanelMod.SCM_PANEL_METHODS._registerMergeConflictCodeLens === 'function',
      'dist/chunks/scm-panel.js must export SCM_PANEL_METHODS'
    );
    assert.ok(
      scmPanelMod.CodeLabScm && typeof scmPanelMod.CodeLabScm.createGitState === 'function',
      'dist/chunks/scm-panel.js must export CodeLabScm'
    );
  });

  await test('dist/code-lab-sql.umd.js and dist/code-lab-sql.esm.js exclude studio exports and duplicate inline CSS', () => {
    const umdSrc = fs.readFileSync(path.join(DIST, 'code-lab-sql.umd.js'), 'utf8');
    const esmSrc = fs.readFileSync(path.join(DIST, 'code-lab-sql.esm.js'), 'utf8');
    for (const [label, src] of [
      ['dist/code-lab-sql.umd.js', umdSrc],
      ['dist/code-lab-sql.esm.js', esmSrc]
    ]) {
      assert.ok(
        !/renderSqlSchemaTreeHtml|renderSqlResultsDrawerHtml|dispatchSqlStudioClick|dispatchSqlStudioAction|introspectSqliteSchema/.test(
          src
        ),
        `${label} must not bundle packages/sql/src/studio.ts exports`
      );
      assert.ok(
        !/SQL_STUDIO_CSS|\.cl-sql-schema-tree|\.cl-sql-history-list/.test(src),
        `${label} must not bundle SQL_STUDIO_CSS`
      );
      assert.ok(
        !/\.cl-sql-root\{|\.cl-sql-gutter\{|--cl-sql-bg:/.test(src),
        `${label} must not duplicate inline SQL_EDITOR_CSS (served via dist/code-lab-sql.css)`
      );
    }

    const sqlMod = require(path.join(DIST, 'code-lab-sql.umd.js'));
    assert.equal(sqlMod.renderSqlSchemaTreeHtml, undefined);
    assert.equal(sqlMod.renderSqlResultsDrawerHtml, undefined);
    assert.equal(sqlMod.SQL_STUDIO_CSS, undefined);
    assert.equal(sqlMod.SQL_EDITOR_CSS, '');
    assert.equal(typeof sqlMod.ensureSqlStylesInjected, 'function');
  });

  await test('built SQL_EDITOR_CSS, SQL_STUDIO_CSS, and SETTINGS_COMPONENT_CSS are minified and shrink by >= 4.30 KB raw', () => {
    const sqlSrc = fs.readFileSync(path.join(ROOT, 'packages/sql/src/styles.ts'), 'utf8');
    const settingsSrc = fs.readFileSync(
      path.join(ROOT, 'packages/ui/src/settings-dialog.ts'),
      'utf8'
    );
    const sqlMatch = /export const SQL_EDITOR_CSS\s*=\s*`([\s\S]*?)`;/.exec(sqlSrc);
    const sqlStudioMatch = /export const SQL_STUDIO_CSS\s*=\s*`([\s\S]*?)`;/.exec(sqlSrc);
    const settingsMatch = /export const SETTINGS_COMPONENT_CSS\s*=\s*`([\s\S]*?)`;/.exec(
      settingsSrc
    );
    assert.ok(sqlMatch, 'Expected SQL_EDITOR_CSS template literal in source');
    assert.ok(sqlStudioMatch, 'Expected SQL_STUDIO_CSS template literal in source');
    assert.ok(settingsMatch, 'Expected SETTINGS_COMPONENT_CSS template literal in source');

    const sqlStudioMod = require(path.join(DIST, 'chunks', 'sql-studio.js'));
    const settingsMod = require(path.join(DIST, 'chunks', 'settings-dialog.js'));
    assert.equal(typeof sqlStudioMod.SQL_EDITOR_CSS, 'string');
    assert.equal(typeof sqlStudioMod.SQL_STUDIO_CSS, 'string');
    assert.equal(typeof settingsMod.SETTINGS_COMPONENT_CSS, 'string');
    assert.ok(
      sqlStudioMod.SQL_EDITOR_CSS.length > 0 && !sqlStudioMod.SQL_EDITOR_CSS.includes('\n  ')
    );
    assert.ok(
      sqlStudioMod.SQL_STUDIO_CSS.length > 0 && !sqlStudioMod.SQL_STUDIO_CSS.includes('\n  ')
    );
    assert.ok(
      settingsMod.SETTINGS_COMPONENT_CSS.length > 0 &&
        !settingsMod.SETTINGS_COMPONENT_CSS.includes('\n  ')
    );

    const rawSourceBytes =
      Buffer.byteLength(sqlMatch[1], 'utf8') +
      Buffer.byteLength(sqlStudioMatch[1], 'utf8') +
      Buffer.byteLength(settingsMatch[1], 'utf8');
    const builtBytes =
      Buffer.byteLength(sqlStudioMod.SQL_EDITOR_CSS, 'utf8') +
      Buffer.byteLength(sqlStudioMod.SQL_STUDIO_CSS, 'utf8') +
      Buffer.byteLength(settingsMod.SETTINGS_COMPONENT_CSS, 'utf8');
    const savedKb = (rawSourceBytes - builtBytes) / 1024;
    assert.ok(savedKb >= 4.3, `Expected >= 4.30 KB raw CSS savings, got ${savedKb.toFixed(2)} KB`);
  });

  await test('esbuild metafile audit confirms 0 B umbrella duplication across all lazy chunks and fails if an umbrella module is re-bundled', async () => {
    const esbuild = require('esbuild');
    const {
      createUmbrellaExternalsPlugin,
      auditLazyChunkMetafiles,
      assertNoUmbrellaDuplication
    } = require(path.join(ROOT, 'tools', 'chunk-externals.js'));

    const plugin = createUmbrellaExternalsPlugin(ROOT);
    const chunkNames = [
      'xterm-runtime',
      'isogit-runtime',
      'settings-dialog',
      'keybindings-editor',
      'diff-editor',
      'intellisense'
    ];
    const metafiles = [];
    for (const chunkName of chunkNames) {
      const res = await esbuild.build({
        entryPoints: [path.join(ROOT, `src/chunks/${chunkName}.ts`)],
        bundle: true,
        minify: true,
        format: 'iife',
        write: false,
        metafile: true,
        absWorkingDir: ROOT,
        plugins: [plugin],
        define: { __CODELAB_XTERM_CSS__: '""' }
      });
      metafiles.push({ chunkName, metafile: res.metafile });
    }
    const report = assertNoUmbrellaDuplication(metafiles);
    assert.equal(report.totalDuplicatedBytes, 0);
    assert.deepEqual(report.duplicates, []);

    // Negative test: building diff-editor without the externals plugin must be caught
    const unexternalized = await esbuild.build({
      entryPoints: [path.join(ROOT, 'src/chunks/diff-editor.ts')],
      bundle: true,
      minify: true,
      format: 'iife',
      write: false,
      metafile: true,
      absWorkingDir: ROOT
    });
    const badReport = auditLazyChunkMetafiles([
      { chunkName: 'diff-editor', metafile: unexternalized.metafile }
    ]);
    assert.ok(
      badReport.totalDuplicatedBytes > 0 && badReport.duplicates.length > 0,
      'auditLazyChunkMetafiles must detect duplicated umbrella modules when plugin is omitted'
    );
    assert.throws(
      () =>
        assertNoUmbrellaDuplication([
          { chunkName: 'diff-editor', metafile: unexternalized.metafile }
        ]),
      /Lazy chunk duplication detected/
    );
  });

  await test('lazy chunk virtual global shims throw a clear diagnostic error when dist/code-lab.js globals are absent', () => {
    for (const [chunkFile, expectedGlobal] of [
      ['diff-editor.js', 'CodeLabWorkbenchComponents'],
      ['intellisense.js', 'CodeLabWorkbenchComponents'],
      ['settings-dialog.js', 'CodeLabModular'],
      ['keybindings-editor.js', 'CodeLabModular'],
      ['xterm-runtime.js', 'CodeLabTerminalLineController']
    ]) {
      const code = fs.readFileSync(path.join(DIST, 'chunks', chunkFile), 'utf8');
      const isolatedCtx = vm.createContext({
        console,
        setTimeout,
        clearTimeout,
        queueMicrotask,
        navigator: { userAgent: 'Mozilla/5.0', platform: 'Linux', language: 'en-US' },
        process: { versions: { node: '22.0.0' }, platform: 'linux', env: {} }
      });
      isolatedCtx.globalThis = isolatedCtx;
      isolatedCtx.window = isolatedCtx;
      assert.throws(
        () => vm.runInContext(code, isolatedCtx, { filename: chunkFile }),
        new RegExp(
          `requires globalThis\\.(?:${expectedGlobal}|CodeLab\\w+) to be initialized by dist/code-lab\\.js`
        ),
        `${chunkFile} must throw clear diagnostic error when umbrella globals are missing`
      );
    }
  });

  await test('built SQL_EDITOR_CSS, SETTINGS_COMPONENT_CSS, and KEYBINDINGS_COMPONENT_CSS are minified and shrink by >= 6.00 KB raw', () => {
    loadCodeLab();
    const sqlSrc = fs.readFileSync(path.join(ROOT, 'packages/sql/src/styles.ts'), 'utf8');
    const settingsSrc = fs.readFileSync(
      path.join(ROOT, 'packages/ui/src/settings-dialog.ts'),
      'utf8'
    );
    const kbSrc = fs.readFileSync(path.join(ROOT, 'packages/ui/src/keybindings-editor.ts'), 'utf8');
    const sqlMatch = /export const SQL_EDITOR_CSS\s*=\s*`([\s\S]*?)`;/.exec(sqlSrc);
    const sqlStudioMatch = /export const SQL_STUDIO_CSS\s*=\s*`([\s\S]*?)`;/.exec(sqlSrc);
    const settingsMatch = /export const SETTINGS_COMPONENT_CSS\s*=\s*`([\s\S]*?)`;/.exec(
      settingsSrc
    );
    const kbMatch = /export const KEYBINDINGS_COMPONENT_CSS\s*=\s*`([\s\S]*?)`;/.exec(kbSrc);
    assert.ok(sqlMatch, 'Expected SQL_EDITOR_CSS template literal in source');
    assert.ok(sqlStudioMatch, 'Expected SQL_STUDIO_CSS template literal in source');
    assert.ok(settingsMatch, 'Expected SETTINGS_COMPONENT_CSS template literal in source');
    assert.ok(kbMatch, 'Expected KEYBINDINGS_COMPONENT_CSS template literal in source');

    const sqlStudioMod = require(path.join(DIST, 'chunks', 'sql-studio.js'));
    const settingsMod = require(path.join(DIST, 'chunks', 'settings-dialog.js'));
    const kbMod = require(path.join(DIST, 'chunks', 'keybindings-editor.js'));
    assert.equal(typeof sqlStudioMod.SQL_EDITOR_CSS, 'string');
    assert.equal(typeof sqlStudioMod.SQL_STUDIO_CSS, 'string');
    assert.equal(typeof settingsMod.SETTINGS_COMPONENT_CSS, 'string');
    assert.equal(typeof kbMod.KEYBINDINGS_COMPONENT_CSS, 'string');
    assert.ok(
      sqlStudioMod.SQL_EDITOR_CSS.length > 0 && !sqlStudioMod.SQL_EDITOR_CSS.includes('\n  ')
    );
    assert.ok(
      sqlStudioMod.SQL_STUDIO_CSS.length > 0 && !sqlStudioMod.SQL_STUDIO_CSS.includes('\n  ')
    );
    assert.ok(
      settingsMod.SETTINGS_COMPONENT_CSS.length > 0 &&
        !settingsMod.SETTINGS_COMPONENT_CSS.includes('\n  ')
    );
    assert.ok(
      kbMod.KEYBINDINGS_COMPONENT_CSS.length > 0 &&
        !kbMod.KEYBINDINGS_COMPONENT_CSS.includes('\n  ')
    );

    const rawSourceBytes =
      Buffer.byteLength(sqlMatch[1], 'utf8') +
      Buffer.byteLength(sqlStudioMatch[1], 'utf8') +
      Buffer.byteLength(settingsMatch[1], 'utf8') +
      Buffer.byteLength(kbMatch[1], 'utf8');
    const builtBytes =
      Buffer.byteLength(sqlStudioMod.SQL_EDITOR_CSS, 'utf8') +
      Buffer.byteLength(sqlStudioMod.SQL_STUDIO_CSS, 'utf8') +
      Buffer.byteLength(settingsMod.SETTINGS_COMPONENT_CSS, 'utf8') +
      Buffer.byteLength(kbMod.KEYBINDINGS_COMPONENT_CSS, 'utf8');
    const savedKb = (rawSourceBytes - builtBytes) / 1024;
    assert.ok(
      savedKb >= 6.0,
      `Expected >= 6.00 KB raw savings from minifying inline CSS, got ${savedKb.toFixed(2)} KB`
    );
  });

  await test('lazy loaders for C++, Python, SQL, Settings, and Keybindings work in Node', async () => {
    const sdk = loadCodeLab();
    assert.equal(typeof sdk.extensions.cpp, 'function');
    assert.equal(typeof sdk.extensions.python, 'function');
    assert.equal(typeof sdk.extensions.cpp.load, 'function');
    assert.equal(typeof sdk.extensions.python.load, 'function');
    assert.equal(typeof sdk.ensureSqlPack, 'function');
    assert.equal(typeof sdk.ensureSqlStudioPack, 'function');
    assert.equal(typeof sdk.ensureSettingsDialog, 'function');
    assert.equal(typeof sdk.ensureKeybindingsEditor, 'function');
    assert.equal(typeof sdk.ensureUiDialogs, 'function');

    const cppLoaded = await sdk.extensions.cpp.load();
    assert.ok(cppLoaded && typeof cppLoaded.cppExtension === 'function');
    const pyLoaded = await sdk.extensions.python.load();
    assert.ok(pyLoaded && typeof pyLoaded.pythonExtension === 'function');
    const sqlLoaded = await sdk.ensureSqlPack();
    assert.ok(sqlLoaded && typeof sqlLoaded.createSqlEditor === 'function');
    assert.equal(
      typeof sdk.sql.formatSql('select 1'),
      'string',
      'CodeLab.sql.formatSql should delegate to lazy-loaded SQL pack'
    );
    const sqlStudioLoaded = await sdk.ensureSqlStudioPack();
    assert.ok(
      sqlStudioLoaded &&
        typeof sqlStudioLoaded.renderSqlSchemaTreeHtml === 'function' &&
        typeof sqlStudioLoaded.renderSqlResultsDrawerHtml === 'function'
    );
    const settingsLoaded = await sdk.ensureSettingsDialog();
    assert.ok(settingsLoaded && typeof settingsLoaded.SettingsDialogController === 'function');
    const kbLoaded = await sdk.ensureKeybindingsEditor();
    assert.ok(kbLoaded && typeof kbLoaded.KeybindingsEditorController === 'function');
    const dialogsLoaded = await sdk.ensureUiDialogs();
    assert.ok(dialogsLoaded && typeof dialogsLoaded.SettingsDialogController === 'function');
    assert.ok(typeof dialogsLoaded.KeybindingsEditorController === 'function');
  });

  await test('Zod-free guided-lab parser preserves defaults and rejects invalid options', () => {
    const guidedMod = require(path.join(DIST, 'extensions', 'guided-lab.js'));
    const fakeWb = { steps: [] };
    guidedMod.guidedLabExtension(fakeWb, {});
    assert.equal(fakeWb.hasGuidedLab, true);
    assert.equal(fakeWb.mode, 'guided');
    assert.equal(fakeWb.activeStepIndex, 0);

    assert.throws(
      () => guidedMod.guidedLabExtension({ steps: [] }, { mode: 'invalid-mode' }),
      TypeError
    );
    assert.throws(() => guidedMod.guidedLabExtension({ steps: [] }, { stepIndex: -1 }), TypeError);
    assert.throws(
      () =>
        guidedMod.guidedLabExtension(
          { steps: [] },
          { steps: [{ id: '', title: 'T', instructions: 'x' }] }
        ),
      TypeError
    );
  });

  await test('Zod-free C++ and Python option parsers preserve defaults and reject invalid options', () => {
    const cppMod = require(path.join(DIST, 'extensions', 'cpp.js'));
    const cppMgr = new cppMod.CppToolchainManager({});
    assert.equal(cppMgr.options.cacheInIndexedDB, true);
    assert.equal(cppMgr.options.preload, false);
    assert.equal(cppMgr.options.std, 'c++20');
    assert.equal(cppMgr.options.optLevel, '-O2');
    assert.deepEqual(cppMgr.options.flags, ['-O2', '-Wall', '-Wextra']);
    assert.throws(() => new cppMod.CppToolchainManager({ std: 'c++98' }), TypeError);
    assert.throws(() => new cppMod.CppToolchainManager({ optLevel: '-O9' }), TypeError);

    const pyMod = require(path.join(DIST, 'extensions', 'python.js'));
    const pyMgr = new pyMod.PythonToolchainManager({});
    assert.equal(pyMgr.options.cacheInIndexedDB, true);
    assert.equal(pyMgr.options.preload, false);
    assert.equal(pyMgr.options.entry, 'main.py');
    assert.equal(pyMgr.options.testEntry, 'test.py');
    assert.throws(() => new pyMod.PythonToolchainManager({ cacheInIndexedDB: 'yes' }), TypeError);
    assert.throws(() => new pyMod.PythonToolchainManager({ packages: [123] }), TypeError);
  });

  await test('syncToIsoGitRepo and hydrateFromIsoGitRepo load isogit-runtime chunk lazily in Node', async () => {
    loadCodeLab();
    const scm = globalThis.CodeLabScm;
    assert.ok(scm && typeof scm.syncToIsoGitRepo === 'function');
    assert.ok(typeof scm.hydrateFromIsoGitRepo === 'function');

    const vfs = runtime.createVirtualFs({
      'hello.txt': 'hello world\n'
    });
    const gs = scm.createGitState({ 'hello.txt': 'hello world\n' }, 'main', {
      initialized: true,
      repoRoot: '/workspace'
    });
    gs.commits = [
      {
        hash: 'abc1234',
        message: 'initial lazy commit',
        timestamp: Date.now(),
        author: 'CodeLab Developer <dev@codelab.internal>',
        date: new Date().toUTCString(),
        files: { 'hello.txt': 'hello world\n' }
      }
    ];
    gs.headCommit = 'abc1234';

    await scm.syncToIsoGitRepo(vfs, gs);
    assert.ok(
      vfs.existsSync('/workspace/.git/HEAD'),
      '.git/HEAD should be created by lazy isogit chunk'
    );

    const hydrated = await scm.hydrateFromIsoGitRepo(vfs, '/workspace');
    assert.ok(hydrated, 'hydrateFromIsoGitRepo should return hydrated GitState');
    assert.equal(hydrated.branch, 'main');
    assert.ok(hydrated.commits.length >= 1, 'hydrated GitState should include commit history');
    assert.equal(hydrated.commits[0].message, 'initial lazy commit');
  });

  await test('syncToIsoGitRepo skips init, add, and commit on unchanged state', async () => {
    loadCodeLab();
    const scm = globalThis.CodeLabScm;
    const calls = { init: 0, add: [], remove: [], commit: [] };
    const mockRt = {
      async init(args) {
        calls.init++;
        await args.fs.promises.mkdir(`${args.dir}/.git`, { recursive: true });
        await args.fs.promises.writeFile(
          `${args.dir}/.git/HEAD`,
          `ref: refs/heads/${args.defaultBranch || 'main'}\n`
        );
      },
      async add(args) {
        calls.add.push(args.filepath);
      },
      async remove(args) {
        calls.remove.push(args.filepath);
      },
      async commit(args) {
        calls.commit.push(args.message);
        return 'deadbeef';
      },
      async currentBranch() {
        return 'main';
      },
      async listBranches() {
        return ['main'];
      },
      async log() {
        return [];
      }
    };

    scm.registerIsoGitRuntime(mockRt);
    try {
      const vfs = runtime.createVirtualFs({ 'a.txt': 'alpha\n' });
      const gs = scm.createGitState({ 'a.txt': 'alpha\n' }, 'main', {
        initialized: true,
        repoRoot: '/workspace'
      });
      gs.commits = [
        {
          hash: '1111111',
          message: 'c1',
          timestamp: Date.now(),
          files: { 'a.txt': 'alpha\n' }
        }
      ];
      gs.headCommit = '1111111';

      await scm.syncToIsoGitRepo(vfs, gs);
      assert.equal(calls.init, 1);
      assert.deepEqual(calls.add, ['a.txt']);
      assert.deepEqual(calls.commit, ['c1']);

      // Second sync with unchanged state must be a complete no-op
      await scm.syncToIsoGitRepo(vfs, gs);
      assert.equal(calls.init, 1, 'second unchanged sync must not re-run init');
      assert.deepEqual(calls.add, ['a.txt'], 'second unchanged sync must trigger zero add calls');
      assert.deepEqual(
        calls.commit,
        ['c1'],
        'second unchanged sync must trigger zero commit calls'
      );
    } finally {
      scm.registerIsoGitRuntime(null);
    }
  });

  await test('syncToIsoGitRepo stages only delta adds/deletes and falls back to full sync if .git/HEAD disappears', async () => {
    loadCodeLab();
    const scm = globalThis.CodeLabScm;
    const calls = { init: 0, add: [], remove: [], commit: [] };
    const mockRt = {
      async init(args) {
        calls.init++;
        await args.fs.promises.mkdir(`${args.dir}/.git`, { recursive: true });
        await args.fs.promises.writeFile(
          `${args.dir}/.git/HEAD`,
          `ref: refs/heads/${args.defaultBranch || 'main'}\n`
        );
      },
      async add(args) {
        calls.add.push(args.filepath);
      },
      async remove(args) {
        calls.remove.push(args.filepath);
      },
      async commit(args) {
        calls.commit.push(args.message);
        return 'deadbeef';
      },
      async currentBranch() {
        return 'main';
      },
      async listBranches() {
        return ['main'];
      },
      async log() {
        return [];
      }
    };

    scm.registerIsoGitRuntime(mockRt);
    try {
      const vfs = runtime.createVirtualFs({ 'a.txt': 'alpha\n', 'b.txt': 'beta\n' });
      const gs = scm.createGitState({ 'a.txt': 'alpha\n', 'b.txt': 'beta\n' }, 'main', {
        initialized: true,
        repoRoot: '/workspace'
      });
      gs.commits = [{ hash: 'c1', message: 'initial', timestamp: Date.now() }];
      gs.headCommit = 'c1';

      await scm.syncToIsoGitRepo(vfs, gs);
      assert.equal(calls.init, 1);
      assert.deepEqual(calls.add.sort(), ['a.txt', 'b.txt']);
      assert.deepEqual(calls.remove, []);

      // Modify b.txt and add c.txt (a.txt unchanged)
      calls.add.length = 0;
      calls.remove.length = 0;
      vfs.writeFileSync('/workspace/b.txt', 'beta-v2\n');
      vfs.writeFileSync('/workspace/c.txt', 'gamma\n');
      scm.syncGitHead(gs, { 'a.txt': 'alpha\n', 'b.txt': 'beta-v2\n', 'c.txt': 'gamma\n' });
      gs.commits.unshift({ hash: 'c2', message: 'edit b and add c', timestamp: Date.now() });
      gs.headCommit = 'c2';

      await scm.syncToIsoGitRepo(vfs, gs);
      assert.equal(calls.init, 1, 'should skip init when .git/HEAD exists and already initialized');
      assert.deepEqual(calls.add.sort(), ['b.txt', 'c.txt']);
      assert.deepEqual(calls.remove, []);

      // Delete a.txt
      calls.add.length = 0;
      calls.remove.length = 0;
      vfs.unlinkSync('/workspace/a.txt');
      scm.syncGitHead(gs, { 'b.txt': 'beta-v2\n', 'c.txt': 'gamma\n' });
      gs.commits.unshift({ hash: 'c3', message: 'delete a', timestamp: Date.now() });
      gs.headCommit = 'c3';

      await scm.syncToIsoGitRepo(vfs, gs);
      assert.equal(calls.init, 1);
      assert.deepEqual(calls.add, []);
      assert.deepEqual(calls.remove, ['a.txt']);

      // Remove .git/HEAD -> must fall back to rt.init + full headFiles sync
      calls.add.length = 0;
      calls.remove.length = 0;
      vfs.unlinkSync('/workspace/.git/HEAD');
      await scm.syncToIsoGitRepo(vfs, gs);
      assert.equal(calls.init, 2, 'missing .git/HEAD must re-run init');
      assert.deepEqual(
        calls.add.sort(),
        ['b.txt', 'c.txt'],
        'missing .git/HEAD must re-add all headFiles'
      );
    } finally {
      scm.registerIsoGitRuntime(null);
    }
  });

  await test('syncToIsoGitRepo serializes concurrent calls and coalesces into at most two passes', async () => {
    loadCodeLab();
    const scm = globalThis.CodeLabScm;
    let activeOps = 0;
    let maxConcurrentOps = 0;
    const commits = [];

    const delay = (ms) => new Promise((r) => setTimeout(r, ms));
    const trackOp = async (fn) => {
      activeOps++;
      if (activeOps > maxConcurrentOps) maxConcurrentOps = activeOps;
      try {
        await delay(10);
        return await fn();
      } finally {
        activeOps--;
      }
    };

    const mockRt = {
      async init(args) {
        return trackOp(async () => {
          await args.fs.promises.mkdir(`${args.dir}/.git`, { recursive: true });
          await args.fs.promises.writeFile(
            `${args.dir}/.git/HEAD`,
            `ref: refs/heads/${args.defaultBranch || 'main'}\n`
          );
        });
      },
      async add() {
        return trackOp(async () => {});
      },
      async remove() {
        return trackOp(async () => {});
      },
      async commit(args) {
        return trackOp(async () => {
          commits.push(args.message);
          return `oid-${commits.length}`;
        });
      },
      async currentBranch() {
        return 'main';
      },
      async listBranches() {
        return ['main'];
      },
      async log() {
        return [];
      }
    };

    scm.registerIsoGitRuntime(mockRt);
    try {
      const vfs = runtime.createVirtualFs({
        'f1.txt': 'v1\n',
        'f2.txt': 'v2\n',
        'f3.txt': 'v3\n'
      });

      const makeState = (hash, msg, files) => {
        const gs = scm.createGitState(files, 'main', {
          initialized: true,
          repoRoot: '/workspace'
        });
        gs.commits = [{ hash, message: msg, timestamp: Date.now() }];
        gs.headCommit = hash;
        return gs;
      };

      const p1 = scm.syncToIsoGitRepo(vfs, makeState('h1', 'commit-1', { 'f1.txt': 'v1\n' }));
      const p2 = scm.syncToIsoGitRepo(
        vfs,
        makeState('h2', 'commit-2', { 'f1.txt': 'v1\n', 'f2.txt': 'v2\n' })
      );
      const p3 = scm.syncToIsoGitRepo(
        vfs,
        makeState('h3', 'commit-3', { 'f1.txt': 'v1\n', 'f2.txt': 'v2\n', 'f3.txt': 'v3\n' })
      );

      await Promise.all([p1, p2, p3]);
      assert.equal(maxConcurrentOps, 1, 'add/commit operations must never overlap');
      assert.ok(
        commits.length <= 2,
        `expected at most 2 coalesced passes, got ${commits.length}: ${commits.join(', ')}`
      );
      assert.equal(commits[commits.length - 1], 'commit-3', 'final pass must mirror latest state');
    } finally {
      scm.registerIsoGitRuntime(null);
    }
  });

  await test('250-file 1-file edit commit performs 1 .git/index write under 70ms and deletes round-trip', async () => {
    loadCodeLab();
    const scm = globalThis.CodeLabScm;
    scm.registerIsoGitRuntime(null);

    const files = {};
    for (let i = 0; i < 250; i++) {
      files[`file-${String(i).padStart(3, '0')}.txt`] = `content for file ${i}\n`;
    }
    const vfs = runtime.createVirtualFs(files);
    const gs = scm.createGitState({ ...files }, 'main', {
      initialized: true,
      repoRoot: '/workspace'
    });
    gs.commits = [{ hash: 'init250', message: 'initial 250 files', timestamp: Date.now() }];
    gs.headCommit = 'init250';

    // Initial full mirror sync
    await scm.syncToIsoGitRepo(vfs, gs);

    // Instrument .git/index writes for the 1-file delta commit
    let indexWrites = 0;
    const origWriteFileSync = vfs.writeFileSync.bind(vfs);
    vfs.writeFileSync = (p, data) => {
      if (p === '/workspace/.git/index') {
        indexWrites++;
      }
      return origWriteFileSync(p, data);
    };

    const nextFiles = { ...files, 'file-000.txt': 'modified content for file 0\n' };
    vfs.writeFileSync('/workspace/file-000.txt', nextFiles['file-000.txt']);
    scm.syncGitHead(gs, nextFiles);
    gs.commits.unshift({ hash: 'edit001', message: 'edit 1 file', timestamp: Date.now() });
    gs.headCommit = 'edit001';

    const t0 = performance.now();
    await scm.syncToIsoGitRepo(vfs, gs);
    const elapsedMs = performance.now() - t0;

    assert.equal(indexWrites, 1, `expected 1 .git/index write, got ${indexWrites}`);
    assert.ok(
      elapsedMs < 70,
      `1-file commit mirror sync at 250 files took ${elapsedMs.toFixed(2)}ms (expected < 70ms)`
    );

    // Delete 1 file via real isogit-runtime remove and verify hydration
    delete nextFiles['file-001.txt'];
    vfs.unlinkSync('/workspace/file-001.txt');
    scm.syncGitHead(gs, nextFiles);
    gs.commits.unshift({ hash: 'del001', message: 'delete 1 file', timestamp: Date.now() });
    gs.headCommit = 'del001';
    await scm.syncToIsoGitRepo(vfs, gs);

    const hydrated = await scm.hydrateFromIsoGitRepo(vfs, '/workspace');
    assert.ok(hydrated, 'hydrateFromIsoGitRepo should succeed after delta edit & delete');
    assert.equal(hydrated.branch, 'main');
    assert.equal(hydrated.commits[0].message, 'delete 1 file');
    assert.equal(Object.keys(hydrated.headFiles).length, 249);
    assert.equal(hydrated.headFiles['file-001.txt'], undefined);
  });

  await test('createGitBranch with checkout triggers at most 1 mirror sync pass', async () => {
    const CodeLab = loadCodeLab();
    const scm = globalThis.CodeLabScm;
    let directWorkbenchSyncCalls = 0;
    let runtimeCommitCalls = 0;
    let runtimeInitCalls = 0;
    const mockRt = {
      async init(args) {
        runtimeInitCalls++;
        await args.fs.promises.mkdir(`${args.dir}/.git`, { recursive: true });
        await args.fs.promises.writeFile(
          `${args.dir}/.git/HEAD`,
          `ref: refs/heads/${args.defaultBranch || 'main'}\n`
        );
      },
      async add() {},
      async remove() {},
      async commit() {
        runtimeCommitCalls++;
        return 'cafebabe';
      },
      async currentBranch() {
        return 'main';
      },
      async listBranches() {
        return ['main'];
      },
      async log() {
        return [];
      }
    };

    const origScm = globalThis.CodeLabScm;
    scm.registerIsoGitRuntime(mockRt);
    globalThis.CodeLabScm = Object.assign(Object.create(null), scm, {
      syncToIsoGitRepo: (...args) => {
        directWorkbenchSyncCalls++;
        return scm.syncToIsoGitRepo(...args);
      }
    });

    try {
      const vfs = runtime.createVirtualFs({ 'main.js': 'console.log(1);\n' });
      const gs = scm.createGitState({ 'main.js': 'console.log(1);\n' }, 'main', {
        initialized: true,
        repoRoot: '/workspace'
      });
      gs.commits = [{ hash: 'aaa1111', message: 'init', timestamp: Date.now() }];
      gs.headCommit = 'aaa1111';

      const fakeWb = {
        files: { 'main.js': 'console.log(1);\n' },
        openTabs: ['main.js'],
        activeFile: 'main.js',
        activeTab: 'main.js',
        activeSidebarView: 'explorer',
        shell: { vfs, gitState: gs, cwd: '/workspace' },
        _getGitState() {
          return gs;
        },
        _syncGitHeadState(state, map) {
          scm.syncGitHead(state, map);
        },
        _syncFilesToShellVfs() {},
        _syncAllModels() {},
        _renderFileLists() {},
        _saveState() {},
        _renderScmSidebar() {},
        _syncActiveFileToView() {},
        _updateEditorGitGutter() {},
        _updateStatusBar() {},
        _showToast() {},
        _pickDefaultFile() {
          return 'main.js';
        },
        createGitBranch: CodeLab.CodeLabWorkbench.prototype.createGitBranch,
        checkoutGitBranch: CodeLab.CodeLabWorkbench.prototype.checkoutGitBranch
      };

      const ok = fakeWb.createGitBranch('feature/coalesce', true);
      assert.equal(ok, true, 'createGitBranch should succeed');
      assert.equal(gs.branch, 'feature/coalesce');

      // Allow the single background sync triggered by checkoutBranch to settle
      await new Promise((r) => setTimeout(r, 20));

      assert.equal(
        directWorkbenchSyncCalls,
        0,
        `createGitBranch(name, true) + checkoutGitBranch should not fire redundant syncToIsoGitRepo calls, got ${directWorkbenchSyncCalls}`
      );
      assert.equal(
        runtimeInitCalls,
        1,
        `expected 1 mirror init pass from checkoutBranch, got ${runtimeInitCalls}`
      );
      assert.equal(
        runtimeCommitCalls,
        1,
        `expected 1 mirror commit pass from checkoutBranch, got ${runtimeCommitCalls}`
      );
    } finally {
      globalThis.CodeLabScm = origScm;
      scm.registerIsoGitRuntime(null);
    }
  });

  await test('CodeLabWorkbenchComponents preserves lazy diff-editor and intellisense exports synchronously in Node', () => {
    loadCodeLab();
    const wbComp = globalThis.CodeLabWorkbenchComponents;
    assert.equal(typeof wbComp.getMonacoLanguageForFile, 'function');
    assert.equal(typeof wbComp.getLanguageDisplayLabel, 'function');
    assert.equal(typeof wbComp.getMonacoThemeName, 'function');
    assert.equal(typeof wbComp.normalizeWorkspaceRelPath, 'function');
    assert.equal(typeof wbComp.toWorkspaceModelUri, 'function');
    assert.equal(typeof wbComp.CodeLabDiffEditorManager, 'function');
    assert.equal(typeof wbComp.computeSimpleDiff, 'function');
    assert.equal(typeof wbComp.initializeMonacoIntelligence, 'function');
    assert.equal(typeof wbComp.syncTsConfigToMonaco, 'function');
    assert.equal(typeof wbComp.WorkspaceAtaController, 'function');
    assert.equal(typeof wbComp.extractDocumentSymbols, 'function');
    assert.equal(typeof wbComp.findEnclosingSymbolAtLine, 'function');
    const syms = wbComp.extractDocumentSymbols('app.ts', 'export function greet() { return 1; }\n');
    assert.ok(Array.isArray(syms) && syms.some((s) => s.name === 'greet'));
  });

  await test('CodeLabWorkbenchComponents keeps xterm exports and degrades cleanly in headless Node', async () => {
    loadCodeLab();
    const wbComp = globalThis.CodeLabWorkbenchComponents;
    assert.equal(typeof wbComp.XtermTerminalEngine, 'function');
    assert.equal(typeof wbComp.canUseXtermInEnvironment, 'function');
    assert.equal(typeof wbComp.getXtermTheme, 'function');
    assert.equal(typeof wbComp.loadXtermRuntimeClasses, 'function');
    assert.equal(wbComp.canUseXtermInEnvironment(), false);
    const loaded = await wbComp.loadXtermRuntimeClasses();
    assert.equal(loaded, null, 'headless Node should resolve null without throwing');
  });

  function createMockBrowserEnv({ currentScriptSrc = null, initialScripts = [] } = {}) {
    const scripts = initialScripts.map((init) => createScriptElement(init));
    const appendedScripts = [];

    function createScriptElement(init = {}) {
      const attrs = new Map();
      const listeners = new Map();
      const el = {
        tagName: 'SCRIPT',
        async: false,
        src: init.src || '',
        dataset: Object.assign({}, init.dataset || {}),
        attributes: attrs,
        setAttribute(name, value) {
          attrs.set(name, String(value));
        },
        getAttribute(name) {
          return attrs.has(name) ? attrs.get(name) : null;
        },
        hasAttribute(name) {
          return attrs.has(name);
        },
        addEventListener(type, fn, opts) {
          if (!listeners.has(type)) listeners.set(type, []);
          listeners.get(type).push({ fn, once: Boolean(opts && opts.once) });
        },
        dispatch(type) {
          const list = listeners.get(type) || [];
          const remaining = [];
          for (const entry of list) {
            if (!entry.once) remaining.push(entry);
            entry.fn();
          }
          listeners.set(type, remaining);
        },
        listenerCount(type) {
          return (listeners.get(type) || []).length;
        }
      };
      if (init.attrs) {
        for (const [k, v] of Object.entries(init.attrs)) {
          el.setAttribute(k, v);
        }
      }
      return el;
    }

    const head = {
      appendChild(node) {
        scripts.push(node);
        appendedScripts.push(node);
        return node;
      }
    };

    const document = {
      currentScript: currentScriptSrc ? { src: currentScriptSrc } : null,
      head,
      documentElement: head,
      body: head,
      createElement(tag) {
        assert.equal(tag.toLowerCase(), 'script');
        return createScriptElement();
      },
      querySelectorAll(selector) {
        if (selector === 'script[src]') {
          return scripts.filter((s) => Boolean(s.src));
        }
        return [];
      },
      querySelector(selector) {
        const m = /^script\[([^=\]]+)="([^"]*)"\]$/.exec(selector);
        if (!m) return null;
        const [, attr, value] = m;
        return scripts.find((s) => s.getAttribute(attr) === value) || null;
      }
    };

    return { document, scripts, appendedScripts, createScriptElement };
  }

  function loadBundleInMockBrowser(bundleFile, envOpts = {}) {
    const env = createMockBrowserEnv(envOpts);
    const sandbox = {
      console,
      URL,
      setTimeout,
      clearTimeout,
      Promise,
      Map,
      Set,
      WeakMap,
      WeakSet,
      Symbol,
      Uint8Array,
      TextEncoder,
      TextDecoder,
      RegExp,
      Error,
      TypeError,
      document: env.document,
      navigator: { userAgent: 'MockBrowser' },
      location: { href: 'https://app.example.test/' },
      addEventListener() {},
      removeEventListener() {}
    };
    sandbox.window = sandbox;
    sandbox.self = sandbox;
    sandbox.globalThis = sandbox;

    const code = fs.readFileSync(path.join(DIST, bundleFile), 'utf8');
    vm.runInNewContext(code, sandbox, { filename: bundleFile });
    return { sandbox, env };
  }

  function makeMockIsoGitRuntime() {
    return {
      async init() {},
      async add() {},
      async commit() {
        return 'abc';
      },
      async currentBranch() {
        return 'main';
      },
      async listBranches() {
        return ['main'];
      },
      async log() {
        return [];
      }
    };
  }

  function makeMockXtermRuntime() {
    return {
      Terminal: function Terminal() {},
      FitAddon: function FitAddon() {},
      WebLinksAddon: function WebLinksAddon() {}
    };
  }

  await test('shared chunk loader resolves all six URL fallback tiers for SCM and xterm loaders', async () => {
    // Tier 1: explicit URL argument (highest priority over configured, global, currentScript, DOM scripts)
    {
      const { sandbox, env } = loadBundleInMockBrowser('code-lab.js', {
        currentScriptSrc: 'https://captured.example.test/v1/code-lab.js',
        initialScripts: [{ src: 'https://dom.example.test/v1/code-lab.js' }]
      });
      sandbox.__CODELAB_ISOGIT_RUNTIME_URL__ = 'https://global.example.test/isogit.js';
      sandbox.__CODELAB_XTERM_RUNTIME_URL__ = 'https://global.example.test/xterm.js';
      sandbox.CodeLabScm.configureIsoGitRuntimeUrl('https://configured.example.test/isogit.js');
      sandbox.CodeLabWorkbenchComponents.configureXtermRuntimeUrl(
        'https://configured.example.test/xterm.js'
      );

      const pScm = sandbox.CodeLabScm.loadIsoGitRuntime('https://explicit.example.test/isogit.js');
      const pXterm = sandbox.CodeLabWorkbenchComponents.loadXtermRuntimeClasses(
        'https://explicit.example.test/xterm.js'
      );
      assert.equal(env.appendedScripts.length, 2);
      assert.equal(env.appendedScripts[0].src, 'https://explicit.example.test/isogit.js');
      assert.equal(env.appendedScripts[1].src, 'https://explicit.example.test/xterm.js');
      sandbox.CodeLabIsoGitRuntime = makeMockIsoGitRuntime();
      sandbox.CodeLabXtermRuntime = makeMockXtermRuntime();
      env.appendedScripts[0].dispatch('load');
      env.appendedScripts[1].dispatch('load');
      assert.ok(await pScm);
      assert.ok(await pXterm);
    }

    // Tier 2: configured module URL
    {
      const { sandbox, env } = loadBundleInMockBrowser('code-lab.js', {
        currentScriptSrc: 'https://captured.example.test/v1/code-lab.js'
      });
      sandbox.__CODELAB_ISOGIT_RUNTIME_URL__ = 'https://global.example.test/isogit.js';
      sandbox.__CODELAB_XTERM_RUNTIME_URL__ = 'https://global.example.test/xterm.js';
      sandbox.CodeLabScm.configureIsoGitRuntimeUrl('https://configured.example.test/isogit.js');
      sandbox.CodeLabWorkbenchComponents.configureXtermRuntimeUrl(
        'https://configured.example.test/xterm.js'
      );

      const pScm = sandbox.CodeLabScm.loadIsoGitRuntime();
      const pXterm = sandbox.CodeLabWorkbenchComponents.loadXtermRuntimeClasses();
      assert.equal(env.appendedScripts[0].src, 'https://configured.example.test/isogit.js');
      assert.equal(env.appendedScripts[1].src, 'https://configured.example.test/xterm.js');
      sandbox.CodeLabIsoGitRuntime = makeMockIsoGitRuntime();
      sandbox.CodeLabXtermRuntime = makeMockXtermRuntime();
      env.appendedScripts[0].dispatch('load');
      env.appendedScripts[1].dispatch('load');
      assert.ok(await pScm);
      assert.ok(await pXterm);
    }

    // Tier 3: globalThis override key
    {
      const { sandbox, env } = loadBundleInMockBrowser('code-lab.js', {
        currentScriptSrc: 'https://captured.example.test/v1/code-lab.js'
      });
      sandbox.__CODELAB_ISOGIT_RUNTIME_URL__ = 'https://global.example.test/isogit.js';
      sandbox.__CODELAB_XTERM_RUNTIME_URL__ = 'https://global.example.test/xterm.js';

      const pScm = sandbox.CodeLabScm.loadIsoGitRuntime();
      const pXterm = sandbox.CodeLabWorkbenchComponents.loadXtermRuntimeClasses();
      assert.equal(env.appendedScripts[0].src, 'https://global.example.test/isogit.js');
      assert.equal(env.appendedScripts[1].src, 'https://global.example.test/xterm.js');
      sandbox.CodeLabIsoGitRuntime = makeMockIsoGitRuntime();
      sandbox.CodeLabXtermRuntime = makeMockXtermRuntime();
      env.appendedScripts[0].dispatch('load');
      env.appendedScripts[1].dispatch('load');
      assert.ok(await pScm);
      assert.ok(await pXterm);
    }

    // Tier 4: captured document.currentScript.src at module evaluation time (even after currentScript clears)
    {
      const { sandbox, env } = loadBundleInMockBrowser('code-lab.js', {
        currentScriptSrc: 'https://captured.example.test/assets/code-lab.js',
        initialScripts: [{ src: 'https://dom.example.test/assets/code-lab.js' }]
      });
      env.document.currentScript = null;

      const pScm = sandbox.CodeLabScm.loadIsoGitRuntime();
      const pXterm = sandbox.CodeLabWorkbenchComponents.loadXtermRuntimeClasses();
      assert.equal(
        env.appendedScripts[0].src,
        'https://captured.example.test/assets/chunks/isogit-runtime.js'
      );
      assert.equal(
        env.appendedScripts[1].src,
        'https://captured.example.test/assets/chunks/xterm-runtime.js'
      );
      sandbox.CodeLabIsoGitRuntime = makeMockIsoGitRuntime();
      sandbox.CodeLabXtermRuntime = makeMockXtermRuntime();
      env.appendedScripts[0].dispatch('load');
      env.appendedScripts[1].dispatch('load');
      assert.ok(await pScm);
      assert.ok(await pXterm);
    }

    // Tier 5: reverse script[src] scan respecting caller scriptPattern (shell.js matches SCM only)
    {
      const { sandbox, env } = loadBundleInMockBrowser('code-lab.js', {
        currentScriptSrc: null,
        initialScripts: [
          { src: 'https://first.example.test/dist/code-lab.js' },
          { src: 'https://second.example.test/dist/code-lab.esm.js?v=2' },
          { src: 'https://third.example.test/dist/shell.js#hash' }
        ]
      });

      const pScm = sandbox.CodeLabScm.loadIsoGitRuntime();
      const pXterm = sandbox.CodeLabWorkbenchComponents.loadXtermRuntimeClasses();
      assert.equal(
        env.appendedScripts[0].src,
        'https://third.example.test/dist/chunks/isogit-runtime.js',
        'SCM reverse scan should match shell.js'
      );
      assert.equal(
        env.appendedScripts[1].src,
        'https://second.example.test/dist/chunks/xterm-runtime.js',
        'xterm reverse scan should skip shell.js and match last code-lab script'
      );
      sandbox.CodeLabIsoGitRuntime = makeMockIsoGitRuntime();
      sandbox.CodeLabXtermRuntime = makeMockXtermRuntime();
      env.appendedScripts[0].dispatch('load');
      env.appendedScripts[1].dispatch('load');
      assert.ok(await pScm);
      assert.ok(await pXterm);
    }

    // Tier 6: static /dist/chunks/<chunkFile> fallback
    {
      const { sandbox, env } = loadBundleInMockBrowser('code-lab.js', {
        currentScriptSrc: null,
        initialScripts: [{ src: 'https://unrelated.example.test/app.js' }]
      });

      const pScm = sandbox.CodeLabScm.loadIsoGitRuntime();
      const pXterm = sandbox.CodeLabWorkbenchComponents.loadXtermRuntimeClasses();
      assert.equal(env.appendedScripts[0].src, '/dist/chunks/isogit-runtime.js');
      assert.equal(env.appendedScripts[1].src, '/dist/chunks/xterm-runtime.js');
      sandbox.CodeLabIsoGitRuntime = makeMockIsoGitRuntime();
      sandbox.CodeLabXtermRuntime = makeMockXtermRuntime();
      env.appendedScripts[0].dispatch('load');
      env.appendedScripts[1].dispatch('load');
      assert.ok(await pScm);
      assert.ok(await pXterm);
    }
  });

  await test('shared chunk loader writes single canonical data attribute, reuses singleton promise, deduplicates scripts, and recovers from load failures', async () => {
    // 1. Canonical data attribute (no drifted data-codelab-iso-git-runtime) & singleton promise reuse
    {
      const { sandbox, env } = loadBundleInMockBrowser('shell.js');
      const p1 = sandbox.CodeLabScm.loadIsoGitRuntime();
      const p2 = sandbox.CodeLabScm.loadIsoGitRuntime();
      assert.strictEqual(
        p1,
        p2,
        'concurrent calls without explicitUrl must reuse singleton promise'
      );
      assert.equal(env.appendedScripts.length, 1, 'must append only one script tag');

      const script = env.appendedScripts[0];
      assert.equal(
        script.getAttribute('data-codelab-isogit-runtime'),
        '/dist/chunks/isogit-runtime.js'
      );
      assert.equal(
        script.hasAttribute('data-codelab-iso-git-runtime'),
        false,
        'SCM script tag must not set drifted data-codelab-iso-git-runtime attribute'
      );
      assert.equal(
        script.dataset.codelabIsoGitRuntime,
        undefined,
        'SCM script tag must not set dataset.codelabIsoGitRuntime'
      );

      const mockRt = makeMockIsoGitRuntime();
      sandbox.CodeLabIsoGitRuntime = mockRt;
      script.dispatch('load');
      assert.equal(script.dataset.codelabLoaded, 'true');
      const [r1, r2] = await Promise.all([p1, p2]);
      assert.strictEqual(r1, mockRt);
      assert.strictEqual(r2, mockRt);
    }

    // 2. Existing script deduplication (in-flight reuse, and pre-existing errored script eviction + retry)
    {
      const { sandbox, env } = loadBundleInMockBrowser('code-lab.js', {
        initialScripts: [
          {
            src: 'https://cdn.example.test/xterm-inflight.js',
            attrs: { 'data-codelab-xterm-runtime': 'https://cdn.example.test/xterm-inflight.js' }
          },
          {
            src: 'https://cdn.example.test/xterm-errored.js',
            attrs: { 'data-codelab-xterm-runtime': 'https://cdn.example.test/xterm-errored.js' },
            dataset: { codelabLoaded: 'error' }
          }
        ]
      });

      // In-flight existing script attaches one-time listeners and does not append a duplicate tag
      const inFlightPromise = sandbox.CodeLabWorkbenchComponents.loadXtermRuntimeClasses(
        'https://cdn.example.test/xterm-inflight.js'
      );
      assert.equal(env.appendedScripts.length, 0, 'must reuse existing in-flight script element');
      const mockXterm = makeMockXtermRuntime();
      sandbox.CodeLabXtermRuntime = mockXterm;
      env.scripts[0].dispatch('load');
      assert.strictEqual(await inFlightPromise, mockXterm);
      assert.equal(sandbox.CodeLabWorkbenchComponents.isXtermRuntimeLoaded(), true);
      assert.equal(sandbox.CodeLabWorkbenchComponents.hasXtermRuntimeLoadFailed(), false);
    }

    // 3. Load failure recovery (error event + cache-busted retry + missing global runtime reset cache so retry succeeds)
    {
      const { sandbox, env } = loadBundleInMockBrowser('code-lab.js');

      const waitForAppended = async (count) => {
        for (let i = 0; i < 60 && env.appendedScripts.length < count; i++) {
          await new Promise((r) => setTimeout(r, 10));
        }
      };

      // First attempt fails with network error, auto-retries once with cache busting, and fails
      const failP1 = sandbox.CodeLabWorkbenchComponents.loadXtermRuntimeClasses();
      assert.equal(env.appendedScripts.length, 1);
      assert.equal(
        env.appendedScripts[0].getAttribute('data-codelab-xterm-runtime'),
        '/dist/chunks/xterm-runtime.js'
      );
      env.appendedScripts[0].dispatch('error');
      await waitForAppended(2);
      assert.equal(env.appendedScripts.length, 2, 'must auto-retry once with cache busting');
      env.appendedScripts[1].dispatch('error');
      assert.equal(await failP1, null);
      assert.equal(sandbox.CodeLabWorkbenchComponents.hasXtermRuntimeLoadFailed(), true);

      // Second attempt loads a script that forgets to populate the global runtime
      sandbox.CodeLabWorkbenchComponents.configureXtermRuntimeUrl(
        'https://cdn.example.test/empty-xterm.js'
      );
      assert.equal(sandbox.CodeLabWorkbenchComponents.hasXtermRuntimeLoadFailed(), false);
      const failP2 = sandbox.CodeLabWorkbenchComponents.loadXtermRuntimeClasses();
      assert.equal(env.appendedScripts.length, 3);
      env.appendedScripts[2].dispatch('load');
      await waitForAppended(4);
      if (env.appendedScripts.length >= 4) {
        env.appendedScripts[3].dispatch('load');
      }
      assert.equal(await failP2, null);
      assert.equal(sandbox.CodeLabWorkbenchComponents.hasXtermRuntimeLoadFailed(), true);

      // Third attempt with working URL recovers cleanly
      sandbox.CodeLabWorkbenchComponents.configureXtermRuntimeUrl(
        'https://cdn.example.test/good-xterm.js'
      );
      const beforeOkCount = env.appendedScripts.length;
      const okP = sandbox.CodeLabWorkbenchComponents.loadXtermRuntimeClasses();
      assert.equal(env.appendedScripts.length, beforeOkCount + 1);
      const mockXterm = makeMockXtermRuntime();
      sandbox.CodeLabXtermRuntime = mockXterm;
      env.appendedScripts[beforeOkCount].dispatch('load');
      assert.strictEqual(await okP, mockXterm);
      assert.equal(sandbox.CodeLabWorkbenchComponents.isXtermRuntimeLoaded(), true);
      assert.equal(sandbox.CodeLabWorkbenchComponents.hasXtermRuntimeLoadFailed(), false);
    }

    // 4. SCM load failure recovery resets promise cache
    {
      const { sandbox, env } = loadBundleInMockBrowser('code-lab.js');
      const waitForAppended = async (count) => {
        for (let i = 0; i < 60 && env.appendedScripts.length < count; i++) {
          await new Promise((r) => setTimeout(r, 10));
        }
      };
      const failP = sandbox.CodeLabScm.loadIsoGitRuntime();
      assert.equal(env.appendedScripts.length, 1);
      env.appendedScripts[0].dispatch('error');
      await waitForAppended(2);
      assert.equal(env.appendedScripts.length, 2, 'must auto-retry once with cache busting');
      env.appendedScripts[1].dispatch('error');
      assert.equal(await failP, null);

      sandbox.CodeLabScm.configureIsoGitRuntimeUrl('https://cdn.example.test/good-isogit.js');
      const okP = sandbox.CodeLabScm.loadIsoGitRuntime();
      assert.equal(env.appendedScripts.length, 3);
      const mockRt = makeMockIsoGitRuntime();
      sandbox.CodeLabIsoGitRuntime = mockRt;
      env.appendedScripts[2].dispatch('load');
      assert.strictEqual(await okP, mockRt);
    }
  });

  await test('createLazyExtension().install() defers C++ and Python chunks on JS-only workbenches and activates on demand', async () => {
    const savedGlobals = {
      CodeLabCpp: globalThis.CodeLabCpp,
      CodeLabPython: globalThis.CodeLabPython,
      __codelabCppCompiler: globalThis.__codelabCppCompiler,
      __codelabPythonCompiler: globalThis.__codelabPythonCompiler,
      __codelabPythonToolchain: globalThis.__codelabPythonToolchain
    };
    const codeLabPath = require.resolve(path.join(DIST, 'code-lab.js'));
    const savedCacheEntry = require.cache[codeLabPath];
    try {
      delete globalThis.CodeLabCpp;
      delete globalThis.CodeLabPython;
      delete globalThis.__codelabCppCompiler;
      delete globalThis.__codelabPythonCompiler;
      delete globalThis.__codelabPythonToolchain;
      delete require.cache[codeLabPath];

      const freshSdk = require(codeLabPath);
      const proto = freshSdk.CodeLabWorkbench.prototype;
      const makeMockWb = (opts = {}) => {
        const wb = {
          lang: opts.lang || 'js',
          files: opts.files || { 'README.md': '# JS', 'demo.js': 'console.log(1);\n' },
          entry: opts.entry || 'demo.js',
          activeFile: opts.activeFile || 'demo.js',
          enabledLanguages: new Set([opts.lang || 'js']),
          hasMultipleLanguages: false,
          _isBooting: false,
          _destroyed: false,
          _deferredLanguageExtensions: new Map(),
          _languageActivationPromises: new Map(),
          shell: { options: {} },
          logger: { debug() {}, warn() {} },
          lintCalls: 0,
          refreshCalls: 0,
          _lintAllWorkspaceFiles() {
            this.lintCalls++;
          },
          _refreshToolbarAndTabs() {
            this.refreshCalls++;
          },
          _refreshLanguageSwitcher() {
            this.refreshCalls++;
          },
          _normalizeDeferredLanguageId: proto._normalizeDeferredLanguageId,
          _detectLanguageFromPath: proto._detectLanguageFromPath,
          _isLanguageExtensionLoaded: proto._isLanguageExtensionLoaded,
          _syncLanguageExtensionToShell: proto._syncLanguageExtensionToShell,
          _registerDeferredLanguageExtension: proto._registerDeferredLanguageExtension,
          _trackLanguageActivation: proto._trackLanguageActivation,
          _ensureLanguageExtension: proto._ensureLanguageExtension,
          _activateDeferredLanguagesForFiles: proto._activateDeferredLanguagesForFiles,
          use: proto.use
        };
        return wb;
      };

      const jsWb = makeMockWb();
      assert.equal(freshSdk.extensions.cpp.isLoaded(), false);
      assert.equal(freshSdk.extensions.python.isLoaded(), false);

      jsWb.use(freshSdk.extensions.python({ onProgress() {} }));
      jsWb.use(freshSdk.extensions.cpp({ onProgress() {} }));

      assert.equal(
        freshSdk.extensions.python.isLoaded(),
        false,
        'pythonExtension().install() must not eagerly load extensions/python.js on a JS-only workspace'
      );
      assert.equal(
        freshSdk.extensions.cpp.isLoaded(),
        false,
        'cppExtension().install() must not eagerly load extensions/cpp.js on a JS-only workspace'
      );
      assert.equal(jsWb._deferredLanguageExtensions.has('py'), true);
      assert.equal(jsWb._deferredLanguageExtensions.has('cpp'), true);
      assert.equal(
        jsWb.lintCalls,
        0,
        'Deferred extension registration must not trigger redundant _lintAllWorkspaceFiles() calls'
      );

      // Opening/activating a Python file loads ONLY Python and keeps C++ deferred
      jsWb.files['main.py'] = 'print("hello")\n';
      jsWb._activateDeferredLanguagesForFiles(['main.py']);
      const pyReady = await jsWb._ensureLanguageExtension('py');
      assert.equal(pyReady, true);
      assert.equal(freshSdk.extensions.python.isLoaded(), true);
      assert.equal(
        freshSdk.extensions.cpp.isLoaded(),
        false,
        'Activating Python must not eagerly load extensions/cpp.js'
      );
      assert.equal(typeof jsWb.pythonCompiler, 'function');
      assert.equal(typeof jsWb.shell.options.pythonCompiler, 'function');
      assert.ok(jsWb.shell.options.pythonToolchain);

      // Concurrent C++ activation triggers deduplicate to a single load/install
      const [cpp1, cpp2] = await Promise.all([
        jsWb._ensureLanguageExtension('cpp'),
        jsWb._ensureLanguageExtension('cpp')
      ]);
      assert.equal(cpp1, true);
      assert.equal(cpp2, true);
      assert.equal(freshSdk.extensions.cpp.isLoaded(), true);
      assert.equal(typeof jsWb.cppCompiler, 'function');
      assert.equal(typeof jsWb.shell.options.cppCompiler, 'function');

      // Explicit activate: true and direct factory calls remain eager
      const eagerWb = makeMockWb();
      freshSdk.extensions.cpp({ activate: true }).install(eagerWb);
      assert.equal(eagerWb._deferredLanguageExtensions.has('cpp'), false);
      assert.equal(typeof eagerWb.cppCompiler, 'function');

      const directWb = makeMockWb();
      freshSdk.extensions.python(directWb);
      assert.equal(typeof directWb.pythonCompiler, 'function');
    } finally {
      if (savedCacheEntry) {
        require.cache[codeLabPath] = savedCacheEntry;
      }
      for (const [k, v] of Object.entries(savedGlobals)) {
        if (v === undefined) delete globalThis[k];
        else globalThis[k] = v;
      }
    }
  });

  await test('POSIX shell triggers deferred C++ and Python extensions on clang++, python3, python, and pip', async () => {
    const shellMod = require(path.join(DIST, 'shell.js'));
    const savedGlobals = {
      __codelabCppCompiler: globalThis.__codelabCppCompiler,
      __codelabPythonCompiler: globalThis.__codelabPythonCompiler,
      __codelabPythonToolchain: globalThis.__codelabPythonToolchain
    };
    try {
      delete globalThis.__codelabCppCompiler;
      delete globalThis.__codelabPythonCompiler;
      delete globalThis.__codelabPythonToolchain;

      const activated = [];
      const shell = shellMod.createPosixShell({
        files: {
          '/workspace/main.cpp': 'int main() { return 0; }\n',
          '/workspace/main.py': 'print("hi")\n'
        },
        ensureLanguageExtension: async (lang) => {
          activated.push(lang);
          if (lang === 'cpp') {
            shell.options.cppCompiler = async () => ({
              ok: true,
              exitCode: 0,
              stdout: 'compiled-cpp\n',
              stderr: ''
            });
            return true;
          }
          if (lang === 'py') {
            shell.options.pythonCompiler = async ({ onStdout }) => {
              if (onStdout) onStdout('ran-python\n');
              return { ok: true, exitCode: 0, stdout: 'ran-python\n', stderr: '' };
            };
            shell.options.pythonToolchain = {
              listPackages: async () => ({
                ok: true,
                packages: [{ name: 'numpy', version: '2.0' }]
              })
            };
            return true;
          }
          return false;
        }
      });

      // Informational commands must not trigger lazy downloads
      const pyVer = await shell.execute('python3 --version');
      assert.equal(pyVer.exitCode, 0);
      const pipHelp = await shell.execute('pip --help');
      assert.equal(pipHelp.exitCode, 0);
      assert.deepEqual(activated, []);

      // Running clang++ triggers C++ activation on demand
      const cppRes = await shell.execute('clang++ main.cpp');
      assert.equal(cppRes.exitCode, 0, cppRes.stderr);
      assert.deepEqual(activated, ['cpp']);

      // Running python3 triggers Python activation on demand
      const pyRes = await shell.execute('python3 main.py');
      assert.equal(pyRes.exitCode, 0, pyRes.stderr);
      assert.ok(pyRes.stdout.includes('ran-python'));
      assert.deepEqual(activated, ['cpp', 'py']);

      // Running pip list reuses already-activated Python toolchain
      const pipRes = await shell.execute('pip list');
      assert.equal(pipRes.exitCode, 0, pipRes.stderr);
      assert.ok(pipRes.stdout.includes('numpy'));
      assert.deepEqual(activated, ['cpp', 'py']);
    } finally {
      for (const [k, v] of Object.entries(savedGlobals)) {
        if (v === undefined) delete globalThis[k];
        else globalThis[k] = v;
      }
    }
  });

  function createBrowserChunkSandbox(onAppendScript) {
    const headChildren = [];
    const createdScripts = [];

    function makeScript() {
      const attrs = Object.create(null);
      const listeners = { load: [], error: [] };
      const el = {
        tagName: 'SCRIPT',
        async: false,
        src: '',
        dataset: Object.create(null),
        parentNode: null,
        setAttribute(k, v) {
          attrs[k] = String(v);
        },
        getAttribute(k) {
          return Object.prototype.hasOwnProperty.call(attrs, k) ? attrs[k] : null;
        },
        addEventListener(type, fn) {
          if (listeners[type]) listeners[type].push(fn);
        },
        removeEventListener(type, fn) {
          if (!listeners[type]) return;
          const idx = listeners[type].indexOf(fn);
          if (idx >= 0) listeners[type].splice(idx, 1);
        },
        dispatch(type) {
          const list = (listeners[type] || []).slice();
          listeners[type] = [];
          for (const fn of list) fn();
        },
        remove() {
          const idx = headChildren.indexOf(el);
          if (idx >= 0) headChildren.splice(idx, 1);
          el.parentNode = null;
        }
      };
      return el;
    }

    const head = {
      children: headChildren,
      appendChild(node) {
        node.parentNode = head;
        headChildren.push(node);
        if (onAppendScript) onAppendScript(node);
        return node;
      },
      removeChild(node) {
        const idx = headChildren.indexOf(node);
        if (idx >= 0) headChildren.splice(idx, 1);
        node.parentNode = null;
        return node;
      }
    };

    const mockDocument = {
      head,
      documentElement: head,
      body: head,
      currentScript: null,
      createElement(tag) {
        if (String(tag).toLowerCase() === 'script') {
          const s = makeScript();
          createdScripts.push(s);
          return s;
        }
        return {
          tagName: String(tag).toUpperCase(),
          dataset: Object.create(null),
          style: {},
          setAttribute() {},
          addEventListener() {},
          remove() {}
        };
      },
      querySelector(sel) {
        const m = /^script\[([^=\]]+)="([^"]+)"\]$/.exec(sel);
        if (!m) return null;
        return headChildren.find((el) => el.getAttribute(m[1]) === m[2]) || null;
      },
      querySelectorAll() {
        return [];
      }
    };

    const sandbox = {
      console,
      setTimeout,
      clearTimeout,
      URL,
      TextEncoder,
      TextDecoder,
      performance,
      Event: class Event {
        constructor(type) {
          this.type = type;
        }
      },
      document: mockDocument,
      navigator: { userAgent: 'Mozilla/5.0', platform: 'Linux' }
    };
    sandbox.window = sandbox;
    sandbox.globalThis = sandbox;
    sandbox.self = sandbox;

    const ctx = vm.createContext(sandbox);
    const codeLabSrc = fs.readFileSync(path.join(DIST, 'code-lab.js'), 'utf8');
    vm.runInContext(codeLabSrc, ctx, { filename: 'dist/code-lab.js' });
    return { ctx, sandbox, head, headChildren, createdScripts, makeScript };
  }

  await test('loadBrowserScriptChunk evicts failed script tags, cleans pre-existing error scripts, and auto-retries with cache busting', async () => {
    let behavior = 'error-then-load';
    let calls = 0;
    const { sandbox, head, headChildren, createdScripts, makeScript } = createBrowserChunkSandbox(
      (script) => {
        calls++;
        setTimeout(() => {
          if (behavior === 'error-then-load' && calls === 1) {
            script.dispatch('error');
            return;
          }
          sandbox.CodeLabSettingsDialog = {
            SettingsDialogController: function MockSettings() {}
          };
          script.dispatch('load');
        }, 5);
      }
    );

    // Seed a pre-existing errored script tag in document.head
    const poisoned = makeScript();
    poisoned.src = '/dist/chunks/settings-dialog.js';
    poisoned.setAttribute('data-codelab-settings-dialog', '/dist/chunks/settings-dialog.js');
    poisoned.dataset.codelabLoaded = 'error';
    head.children.push(poisoned);
    poisoned.parentNode = head;

    const loaded = await sandbox.CodeLab.ensureSettingsDialog();
    assert.ok(loaded && typeof loaded.SettingsDialogController === 'function');
    assert.equal(
      headChildren.includes(poisoned),
      false,
      'pre-existing errored script must be evicted from DOM'
    );
    assert.equal(
      createdScripts.length,
      2,
      'initial error must trigger exactly 1 automatic cache-busted retry'
    );
    assert.equal(
      headChildren.includes(createdScripts[0]),
      false,
      'failed first attempt script must be evicted from DOM'
    );
    assert.match(
      createdScripts[1].src,
      /[?&]_codelab_retry=1_/,
      'automatic retry must append cache-busting query param'
    );
    assert.equal(
      createdScripts[1].dataset.codelabLoaded,
      'true',
      'successful retry script should remain marked loaded'
    );
  });

  await test('loadBrowserScriptChunk enforces timeout cleanup, caps automatic retries at 1, and recovers on next user retry', async () => {
    let mode = 'timeout';
    const { sandbox, headChildren, createdScripts } = createBrowserChunkSandbox((script) => {
      if (mode === 'timeout') {
        // Never fire load or error -> must time out and evict
        return;
      }
      setTimeout(() => {
        sandbox.CodeLabSettingsDialog = {
          SettingsDialogController: function MockSettings() {}
        };
        script.dispatch('load');
      }, 5);
    });

    sandbox.__CODELAB_CHUNK_TIMEOUT_MS__ = 25;
    const firstAttempt = await sandbox.CodeLab.ensureSettingsDialog();
    assert.equal(firstAttempt, null, 'timed-out chunk should resolve null after 1 retry');
    assert.equal(
      createdScripts.length,
      2,
      'should attempt initial load + 1 automatic retry (2 scripts total)'
    );
    assert.equal(headChildren.length, 0, 'all timed-out script tags must be evicted from DOM');

    // Network recovers -> user clicks Retry
    mode = 'succeed';
    const secondAttempt = await sandbox.CodeLab.ensureSettingsDialog();
    assert.ok(
      secondAttempt && typeof secondAttempt.SettingsDialogController === 'function',
      'subsequent user retry must succeed after timeout eviction'
    );
    assert.equal(createdScripts.length, 3, 'user retry should create a fresh 3rd script element');
  });

  await test('all seven lazy consumers recover on retry after simulated first-attempt script errors', async () => {
    const failCountByAttr = Object.create(null);
    const { sandbox, headChildren, createdScripts } = createBrowserChunkSandbox((script) => {
      const attrs = [
        'data-codelab-settings-dialog',
        'data-codelab-keybindings-editor',
        'data-codelab-sql-pack',
        'data-codelab-isogit-runtime',
        'data-codelab-xterm-runtime',
        'data-codelab-ext-python',
        'data-codelab-ext-cpp'
      ];
      const attr = attrs.find((a) => script.getAttribute(a));
      failCountByAttr[attr] = (failCountByAttr[attr] || 0) + 1;
      setTimeout(() => {
        // Fail both attempt 1 and automatic retry 1 (first 2 scripts), succeed on user retry (3rd script)
        if (failCountByAttr[attr] <= 2) {
          script.dispatch('error');
          return;
        }
        if (attr === 'data-codelab-settings-dialog') {
          sandbox.CodeLabSettingsDialog = {
            SettingsDialogController: function S() {}
          };
        } else if (attr === 'data-codelab-keybindings-editor') {
          sandbox.CodeLabKeybindingsEditor = {
            KeybindingsEditorController: function K() {}
          };
        } else if (attr === 'data-codelab-sql-pack') {
          sandbox.CodeLabSql = {
            createSqlEditor: () => ({}),
            formatSql: (s) => s,
            parseSqlEngineError: () => null
          };
        } else if (attr === 'data-codelab-isogit-runtime') {
          sandbox.CodeLabIsoGitRuntime = {
            init: async () => {},
            add: async () => {},
            commit: async () => 'abc',
            currentBranch: async () => 'main',
            listBranches: async () => ['main'],
            log: async () => []
          };
        } else if (attr === 'data-codelab-xterm-runtime') {
          sandbox.CodeLabXtermRuntime = {
            Terminal: function T() {},
            FitAddon: function F() {},
            WebLinksAddon: function W() {}
          };
        } else if (attr === 'data-codelab-ext-python') {
          sandbox.CodeLabPython = { pythonExtension: () => ({ activated: 'python' }) };
        } else if (attr === 'data-codelab-ext-cpp') {
          sandbox.CodeLabCpp = { cppExtension: () => ({ activated: 'cpp' }) };
        }
        script.dispatch('load');
      }, 5);
    });

    const consumers = [
      ['settings-dialog', () => sandbox.CodeLab.ensureSettingsDialog()],
      ['keybindings-editor', () => sandbox.CodeLab.ensureKeybindingsEditor()],
      ['sql-pack', () => sandbox.CodeLab.ensureSqlPack()],
      ['isogit-runtime', () => sandbox.CodeLabScm.loadIsoGitRuntime()],
      ['xterm-runtime', () => sandbox.CodeLabWorkbenchComponents.loadXtermRuntimeClasses()],
      ['python', () => sandbox.CodeLab.extensions.python.load()],
      ['cpp', () => sandbox.CodeLab.extensions.cpp.load()]
    ];

    for (const [label, invoke] of consumers) {
      const first = await invoke();
      assert.equal(first, null, `${label}: first call should fail cleanly when offline`);
      const second = await invoke();
      assert.ok(second, `${label}: retry call must recover once network returns`);
    }
    assert.equal(createdScripts.length, 21, '7 consumers * (2 failed + 1 recovered) = 21 scripts');
    assert.equal(headChildren.length, 7, 'only the 7 succeeded script tags should remain in DOM');
    assert.equal(
      sandbox.CodeLabWorkbenchComponents.hasXtermRuntimeLoadFailed(),
      false,
      'xterm adapter failure flag should clear after recovery'
    );
    // Legacy facade ensureUiDialogs() resolves merged module from both loaded split chunks
    const mergedDialogs = await sandbox.CodeLab.ensureUiDialogs();
    assert.ok(
      mergedDialogs &&
        typeof mergedDialogs.SettingsDialogController === 'function' &&
        typeof mergedDialogs.KeybindingsEditorController === 'function',
      'ensureUiDialogs() must resolve merged object containing both controllers'
    );
  });

  await test('openSettings and showKeyboardShortcutsReference show loading UI, cancel stale loads, and show Retry toast on failure', async () => {
    let pendingScripts = [];
    let scriptOutcome = 'error';
    const { sandbox } = createBrowserChunkSandbox((script) => {
      pendingScripts.push(script);
      if (scriptOutcome === 'immediate-error') {
        setTimeout(() => script.dispatch('error'), 5);
      } else if (scriptOutcome === 'immediate-load') {
        setTimeout(() => {
          if (script.getAttribute('data-codelab-settings-dialog')) {
            sandbox.CodeLabSettingsDialog = {
              SettingsDialogController: function MockSettings() {
                this.mountInline = (host) => {
                  host.innerHTML = '<div data-role="settings-inline-root">Mounted</div>';
                  this.isInlineMounted = true;
                };
              }
            };
          } else if (script.getAttribute('data-codelab-keybindings-editor')) {
            sandbox.CodeLabKeybindingsEditor = {
              KeybindingsEditorController: function MockKb() {
                this.mount = (slot) => {
                  slot.innerHTML =
                    '<dialog class="codelab-dialog" data-role="kb-mounted"></dialog>';
                };
                this.dispose = () => {};
              }
            };
          }
          script.dispatch('load');
        }, 5);
      }
    });

    const proto = sandbox.CodeLab.CodeLabWorkbench.prototype;

    function makeElement() {
      return {
        innerHTML: '',
        style: {},
        hidden: false,
        querySelector(sel) {
          if (sel === '[data-cl-lazy-loading="settings"]') {
            return this.innerHTML.includes('data-cl-lazy-loading="settings"') ? {} : null;
          }
          if (sel === '[data-cl-lazy-loading="shortcuts"]') {
            return this.innerHTML.includes('data-cl-lazy-loading="shortcuts"') ? {} : null;
          }
          return null;
        }
      };
    }

    // 1. Stale cancellation test for openSettings (tab switch before chunk resolves)
    const settingsHost = makeElement();
    const modalSlot = makeElement();
    const toasts = [];
    let openedJsonCount = 0;
    let mountedKbCount = 0;
    const fakeWb = {
      configuration: {},
      keybindings: {},
      commands: {},
      files: {},
      activeTab: 'main.js',
      settingsTabOpen: false,
      _modalOpenSeq: 0,
      container: {
        querySelector(sel) {
          if (sel === '#cl-settings-host') return settingsHost;
          if (sel === '#cl-modal-slot') return modalSlot;
          return null;
        }
      },
      _lazyLoadingMarkup: proto._lazyLoadingMarkup,
      _mountSettingsInline: proto._mountSettingsInline,
      openSettings: proto.openSettings,
      closeSettings: proto.closeSettings,
      showKeyboardShortcutsReference: proto.showKeyboardShortcutsReference,
      _syncActiveFileToView() {
        if (this.settingsTabOpen && this.activeTab === '__settings__') {
          this._mountSettingsInline(settingsHost);
        }
      },
      _captureModalReturnFocus() {},
      _renderModalCloseButton() {
        return '<button type="button" data-cl-action="close-modal" aria-label="Close">x</button>';
      },
      _openModalDialog() {
        this._modalOpenSeq = (this._modalOpenSeq || 0) + 1;
      },
      _renderKeyboardShortcutsFallback(slot) {
        slot.innerHTML = '<div data-role="kb-fallback">Fallback</div>';
      },
      _mountKeybindingsEditorModal(slot, uiDialogs) {
        mountedKbCount++;
        new uiDialogs.KeybindingsEditorController().mount(slot);
      },
      openWorkspaceSettingsJson() {
        openedJsonCount++;
        this.activeTab = '.codelab/settings.json';
      },
      _showToast(message, kind, opts) {
        toasts.push({ message, kind, opts });
      }
    };

    // Start openSettings while chunk is pending -> loading indicator must be visible
    scriptOutcome = 'manual';
    const staleSettingsPromise = fakeWb.openSettings();
    assert.ok(
      settingsHost.innerHTML.includes('data-cl-lazy-loading="settings"'),
      'openSettings must render loading indicator while ensureUiDialogs is pending'
    );
    // User switches to another file tab before chunk resolves
    fakeWb.activeTab = 'other.js';
    while (pendingScripts.length > 0) {
      pendingScripts.shift().dispatch('error');
      await new Promise((r) => setTimeout(r, 5));
    }
    await staleSettingsPromise;
    assert.equal(fakeWb.activeTab, 'other.js', 'stale settings load must not overwrite newer tab');
    assert.equal(openedJsonCount, 0, 'stale settings load must not open settings.json');
    assert.equal(toasts.length, 0, 'stale settings load must not show failure toast');

    // 2. Failure + Retry toast for openSettings
    scriptOutcome = 'immediate-error';
    await fakeWb.openSettings();
    assert.equal(openedJsonCount, 1, 'failed openSettings should fall back to settings.json');
    assert.equal(toasts.length, 1, 'failed openSettings should show error toast');
    assert.equal(toasts[0].kind, 'error');
    assert.equal(toasts[0].opts.actionLabel, 'Retry');

    // 3. Stale cancellation test for showKeyboardShortcutsReference (modal replaced while loading)
    scriptOutcome = 'manual';
    pendingScripts = [];
    const staleKbPromise = fakeWb.showKeyboardShortcutsReference();
    assert.ok(
      modalSlot.innerHTML.includes('data-cl-lazy-loading="shortcuts"'),
      'showKeyboardShortcutsReference must show loading indicator while pending'
    );
    // User opens another modal before chunk resolves
    fakeWb._openModalDialog();
    while (pendingScripts.length > 0) {
      pendingScripts.shift().dispatch('error');
      await new Promise((r) => setTimeout(r, 5));
    }
    await staleKbPromise;
    assert.equal(
      mountedKbCount,
      0,
      'stale shortcuts load must not mount after another modal opened'
    );
    assert.equal(toasts.length, 1, 'stale shortcuts load must not emit toast');

    // 4. Failure + Retry toast for showKeyboardShortcutsReference, then Retry succeeds
    scriptOutcome = 'immediate-error';
    await fakeWb.showKeyboardShortcutsReference();
    assert.ok(modalSlot.innerHTML.includes('data-role="kb-fallback"'));
    assert.equal(toasts.length, 2, 'failed shortcuts modal should show error toast');
    assert.equal(toasts[1].kind, 'error');
    assert.equal(toasts[1].opts.actionLabel, 'Retry');

    // Click Retry after network recovers
    scriptOutcome = 'immediate-load';
    await toasts[1].opts.onAction();
    assert.equal(mountedKbCount, 1, 'clicking Retry must mount full KeybindingsEditorController');
  });

  await test('activateOnWorkbench for Python and C++ shows Retry error toast on failure and recovers on Retry', async () => {
    let fail = true;
    const { sandbox } = createBrowserChunkSandbox((script) => {
      setTimeout(() => {
        if (fail) {
          script.dispatch('error');
          return;
        }
        if (script.getAttribute('data-codelab-ext-python')) {
          sandbox.CodeLabPython = {
            pythonExtension: (wb) => {
              wb.activated.push('python');
              return 'py-ok';
            }
          };
        }
        if (script.getAttribute('data-codelab-ext-cpp')) {
          sandbox.CodeLabCpp = {
            cppExtension: (wb) => {
              wb.activated.push('cpp');
              return 'cpp-ok';
            }
          };
        }
        script.dispatch('load');
      }, 5);
    });

    const toasts = [];
    const fakeWb = {
      files: {},
      activated: [],
      _showToast(message, kind, opts) {
        toasts.push({ message, kind, opts });
      }
    };

    const pyRes = await sandbox.CodeLab.extensions.python(fakeWb);
    assert.equal(pyRes, null);
    const cppRes = await sandbox.CodeLab.extensions.cpp(fakeWb);
    assert.equal(cppRes, null);
    assert.equal(toasts.length, 2, 'both Python and C++ failures must emit Retry error toasts');
    assert.equal(toasts[0].kind, 'error');
    assert.equal(toasts[0].opts.actionLabel, 'Retry');
    assert.equal(toasts[1].kind, 'error');
    assert.equal(toasts[1].opts.actionLabel, 'Retry');

    // Network recovers -> click Retry on both toasts
    fail = false;
    toasts[0].opts.onAction();
    toasts[1].opts.onAction();
    await new Promise((r) => setTimeout(r, 40));
    assert.equal(fakeWb.activated.includes('python'), true, 'Python Retry action must activate');
    assert.equal(fakeWb.activated.includes('cpp'), true, 'C++ Retry action must activate');
  });

  await test('_requestXtermRuntimeLoad uses a cooldown window instead of a permanent failure latch', async () => {
    let shouldSucceed = false;
    const { sandbox, createdScripts } = createBrowserChunkSandbox((script) => {
      setTimeout(() => {
        if (!shouldSucceed) {
          script.dispatch('error');
          return;
        }
        sandbox.CodeLabXtermRuntime = {
          Terminal: function T() {},
          FitAddon: function F() {},
          WebLinksAddon: function W() {}
        };
        script.dispatch('load');
      }, 5);
    });
    const proto = sandbox.CodeLab.CodeLabWorkbench.prototype;
    let drawerRenders = 0;

    const fakeWb = {
      options: { xtermRetryCooldownMs: 40 },
      container: {},
      drawerTab: 'terminal',
      _disposed: false,
      _isXtermLoadInCooldown: proto._isXtermLoadInCooldown,
      _requestXtermRuntimeLoad: proto._requestXtermRuntimeLoad,
      _renderDrawerBody() {
        drawerRenders++;
      }
    };

    fakeWb._requestXtermRuntimeLoad();
    await new Promise((r) => setTimeout(r, 30));
    const scriptsAfterFail = createdScripts.length;
    assert.equal(scriptsAfterFail, 2, 'initial xterm load should attempt + 1 auto-retry');
    assert.equal(fakeWb._isXtermLoadInCooldown(), true, 'failed load should enter cooldown');

    // Immediate retry during cooldown is suppressed
    fakeWb._requestXtermRuntimeLoad();
    await new Promise((r) => setTimeout(r, 10));
    assert.equal(
      createdScripts.length,
      scriptsAfterFail,
      'retry during cooldown should be skipped'
    );

    // After cooldown expires, retry runs and recovers
    await new Promise((r) => setTimeout(r, 50));
    assert.equal(fakeWb._isXtermLoadInCooldown(), false, 'cooldown should expire');
    shouldSucceed = true;
    fakeWb._requestXtermRuntimeLoad();
    await new Promise((r) => setTimeout(r, 30));
    assert.equal(createdScripts.length, 3, 'xterm load must retry after cooldown expires');
    assert.equal(drawerRenders, 1, 'successful xterm retry must re-render terminal drawer');
  });

  await test('dist/extensions/python.{js,esm.js} exclude worker/matplotlib runtime, stay under 15 KB gzip, and emit dist/chunks/python-runtime.js', () => {
    const zlib = require('node:zlib');
    const pyIifePath = path.join(DIST, 'extensions', 'python.js');
    const pyEsmPath = path.join(DIST, 'extensions', 'python.esm.js');
    const runtimeChunkPath = path.join(DIST, 'chunks', 'python-runtime.js');
    const cloudRuntimeChunkPath = path.join(
      ROOT,
      'examples',
      'cloud-ide',
      'public',
      'dist',
      'chunks',
      'python-runtime.js'
    );

    assert.ok(fs.existsSync(runtimeChunkPath), `Missing ${runtimeChunkPath}`);
    assert.ok(fs.existsSync(cloudRuntimeChunkPath), `Missing synced ${cloudRuntimeChunkPath}`);

    for (const [label, filePath] of [
      ['dist/extensions/python.js', pyIifePath],
      ['dist/extensions/python.esm.js', pyEsmPath]
    ]) {
      const raw = fs.readFileSync(filePath);
      const src = raw.toString('utf8');
      const gz = zlib.gzipSync(raw, { level: 9 });
      assert.ok(
        gz.byteLength <= 15 * 1024,
        `${label} gzipped size ${(gz.byteLength / 1024).toFixed(2)} KB exceeds 15.00 KB cap`
      );
      assert.ok(
        !src.includes('__pythonWorkerMain') &&
          !src.includes('_CL_MAX_FIGURES') &&
          !src.includes('MPLBACKEND'),
        `${label} must not bundle __pythonWorkerMain or matplotlib capture harness`
      );
    }

    const runtimeSrc = fs.readFileSync(runtimeChunkPath, 'utf8');
    assert.ok(
      !runtimeSrc.includes('class ListNode:') && !runtimeSrc.includes('def DESCRIBE('),
      'dist/chunks/python-runtime.js must not duplicate BUILTIN_PYTHON_MODULES'
    );
  });

  await test('pythonExtension(preload: false) seeds VFS synchronously without loading python-runtime.js until execution/pip', async () => {
    const vm = require('node:vm');
    const pyBundleSrc = fs.readFileSync(path.join(DIST, 'extensions', 'python.js'), 'utf8');
    const createdScripts = [];
    let factoryCalls = 0;
    let swBridgeForwarded = null;
    let execCalls = 0;
    let listCalls = 0;

    const fakeRuntimeModule = {
      createPythonToolchainRuntime(options, builtinModules) {
        factoryCalls++;
        assert.ok(
          builtinModules && builtinModules['/usr/lib/python/codelab_dsa.py'],
          'builtinModules must be passed from thin entry into runtime factory'
        );
        return {
          options,
          pyodide: null,
          _loadingPromise: null,
          setSwStdinBridge(bridge) {
            swBridgeForwarded = bridge;
          },
          isLoaded() {
            return execCalls > 0;
          },
          interrupt() {
            return false;
          },
          dispose() {},
          async preload() {
            return {};
          },
          async ensureLoaded() {
            return {};
          },
          async installPackages() {
            return { ok: true, installed: [], failed: [] };
          },
          async listPackages() {
            listCalls++;
            return { ok: true, packages: [] };
          },
          async freezePackages() {
            return { ok: true, lines: [] };
          },
          async showPackage() {
            return { ok: false, error: 'not found' };
          },
          async uninstallPackages() {
            return { ok: true, uninstalled: [] };
          },
          async execute() {
            execCalls++;
            return {
              ok: true,
              exitCode: 0,
              stdout: 'ok\n',
              stderr: '',
              peakMemoryBytes: 0,
              durationMs: 1
            };
          }
        };
      }
    };

    const sandbox = {
      console,
      setTimeout,
      clearTimeout,
      URL,
      Promise,
      Object,
      Array,
      Map,
      Set,
      WeakMap,
      WeakSet,
      RegExp,
      Error,
      TypeError,
      JSON,
      Math,
      Date,
      Number,
      String,
      Boolean
    };
    sandbox.globalThis = sandbox;
    sandbox.window = sandbox;
    sandbox.document = {
      currentScript: { src: 'https://cdn.example.com/pkg/dist/extensions/python.js' },
      querySelector: () => null,
      querySelectorAll: () => [],
      head: {
        appendChild(script) {
          createdScripts.push(script);
          setTimeout(() => {
            sandbox.CodeLabPythonRuntime = fakeRuntimeModule;
            if (script._listeners.load) {
              for (const fn of script._listeners.load.slice()) fn();
            }
          }, 5);
        }
      },
      createElement() {
        const attrs = {};
        const listeners = {};
        return {
          src: '',
          async: false,
          dataset: {},
          _attrs: attrs,
          _listeners: listeners,
          setAttribute(k, v) {
            attrs[k] = v;
          },
          addEventListener(evt, fn) {
            listeners[evt] = listeners[evt] || [];
            listeners[evt].push(fn);
          },
          removeEventListener(evt, fn) {
            if (!listeners[evt]) return;
            listeners[evt] = listeners[evt].filter((f) => f !== fn);
          },
          remove() {}
        };
      }
    };

    vm.runInNewContext(pyBundleSrc, sandbox, { filename: 'dist/extensions/python.js' });
    const pyMod = sandbox.CodeLabPython;
    assert.ok(pyMod && typeof pyMod.pythonExtension === 'function');

    const fakeBridge = {
      isReady: () => true,
      getEndpoint: () => null,
      setHandler: () => {}
    };
    const mockWb = {
      enabledLanguages: new Set(['js']),
      vfs: {},
      files: {},
      _getSwStdinBridge: () => fakeBridge
    };

    pyMod.pythonExtension(mockWb, { preload: false });

    assert.ok(
      mockWb.vfs['/usr/lib/python/codelab_dsa.py'],
      'codelab_dsa.py must be seeded synchronously on mount'
    );
    assert.ok(
      mockWb.vfs['/usr/lib/python/codelab_test.py'],
      'codelab_test.py must be seeded synchronously on mount'
    );
    assert.equal(mockWb.pythonToolchain.isLoaded(), false);
    assert.equal(
      createdScripts.length,
      0,
      'python-runtime.js must not be requested when preload is false'
    );

    // Synchronous methods must remain non-blocking and must not load chunk
    assert.equal(mockWb.pythonToolchain.interrupt(), false);
    assert.equal(createdScripts.length, 0);

    // First async execution triggers exactly one script load from relative ../chunks/python-runtime.js
    const res = await mockWb.pythonToolchain.execute({ source: 'print("ok")' });
    assert.equal(res.ok, true);
    assert.equal(createdScripts.length, 1);
    assert.equal(
      createdScripts[0].src,
      'https://cdn.example.com/pkg/dist/chunks/python-runtime.js',
      'python-runtime.js must resolve relative to extensions/python.js'
    );
    assert.equal(factoryCalls, 1);
    assert.equal(swBridgeForwarded, fakeBridge, 'queued SW stdin bridge must be forwarded');

    // Subsequent async calls reuse cached runtime with zero extra script requests
    await mockWb.pythonToolchain.listPackages();
    await mockWb.pythonToolchain.execute({ source: 'print("again")' });
    assert.equal(createdScripts.length, 1);
    assert.equal(factoryCalls, 1);
    assert.equal(execCalls, 2);
    assert.equal(listCalls, 1);
  });

  await test('web-preview.js and scm-panel.js support URL override hooks, style injection, and Node/browser on-demand loading', async () => {
    // 1. Node sync & async loading via CodeLabWorkbenchComponents
    const sdk = loadCodeLab();
    const wbComp = globalThis.CodeLabWorkbenchComponents;
    assert.equal(typeof wbComp.ensureWebPreviewChunk, 'function');
    assert.equal(typeof wbComp.ensureScmPanelChunk, 'function');
    assert.equal(typeof wbComp.registerCodeLabMonacoThemes, 'function');
    const wpNode = await wbComp.ensureWebPreviewChunk();
    assert.ok(wpNode && typeof wpNode.ensureWebPreviewStylesInjected === 'function');
    const spNode = await wbComp.ensureScmPanelChunk();
    assert.ok(spNode && typeof spNode.SCM_PANEL_METHODS._renderScmSidebar === 'function');
    assert.equal(typeof sdk.createGitState, 'function');
    assert.equal(typeof sdk.computeGitStatus, 'function');
    assert.equal(typeof sdk.stageFile, 'function');
    assert.equal(typeof sdk.unstageFile, 'function');
    assert.equal(typeof sdk.commitChanges, 'function');
    assert.equal(typeof sdk.computeShortCommitHash, 'function');

    // 2. Simulated browser URL overrides (__CODELAB_WEB_PREVIEW_URL__, __CODELAB_SCM_PANEL_URL__)
    const { sandbox, env } = loadBundleInMockBrowser('code-lab.js', {
      currentScriptSrc: 'https://cdn.example.test/dist/code-lab.js'
    });
    sandbox.__CODELAB_WEB_PREVIEW_URL__ = 'https://override.example.test/custom-web-preview.js';
    sandbox.__CODELAB_SCM_PANEL_URL__ = 'https://override.example.test/custom-scm-panel.js';

    const pWp = sandbox.CodeLabWorkbenchComponents.ensureWebPreviewChunk();
    const pSp = sandbox.CodeLabWorkbenchComponents.ensureScmPanelChunk();
    assert.equal(env.appendedScripts.length, 2);
    assert.equal(env.appendedScripts[0].src, 'https://override.example.test/custom-web-preview.js');
    assert.equal(env.appendedScripts[1].src, 'https://override.example.test/custom-scm-panel.js');

    let stylesInjectedBeforeRender = false;
    let renderedPreview = false;
    sandbox.CodeLabWebPreview = {
      WEB_PREVIEW_CSS: '.codelab-preview-chrome{display:flex}',
      ensureWebPreviewStylesInjected() {
        stylesInjectedBeforeRender = true;
        return true;
      },
      CodeLabCsp: { buildPreviewPolicy: () => "default-src 'none'" },
      WEB_PREVIEW_METHODS: {
        _renderWebPreview() {
          assert.equal(
            stylesInjectedBeforeRender,
            true,
            'web-preview styles must be injected before panel DOM renders'
          );
          renderedPreview = true;
        }
      }
    };
    sandbox.CodeLabScmPanel = {
      CodeLabScm: { createGitState: () => ({ initialized: true }) },
      SCM_PANEL_METHODS: {
        _renderScmSidebar() {
          return 'scm-ok';
        }
      }
    };
    env.appendedScripts[0].dispatch('load');
    env.appendedScripts[1].dispatch('load');
    assert.ok(await pWp);
    assert.ok(await pSp);

    // Triggering _renderWebPreview injects styles before rendering
    const proto = sandbox.CodeLab.CodeLabWorkbench.prototype;
    proto._renderWebPreview.call({ container: null });
    assert.equal(renderedPreview, true);
  });

  await test('Python/shell mount registers Monaco themes eagerly without fetching intellisense.js, web-preview.js, or scm-panel.js; opening .ts triggers intellisense', async () => {
    const { sandbox, env } = loadBundleInMockBrowser('code-lab.js', {
      currentScriptSrc: 'https://cdn.example.test/dist/code-lab.js'
    });
    const wbComp = sandbox.CodeLabWorkbenchComponents;
    const definedThemes = [];
    const mockMonaco = {
      editor: {
        defineTheme(name, data) {
          definedThemes.push({ name, base: data.base });
        }
      }
    };

    // Custom themes work synchronously with ZERO chunk fetches
    const themeName = wbComp.getMonacoThemeName('dark', mockMonaco);
    assert.equal(themeName, 'codelab-dark-modern');
    assert.ok(definedThemes.some((t) => t.name === 'codelab-dark-modern'));
    assert.ok(definedThemes.some((t) => t.name === 'codelab-light-modern'));
    assert.ok(definedThemes.some((t) => t.name === 'codelab-hc-black'));
    assert.equal(
      env.appendedScripts.length,
      0,
      'Monaco theme registration must not fetch intellisense.js'
    );

    // Python/shell workspace check: _workspaceNeedsIntellisense is false -> 0 fetches
    const proto = sandbox.CodeLab.CodeLabWorkbench.prototype;
    const pyWb = {
      instanceId: 'py-1',
      lang: 'py',
      files: { 'main.py': 'print("hi")\n', 'run.sh': 'echo hi\n' },
      activeFile: 'main.py',
      monaco: mockMonaco,
      logger: { debug() {} },
      _destroyed: false,
      _getPrimaryGroup: () => ({ editor: null }),
      _fileNeedsIntellisense: proto._fileNeedsIntellisense,
      _workspaceNeedsIntellisense: proto._workspaceNeedsIntellisense,
      _ensureMonacoIntellisenseReady: proto._ensureMonacoIntellisenseReady,
      _requestIntellisenseChunk: proto._requestIntellisenseChunk,
      _attachMonacoIntellisense: proto._attachMonacoIntellisense
    };
    assert.equal(pyWb._workspaceNeedsIntellisense(), false);
    assert.equal(env.appendedScripts.length, 0);

    // Opening a .ts file triggers ensureIntellisenseChunk and initializes syncTsConfigToMonaco + WorkspaceAtaController
    pyWb.files['app.ts'] = 'export const x: number = 1;\n';
    assert.equal(pyWb._fileNeedsIntellisense('app.ts'), true);
    let tsSynced = false;
    let ataScanned = false;
    pyWb._ensureMonacoIntellisenseReady();
    assert.equal(env.appendedScripts.length, 1);
    assert.ok(
      env.appendedScripts[0].src.endsWith('/chunks/intellisense.js'),
      `expected intellisense.js fetch, got ${env.appendedScripts[0].src}`
    );
    sandbox.CodeLabIntellisense = {
      initializeMonacoIntelligence() {},
      syncTsConfigToMonaco() {
        tsSynced = true;
      },
      WorkspaceAtaController: class {
        scheduleScan() {
          ataScanned = true;
        }
      },
      extractDocumentSymbols: () => []
    };
    env.appendedScripts[0].dispatch('load');
    await new Promise((r) => setTimeout(r, 15));
    assert.equal(tsSynced, true, 'opening .ts file must run syncTsConfigToMonaco');
    assert.equal(ataScanned, true, 'opening .ts file must initialize WorkspaceAtaController');
  });

  console.log('\n────────────────────────────────────────────────────────────────────────────');
  console.log(`Lazy Bundles Suite Complete: ${passed} passed, ${failed} failed`);
  console.log('────────────────────────────────────────────────────────────────────────────\n');

  if (failed > 0) {
    process.exit(1);
  }
})();
