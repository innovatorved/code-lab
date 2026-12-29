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

  await test('lazy runtime chunks are emitted in dist/chunks/ and synced to examples/cloud-ide', () => {
    for (const chunk of ['xterm-runtime.js', 'isogit-runtime.js']) {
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
