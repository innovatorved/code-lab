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
        !/xterm-screen|BufferService|CoreBrowserService|SearchLineCache/.test(src),
        `${label} must not bundle @xterm/xterm or @xterm/addon-search`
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
    const xtermChunkSrc = fs.readFileSync(path.join(DIST, 'chunks', 'xterm-runtime.js'), 'utf8');
    assert.ok(
      /\bSearchAddon\b/.test(xtermChunkSrc),
      'dist/chunks/xterm-runtime.js must export SearchAddon'
    );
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

  console.log('\n────────────────────────────────────────────────────────────────────────────');
  console.log(`Lazy Bundles Suite Complete: ${passed} passed, ${failed} failed`);
  console.log('────────────────────────────────────────────────────────────────────────────\n');

  if (failed > 0) {
    process.exit(1);
  }
})();
