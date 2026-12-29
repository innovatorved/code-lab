#!/usr/bin/env node
'use strict';

/**
 * Regression suite for lazy-loaded heavy engines (@xterm/xterm, isomorphic-git)
 * and Zod-free standalone extension bundles (guided-lab, cpp, python).
 */

const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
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
        !/xterm-screen|BufferService|CoreBrowserService/.test(src),
        `${label} must not bundle @xterm/xterm`
      );
    }
  });

  await test('dist/code-lab.js and dist/code-lab.esm.js do not inline C++, Python, SQL, SettingsDialog, or KeybindingsEditor', () => {
    const mainSrc = fs.readFileSync(path.join(DIST, 'code-lab.js'), 'utf8');
    const esmSrc = fs.readFileSync(path.join(DIST, 'code-lab.esm.js'), 'utf8');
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
    }
  });

  await test('lazy runtime chunks (xterm, isogit, ui-dialogs) are emitted in dist/chunks/ and synced to examples/cloud-ide', () => {
    for (const chunk of ['xterm-runtime.js', 'isogit-runtime.js', 'ui-dialogs.js']) {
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
    const uiDialogsMod = require(path.join(DIST, 'chunks', 'ui-dialogs.js'));
    assert.equal(
      typeof uiDialogsMod.SettingsDialogController,
      'function',
      'dist/chunks/ui-dialogs.js must export SettingsDialogController'
    );
    assert.equal(
      typeof uiDialogsMod.KeybindingsEditorController,
      'function',
      'dist/chunks/ui-dialogs.js must export KeybindingsEditorController'
    );
  });

  await test('built SQL_EDITOR_CSS and SETTINGS_COMPONENT_CSS are minified and shrink by >= 4.30 KB raw', () => {
    const sqlSrc = fs.readFileSync(path.join(ROOT, 'packages/sql/src/styles.ts'), 'utf8');
    const settingsSrc = fs.readFileSync(
      path.join(ROOT, 'packages/ui/src/settings-dialog.ts'),
      'utf8'
    );
    const sqlMatch = /export const SQL_EDITOR_CSS\s*=\s*`([\s\S]*?)`;/.exec(sqlSrc);
    const settingsMatch = /export const SETTINGS_COMPONENT_CSS\s*=\s*`([\s\S]*?)`;/.exec(
      settingsSrc
    );
    assert.ok(sqlMatch, 'Expected SQL_EDITOR_CSS template literal in source');
    assert.ok(settingsMatch, 'Expected SETTINGS_COMPONENT_CSS template literal in source');

    const sqlMod = require(path.join(DIST, 'code-lab-sql.umd.js'));
    const uiDialogsMod = require(path.join(DIST, 'chunks', 'ui-dialogs.js'));
    assert.equal(typeof sqlMod.SQL_EDITOR_CSS, 'string');
    assert.equal(typeof uiDialogsMod.SETTINGS_COMPONENT_CSS, 'string');
    assert.ok(sqlMod.SQL_EDITOR_CSS.length > 0 && !sqlMod.SQL_EDITOR_CSS.includes('\n  '));
    assert.ok(
      uiDialogsMod.SETTINGS_COMPONENT_CSS.length > 0 &&
        !uiDialogsMod.SETTINGS_COMPONENT_CSS.includes('\n  ')
    );

    const rawSourceBytes =
      Buffer.byteLength(sqlMatch[1], 'utf8') + Buffer.byteLength(settingsMatch[1], 'utf8');
    const builtBytes =
      Buffer.byteLength(sqlMod.SQL_EDITOR_CSS, 'utf8') +
      Buffer.byteLength(uiDialogsMod.SETTINGS_COMPONENT_CSS, 'utf8');
    const savedKb = (rawSourceBytes - builtBytes) / 1024;
    assert.ok(
      savedKb >= 4.3,
      `Expected >= 4.30 KB raw savings from minifying inline CSS, got ${savedKb.toFixed(2)} KB`
    );
  });

  await test('lazy loaders for C++, Python, SQL, Settings, and Keybindings work in Node', async () => {
    const sdk = loadCodeLab();
    assert.equal(typeof sdk.extensions.cpp, 'function');
    assert.equal(typeof sdk.extensions.python, 'function');
    assert.equal(typeof sdk.extensions.cpp.load, 'function');
    assert.equal(typeof sdk.extensions.python.load, 'function');
    assert.equal(typeof sdk.ensureSqlPack, 'function');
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

  console.log('\n────────────────────────────────────────────────────────────────────────────');
  console.log(`Lazy Bundles Suite Complete: ${passed} passed, ${failed} failed`);
  console.log('────────────────────────────────────────────────────────────────────────────\n');

  if (failed > 0) {
    process.exit(1);
  }
})();
