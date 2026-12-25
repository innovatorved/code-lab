/**
 * Regression & Performance Test Suite: VFS Parent-to-Children Adjacency Index
 *
 * Verifies:
 * 1. createVirtualFs (src/runtime.ts) readdirSync matches a full-scan reference
 *    oracle across every mutation method (names, withFileTypes, sort order, errors).
 * 2. createFallbackVfs (src/shell.ts) readdirSync & rmdirSync match expected
 *    directory contents, protected directory invariants, and error semantics across
 *    every mutation method.
 * 3. Protected directories ('/', '/tmp', '/workspace') stay intact in both dirs
 *    and parent readdirSync('/') during recursive rmSync, rmdirSync, and renameSync.
 * 4. Recursive walks scale linearly rather than quadratically (regression guard).
 */

'use strict';

const assert = require('node:assert/strict');
const { runtime, shell: shellModule } = require('./helpers/load');

let passed = 0;

async function runTest(name, fn) {
  try {
    await fn();
    passed++;
    console.log(`  ✓ ${name}`);
  } catch (err) {
    console.error(`  ✗ ${name}:`, err && err.message ? err.message : err);
    throw err;
  }
}

/**
 * Full-scan reference oracle computed from createVirtualFs()._exportRawState().
 */
function referenceReaddirFromRawState(rawState, dirPath) {
  const { dirs, files } = rawState;
  const prefix = dirPath === '/' ? '/' : dirPath + '/';
  const children = new Map();
  for (const d of dirs) {
    if (d !== dirPath && d.startsWith(prefix)) {
      const first = d.slice(prefix.length).split('/')[0];
      if (first) children.set(first, true);
    }
  }
  for (const f of files.keys()) {
    if (f.startsWith(prefix)) {
      const rest = f.slice(prefix.length);
      if (!rest.includes('/')) children.set(rest, false);
    }
  }
  const names = Array.from(children.keys()).sort();
  return { names, children };
}

function assertRuntimeMatchesOracle(vfs, contextLabel) {
  const rawState = vfs._exportRawState();
  for (const d of rawState.dirs) {
    const ref = referenceReaddirFromRawState(rawState, d);
    const actualNames = vfs.readdirSync(d);
    assert.deepStrictEqual(
      actualNames,
      ref.names,
      `[${contextLabel}] readdirSync('${d}') names mismatch`
    );

    const actualDirents = vfs.readdirSync(d, { withFileTypes: true });
    assert.deepStrictEqual(
      actualDirents.map((e) => e.name),
      ref.names,
      `[${contextLabel}] readdirSync('${d}', withFileTypes) names mismatch`
    );
    for (const dirent of actualDirents) {
      const expectedIsDir = ref.children.get(dirent.name);
      assert.strictEqual(
        dirent.isDirectory(),
        expectedIsDir,
        `[${contextLabel}] dirent '${d}/${dirent.name}' isDirectory mismatch`
      );
      assert.strictEqual(
        dirent.isFile(),
        !expectedIsDir,
        `[${contextLabel}] dirent '${d}/${dirent.name}' isFile mismatch`
      );
      assert.strictEqual(
        dirent.isSymbolicLink(),
        false,
        `[${contextLabel}] dirent '${d}/${dirent.name}' isSymbolicLink mismatch`
      );
    }
  }
}

function walkRuntime(vfs, dir) {
  let count = 0;
  const entries = vfs.readdirSync(dir, { withFileTypes: true });
  for (const e of entries) {
    count++;
    if (e.isDirectory()) {
      count += walkRuntime(vfs, (dir === '/' ? '' : dir) + '/' + e.name);
    }
  }
  return count;
}

async function main() {
  console.log('======================================================================');
  console.log('  VFS ADJACENCY INDEX REGRESSION & SCALING TEST SUITE');
  console.log('======================================================================\n');

  // ── 1. createVirtualFs (src/runtime.ts) ──────────────────────────────────
  console.log('--- Suite 1: createVirtualFs (src/runtime.ts) ---');

  await runTest('1.1 Initial seeding, default dirs, lexicographical sort, and error codes', () => {
    const vfs = runtime.createVirtualFs({
      'b.txt': 'b',
      'A.txt': 'A',
      'a.txt': 'a',
      'nested/deep/file.js': 'console.log(1);',
      '/tmp/seed.log': 'tmp-log'
    });

    assertRuntimeMatchesOracle(vfs, 'initial');
    // Default Array.prototype.sort() puts uppercase 'A.txt' before lowercase 'a.txt'
    assert.deepStrictEqual(vfs.readdirSync('/workspace'), ['A.txt', 'a.txt', 'b.txt', 'nested']);
    assert.deepStrictEqual(vfs.readdirSync('/tmp'), ['seed.log']);

    assert.throws(
      () => vfs.readdirSync('/workspace/a.txt'),
      (err) => err && err.code === 'ENOTDIR'
    );
    assert.throws(
      () => vfs.readdirSync('/workspace/missing'),
      (err) => err && err.code === 'ENOENT'
    );
  });

  await runTest('1.2 Every mutation method stays synchronized with full-scan oracle', () => {
    const vfs = runtime.createVirtualFs({ 'init.txt': 'init' });
    assertRuntimeMatchesOracle(vfs, 'start');

    // mkdirSync (non-recursive & recursive)
    vfs.mkdirSync('/workspace/dir1');
    vfs.mkdirSync('/workspace/dir2/sub1/sub2', { recursive: true });
    assertRuntimeMatchesOracle(vfs, 'mkdirSync');

    // mkdtempSync
    const tmpDir = vfs.mkdtempSync('/tmp/work-');
    assert.ok(vfs.readdirSync('/tmp').some((name) => tmpDir.endsWith('/' + name)));
    assertRuntimeMatchesOracle(vfs, 'mkdtempSync');

    // openSync ('w', 'a', 'wx')
    const fdW = vfs.openSync('/workspace/dir1/opened-w.txt', 'w');
    vfs.writeSync(fdW, 'hello');
    vfs.closeSync(fdW);
    const fdA = vfs.openSync('/workspace/dir1/opened-a.txt', 'a');
    vfs.writeSync(fdA, 'world');
    vfs.closeSync(fdA);
    const fdWx = vfs.openSync('/workspace/dir1/opened-wx.txt', 'wx');
    vfs.closeSync(fdWx);
    assertRuntimeMatchesOracle(vfs, 'openSync');

    // writeFileSync (new & overwrite)
    vfs.writeFileSync('/workspace/dir1/written.txt', 'v1');
    vfs.writeFileSync('/workspace/dir1/written.txt', 'v2');
    assertRuntimeMatchesOracle(vfs, 'writeFileSync');

    // appendFileSync (new & existing)
    vfs.appendFileSync('/workspace/dir1/appended.txt', 'line1\n');
    vfs.appendFileSync('/workspace/dir1/appended.txt', 'line2\n');
    assertRuntimeMatchesOracle(vfs, 'appendFileSync');

    // copyFileSync
    vfs.copyFileSync('/workspace/dir1/written.txt', '/workspace/dir2/copied.txt');
    assertRuntimeMatchesOracle(vfs, 'copyFileSync');

    // unlinkSync
    vfs.unlinkSync('/workspace/dir1/opened-wx.txt');
    assertRuntimeMatchesOracle(vfs, 'unlinkSync');

    // renameSync (file & file-to-self)
    vfs.renameSync('/workspace/dir1/written.txt', '/workspace/dir2/sub1/moved.txt');
    vfs.renameSync('/workspace/dir2/sub1/moved.txt', '/workspace/dir2/sub1/moved.txt');
    assert.strictEqual(vfs.readFileSync('/workspace/dir2/sub1/moved.txt', 'utf8'), 'v2');
    assertRuntimeMatchesOracle(vfs, 'renameSync-file');

    // renameSync (directory with nested subdirs & files)
    vfs.renameSync('/workspace/dir2', '/workspace/dir2-renamed');
    assert.ok(!vfs.readdirSync('/workspace').includes('dir2'));
    assert.ok(vfs.readdirSync('/workspace').includes('dir2-renamed'));
    assert.deepStrictEqual(vfs.readdirSync('/workspace/dir2-renamed/sub1'), ['moved.txt', 'sub2']);
    assertRuntimeMatchesOracle(vfs, 'renameSync-dir');

    // renameSync onto existing empty directory succeeds; non-empty throws ENOTEMPTY
    vfs.mkdirSync('/workspace/empty-dst');
    vfs.mkdirSync('/workspace/src-dir');
    vfs.writeFileSync('/workspace/src-dir/f.txt', 'data');
    vfs.renameSync('/workspace/src-dir', '/workspace/empty-dst');
    assert.deepStrictEqual(vfs.readdirSync('/workspace/empty-dst'), ['f.txt']);
    assertRuntimeMatchesOracle(vfs, 'renameSync-onto-empty-dir');

    vfs.mkdirSync('/workspace/another-src');
    assert.throws(
      () => vfs.renameSync('/workspace/another-src', '/workspace/empty-dst'),
      (err) => err && err.code === 'ENOTEMPTY'
    );
    assert.throws(
      () => vfs.renameSync('/workspace/another-src', '/workspace/init.txt'),
      (err) => err && err.code === 'ENOTDIR'
    );
    assert.throws(
      () => vfs.renameSync('/workspace/dir2-renamed', '/workspace/dir2-renamed/sub1/child'),
      (err) => err && err.code === 'EINVAL'
    );
    assertRuntimeMatchesOracle(vfs, 'renameSync-errors');

    // rmdirSync & rmSync (non-recursive ENOTEMPTY, empty removal, recursive removal)
    assert.throws(
      () => vfs.rmdirSync('/workspace/dir2-renamed'),
      (err) => err && err.code === 'ENOTEMPTY'
    );
    assert.throws(
      () => vfs.rmSync('/workspace/dir2-renamed', { recursive: false }),
      (err) => err && err.code === 'ENOTEMPTY'
    );
    vfs.rmdirSync('/workspace/another-src');
    assertRuntimeMatchesOracle(vfs, 'rmdirSync-empty');

    vfs.rmSync('/workspace/dir2-renamed', { recursive: true });
    assert.ok(!vfs.readdirSync('/workspace').includes('dir2-renamed'));
    assertRuntimeMatchesOracle(vfs, 'rmSync-recursive');
  });

  await runTest(
    '1.3 Protected directories survive recursive rmSync and renameSync in createVirtualFs',
    () => {
      const vfs = runtime.createVirtualFs({
        'a/b/c.txt': 'hi',
        '/tmp/t1/t2.txt': 'tmp'
      });

      vfs.rmSync('/workspace', { recursive: true });
      assert.deepStrictEqual(vfs.readdirSync('/workspace'), []);
      assert.ok(vfs.readdirSync('/').includes('workspace'));
      assertRuntimeMatchesOracle(vfs, 'rmSync-/workspace');

      vfs.renameSync('/tmp', '/tmp-moved');
      assert.ok(vfs.readdirSync('/').includes('tmp'));
      assert.ok(vfs.readdirSync('/').includes('tmp-moved'));
      assert.deepStrictEqual(vfs.readdirSync('/tmp'), []);
      assert.deepStrictEqual(vfs.readdirSync('/tmp-moved'), ['t1']);
      assertRuntimeMatchesOracle(vfs, 'renameSync-/tmp');

      vfs.rmSync('/', { recursive: true });
      assert.deepStrictEqual(vfs.readdirSync('/'), ['tmp', 'workspace']);
      assert.deepStrictEqual(vfs.readdirSync('/workspace'), []);
      assert.deepStrictEqual(vfs.readdirSync('/tmp'), []);
      assertRuntimeMatchesOracle(vfs, 'rmSync-/');
    }
  );

  // ── 2. createFallbackVfs (src/shell.ts) ──────────────────────────────────
  console.log('\n--- Suite 2: createFallbackVfs (src/shell.ts) ---');

  await runTest(
    '2.1 Every fallback VFS mutation method updates readdirSync and rmdirSync accurately',
    () => {
      const sh = shellModule.createPosixShell();
      const vfs = sh.vfs;

      assert.deepStrictEqual(vfs.readdirSync('/'), ['etc', 'home', 'tmp', 'workspace']);
      assert.deepStrictEqual(vfs.readdirSync('/home'), ['codelab', 'user']);

      // writeFileSync (including auto-created parent dirs) & sort order
      vfs.writeFileSync('/workspace/b.txt', 'b');
      vfs.writeFileSync('/workspace/A.txt', 'A');
      vfs.writeFileSync('/workspace/a.txt', 'a');
      vfs.writeFileSync('/workspace/auto/deep/file.txt', 'deep');
      assert.deepStrictEqual(vfs.readdirSync('/workspace'), ['A.txt', 'a.txt', 'auto', 'b.txt']);
      assert.deepStrictEqual(vfs.readdirSync('/workspace/auto'), ['deep']);
      assert.deepStrictEqual(vfs.readdirSync('/workspace/auto/deep'), ['file.txt']);

      // ENOTDIR on file and missing path
      assert.throws(
        () => vfs.readdirSync('/workspace/a.txt'),
        (err) => err && err.code === 'ENOTDIR'
      );
      assert.throws(
        () => vfs.readdirSync('/workspace/does-not-exist'),
        (err) => err && err.code === 'ENOTDIR'
      );

      // appendFileSync
      vfs.appendFileSync('/workspace/log.txt', 'one\n');
      vfs.appendFileSync('/workspace/log.txt', 'two\n');
      assert.ok(vfs.readdirSync('/workspace').includes('log.txt'));

      // symlinkSync
      vfs.symlinkSync('/workspace/a.txt', '/workspace/link-a.txt');
      assert.ok(vfs.readdirSync('/workspace').includes('link-a.txt'));

      // copyFileSync
      vfs.copyFileSync('/workspace/a.txt', '/workspace/copy-a.txt');
      assert.ok(vfs.readdirSync('/workspace').includes('copy-a.txt'));

      // mkdirSync (non-recursive & recursive)
      vfs.mkdirSync('/workspace/m1');
      vfs.mkdirSync('/workspace/m2/x/y', { recursive: true });
      assert.deepStrictEqual(vfs.readdirSync('/workspace/m2'), ['x']);
      assert.deepStrictEqual(vfs.readdirSync('/workspace/m2/x'), ['y']);
      assert.deepStrictEqual(vfs.readdirSync('/workspace/m2/x/y'), []);

      // rmdirSync (ENOTEMPTY on non-empty dir with subdir or file, succeeds on empty)
      assert.throws(
        () => vfs.rmdirSync('/workspace/m2'),
        (err) => err && err.code === 'ENOTEMPTY'
      );
      assert.throws(
        () => vfs.rmdirSync('/workspace/auto/deep'),
        (err) => err && err.code === 'ENOTEMPTY'
      );
      vfs.rmdirSync('/workspace/m1');
      assert.ok(!vfs.readdirSync('/workspace').includes('m1'));

      // unlinkSync
      vfs.unlinkSync('/workspace/link-a.txt');
      assert.ok(!vfs.readdirSync('/workspace').includes('link-a.txt'));

      // renameSync (file, file-to-self, nested directory)
      vfs.renameSync('/workspace/copy-a.txt', '/workspace/copy-a.txt');
      assert.ok(vfs.readdirSync('/workspace').includes('copy-a.txt'));
      vfs.renameSync('/workspace/copy-a.txt', '/workspace/auto/moved-a.txt');
      assert.ok(!vfs.readdirSync('/workspace').includes('copy-a.txt'));
      assert.deepStrictEqual(vfs.readdirSync('/workspace/auto'), ['deep', 'moved-a.txt']);

      vfs.renameSync('/workspace/auto', '/workspace/auto-moved');
      assert.ok(!vfs.readdirSync('/workspace').includes('auto'));
      assert.ok(vfs.readdirSync('/workspace').includes('auto-moved'));
      assert.deepStrictEqual(vfs.readdirSync('/workspace/auto-moved'), ['deep', 'moved-a.txt']);
      assert.deepStrictEqual(vfs.readdirSync('/workspace/auto-moved/deep'), ['file.txt']);

      // rmSync (file, non-recursive dir throws EISDIR, recursive dir)
      vfs.rmSync('/workspace/log.txt');
      assert.ok(!vfs.readdirSync('/workspace').includes('log.txt'));
      assert.throws(
        () => vfs.rmSync('/workspace/auto-moved'),
        (err) => err && err.code === 'EISDIR'
      );
      vfs.rmSync('/workspace/auto-moved', { recursive: true });
      assert.ok(!vfs.readdirSync('/workspace').includes('auto-moved'));
    }
  );

  await runTest(
    '2.2 Protected directories survive rmSync, rmdirSync, and renameSync in createFallbackVfs',
    () => {
      const sh = shellModule.createPosixShell();
      const vfs = sh.vfs;

      vfs.writeFileSync('/workspace/sub/a.txt', 'a');
      vfs.writeFileSync('/tmp/sub/b.txt', 'b');

      vfs.rmSync('/workspace', { recursive: true });
      assert.deepStrictEqual(vfs.readdirSync('/workspace'), []);
      assert.ok(vfs.readdirSync('/').includes('workspace'));

      vfs.rmdirSync('/workspace');
      assert.ok(vfs.readdirSync('/').includes('workspace'));

      vfs.renameSync('/tmp', '/tmp-renamed');
      assert.ok(vfs.readdirSync('/').includes('tmp'));
      assert.ok(vfs.readdirSync('/').includes('tmp-renamed'));
      assert.deepStrictEqual(vfs.readdirSync('/tmp'), []);
      assert.deepStrictEqual(vfs.readdirSync('/tmp-renamed'), ['sub']);

      vfs.rmSync('/', { recursive: true });
      assert.deepStrictEqual(vfs.readdirSync('/'), ['tmp', 'workspace']);
      assert.deepStrictEqual(vfs.readdirSync('/workspace'), []);
      assert.deepStrictEqual(vfs.readdirSync('/tmp'), []);
    }
  );

  // ── 3. Scaling / Non-Quadratic Regression Guard ──────────────────────────
  console.log('\n--- Suite 3: Scaling Regression Guard ---');

  await runTest(
    '3.1 createVirtualFs recursive walk over 400 dirs / 2,000 files avoids quadratic blowup',
    () => {
      const files = {};
      for (let d = 0; d < 400; d++) {
        const dirName = `pkg_${Math.floor(d / 10)}/dir_${d}`;
        for (let f = 0; f < 5; f++) {
          files[`${dirName}/file_${f}.ts`] = `export const v = ${d * 5 + f};`;
        }
      }
      const vfs = runtime.createVirtualFs(files);
      // Warmup
      const warmCount = walkRuntime(vfs, '/workspace');
      assert.strictEqual(warmCount, 40 + 400 + 2000);

      const t0 = performance.now();
      const count = walkRuntime(vfs, '/workspace');
      const elapsedMs = performance.now() - t0;
      assert.strictEqual(count, 2440);
      // Baseline quadratic scan was ~75-85ms; indexed walk should be a few milliseconds (< 40ms generous CI budget)
      assert.ok(
        elapsedMs < 40,
        `Expected indexed recursive walk over 2,000 files to be < 40ms, took ${elapsedMs.toFixed(2)}ms`
      );
      console.log(`    (runtime 400 dirs / 2,000 files walk: ${elapsedMs.toFixed(2)}ms)`);
    }
  );

  await runTest('3.2 PosixShell find . over 3,000 files avoids quadratic blowup', async () => {
    const sh = shellModule.createPosixShell();
    const numFiles = 3000;
    const numDirs = 600;
    for (let i = 0; i < numFiles; i++) {
      const d = i % numDirs;
      sh.vfs.writeFileSync(`/workspace/g_${Math.floor(d / 10)}/d_${d}/f_${i}.txt`, 'x');
    }
    // Warmup
    const warm = await sh.execute('find .');
    assert.strictEqual(warm.code, 0);

    const t0 = performance.now();
    const res = await sh.execute('find .');
    const elapsedMs = performance.now() - t0;
    assert.strictEqual(res.code, 0);
    const lines = res.stdout.trim().split('\n');
    assert.strictEqual(lines.length, 1 + 60 + 600 + 3000);
    // Baseline quadratic scan was ~190-360ms; indexed find should be well under 100ms
    assert.ok(
      elapsedMs < 100,
      `Expected indexed find . over 3,000 files to be < 100ms, took ${elapsedMs.toFixed(2)}ms`
    );
    console.log(`    (shell find . 3,000 files: ${elapsedMs.toFixed(2)}ms)`);
  });

  console.log(`\n✓ All ${passed} VFS adjacency index tests passed.`);
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});
