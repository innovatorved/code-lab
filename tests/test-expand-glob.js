/**
 * Unit, Parity, & Performance Regression Test Suite: expandGlob Prefix-Pruned Segment Walker
 *
 * Verifies:
 * 1. Exact output parity with the legacy full-tree expandGlob implementation across
 *    single-level, nested, absolute, ./-prefixed, dotfile, character-class, trailing-/,
 *    globstar (**), and zero-match patterns.
 * 2. Error handling for ENOENT, ENOTDIR, EACCES, and minimal VFS objects.
 * 3. Bounded VFS call counts at 5,000 nested files (node_modules/ + .git/objects/):
 *    - expandGlob('*.ts') and expandGlob('src/*.ts') execute 1 readdirSync and 0 statSync.
 *    - Dotfile pruning prevents descending into .git/ during ** traversal.
 * 4. End-to-end PosixShell.execute('ls *.ts') and PosixShell.execute('echo src/*.ts')
 *    correctness and low latency at 5,000 nested files.
 */

'use strict';

const assert = require('node:assert/strict');
const { performance } = require('node:perf_hooks');
const { runtime, shell: shellModule } = require('./helpers/load');

const { expandGlob, PosixShell } = shellModule;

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
 * Legacy full-tree oracle matching the pre-optimization expandGlob implementation.
 */
function legacyGlobToRegExp(pattern) {
  if (pattern.length > 2048) return /(?!)/;
  const normalized = pattern
    .replace(/\*{3,}/g, '**')
    .replace(/(?:\*\*\/)+/g, '**/')
    .replace(/\*\*\/\*\*(?!\/)/g, '**');
  let regex = '^';
  let wildcards = 0;
  let i = 0;
  while (i < normalized.length) {
    const ch = normalized[i];
    if (ch === '*') {
      wildcards++;
      if (wildcards > 8) return /(?!)/;
      if (normalized[i + 1] === '*') {
        if (normalized[i + 2] === '/') {
          regex += '(?:.*/)?';
          i += 3;
          continue;
        }
        regex += '.*';
        i += 2;
        continue;
      }
      regex += '[^/]*';
      i++;
      continue;
    }
    if (ch === '?') {
      regex += '[^/]';
      i++;
      continue;
    }
    if (ch === '[') {
      const close = normalized.indexOf(']', i + 1);
      if (close !== -1) {
        let inner = normalized.slice(i + 1, close);
        if (inner.startsWith('!')) inner = '^' + inner.slice(1);
        regex += '[' + inner + ']';
        i = close + 1;
        continue;
      }
      regex += '\\[';
      i++;
      continue;
    }
    if ('\\^$.|+()[]{}'.includes(ch)) {
      regex += '\\' + ch;
    } else {
      regex += ch;
    }
    i++;
  }
  regex += '$';
  return new RegExp(regex);
}

function legacyExpandGlobOracle(pattern, cwd, vfs) {
  if (!vfs) return [pattern];
  if (!/[*?\[]/.test(pattern)) return [pattern];

  const isAbs = pattern.startsWith('/');
  const searchRoot = isAbs ? '/' : cwd;
  const allPaths = [];

  function traverse(currentDir, relPrefix) {
    let entries = [];
    try {
      if (typeof vfs.readdirSync === 'function') {
        entries = vfs.readdirSync(currentDir);
      }
    } catch (_) {
      return;
    }
    for (const entry of entries) {
      const full = currentDir === '/' ? '/' + entry : currentDir + '/' + entry;
      const rel = relPrefix ? relPrefix + '/' + entry : entry;
      allPaths.push({ full, rel });
      let isDir = false;
      try {
        if (typeof vfs.statSync === 'function') {
          isDir = vfs.statSync(full).isDirectory();
        }
      } catch (_) {
        isDir = false;
      }
      if (isDir) traverse(full, rel);
    }
  }

  traverse(searchRoot, '');

  const targetGlob = isAbs ? pattern : pattern.startsWith('./') ? pattern.slice(2) : pattern;
  const regex = legacyGlobToRegExp(targetGlob);

  const matches = [];
  for (const item of allPaths) {
    const candidate = isAbs ? item.full : item.rel;
    if (regex.test(candidate)) {
      const candParts = candidate.split('/').filter(Boolean);
      const patParts = targetGlob.split('/').filter(Boolean);
      let dotMismatch = false;
      for (let idx = 0; idx < candParts.length; idx++) {
        const cp = candParts[idx];
        const pp = patParts[idx] !== undefined ? patParts[idx] : patParts[patParts.length - 1];
        if (cp && cp.startsWith('.') && pp && !pp.startsWith('.')) {
          dotMismatch = true;
          break;
        }
      }
      if (!dotMismatch) {
        matches.push(isAbs ? item.full : pattern.startsWith('./') ? './' + item.rel : item.rel);
      }
    }
  }

  matches.sort();
  return matches.length > 0 ? matches : [pattern];
}

function createInstrumentedVfs(baseVfs) {
  const counts = { readdirSync: 0, statSync: 0, readdirPaths: [], statPaths: [] };
  const proxy = {
    readdirSync(p, opts) {
      counts.readdirSync++;
      counts.readdirPaths.push(p);
      return baseVfs.readdirSync(p, opts);
    },
    statSync(p) {
      counts.statSync++;
      counts.statPaths.push(p);
      return baseVfs.statSync(p);
    },
    resetCounts() {
      counts.readdirSync = 0;
      counts.statSync = 0;
      counts.readdirPaths.length = 0;
      counts.statPaths.length = 0;
    },
    counts
  };
  return proxy;
}

function buildLargeWorkspaceFiles() {
  const files = {
    'alpha.ts': 'export const a = 1;\n',
    'beta.ts': 'export const b = 2;\n',
    'README.md': '# Large Workspace\n',
    '.env': 'SECRET=1\n',
    'src/index.ts': 'export const idx = 0;\n',
    'src/app.ts': 'export const app = 1;\n',
    'src/util.js': 'module.exports = {};\n',
    'src/nested/deep.ts': 'export const deep = true;\n',
    'src/.hidden/secret.ts': 'export const hidden = true;\n'
  };

  // 3,500 files under node_modules/
  for (let pkg = 0; pkg < 70; pkg++) {
    for (let f = 0; f < 50; f++) {
      files[`node_modules/pkg-${pkg}/lib/file-${f}.js`] = `module.exports = ${f};\n`;
    }
  }

  // 1,500 files under .git/objects/
  for (let shard = 0; shard < 50; shard++) {
    const hex = shard.toString(16).padStart(2, '0');
    for (let obj = 0; obj < 30; obj++) {
      files[`.git/objects/${hex}/obj${obj}`] = 'blob';
    }
  }

  return files;
}

function median(values) {
  const sorted = values.slice().sort((a, b) => a - b);
  return sorted[Math.floor(sorted.length / 2)];
}

async function main() {
  console.log('======================================================================');
  console.log('  EXPANDGLOB PREFIX-PRUNED SEGMENT WALKER TEST SUITE');
  console.log('======================================================================\n');

  const fixtureFiles = {
    'a.ts': 'a',
    'b.ts': 'b',
    'c.ts': 'c',
    'd.ts': 'd',
    'app.js': 'js',
    '.env': 'env',
    '.hidden.ts': 'hidden',
    '.git/HEAD': 'ref: refs/heads/main',
    '.git/config': '[core]',
    '.git/objects/ab/1234': 'obj',
    'src/alpha.ts': 'alpha',
    'src/beta.ts': 'beta',
    'src/charlie.ts': 'charlie',
    'src/delta.ts': 'delta',
    'src/index.js': 'js',
    'src/.secret.ts': 'secret',
    'src/.hidden/inside.ts': 'inside',
    'src/sub/one.ts': 'one',
    'src/sub/two.js': 'two',
    'src/sub/deep/three.ts': 'three',
    'src/other/index.ts': 'other-index',
    'a/b/c.ts': 'abc',
    'a/x/b/c.ts': 'axbc',
    'a/x/b/y/c.ts': 'axbyc'
  };

  const vfs = runtime.createVirtualFs(fixtureFiles);
  const cwd = '/workspace';

  console.log('--- Suite 1: Output Parity vs Legacy Full-Tree Oracle ---');

  const parityPatterns = [
    '*.ts',
    'src/*.ts',
    './*.ts',
    './src/*.ts',
    '/workspace/*.ts',
    '/workspace/src/*.ts',
    '*.none',
    'src/*.none',
    'nonexistent/*.ts',
    '.*',
    '.*.ts',
    '.git/*',
    'src/.hidden/*.ts',
    '[a-c]*.ts',
    '[!a-c]*.ts',
    'src/[a-c]*.ts',
    '?.ts',
    '*/',
    'src/*/',
    '**/',
    'src/**/',
    '**',
    './**',
    'src/**',
    '**/*.ts',
    './**/*.ts',
    'src/**/*.ts',
    '/workspace/src/**/*.ts',
    'src/*/*.ts',
    'src/*/index.ts',
    'src/**/deep/*.ts',
    'a/**/b/**/c.ts',
    'src/**.ts',
    'src/alpha.ts'
  ];

  await runTest(
    '1.1 Exact parity across all standard, dotfile, trailing-/, and ** patterns',
    () => {
      for (const pat of parityPatterns) {
        const expected = legacyExpandGlobOracle(pat, cwd, vfs);
        const actual = expandGlob(pat, cwd, vfs);
        assert.deepStrictEqual(actual, expected, `Output mismatch for pattern '${pat}'`);
      }
    }
  );

  await runTest('1.2 Pattern length and wildcard count guards stay enforced', () => {
    const tooLong = 'a'.repeat(2050) + '*.ts';
    assert.deepStrictEqual(expandGlob(tooLong, cwd, vfs), [tooLong]);

    const tooManyWildcards = '*/*/*/*/*/*/*/*/*.ts';
    assert.deepStrictEqual(expandGlob(tooManyWildcards, cwd, vfs), [tooManyWildcards]);
  });

  await runTest('1.3 Deduplicates matched paths on overlapping ** patterns', () => {
    const res = expandGlob('a/**/b/**/c.ts', cwd, vfs);
    const unique = new Set(res);
    assert.strictEqual(res.length, unique.size, 'Duplicate paths returned');
    assert.deepStrictEqual(res, ['a/b/c.ts', 'a/x/b/c.ts', 'a/x/b/y/c.ts']);
  });

  console.log('\n--- Suite 2: Error Handling & Minimal VFS Compatibility ---');

  await runTest('2.1 Handles ENOENT, ENOTDIR, and EACCES gracefully', () => {
    assert.deepStrictEqual(expandGlob('does-not-exist/*.ts', cwd, vfs), ['does-not-exist/*.ts']);
    assert.deepStrictEqual(expandGlob('a.ts/*.ts', cwd, vfs), ['a.ts/*.ts']);

    const eaccesVfs = {
      readdirSync(dir) {
        if (dir === '/workspace/restricted') {
          const err = new Error('EACCES: permission denied');
          err.code = 'EACCES';
          throw err;
        }
        if (dir === '/workspace') return ['restricted', 'ok.ts'];
        return [];
      },
      statSync(p) {
        if (p === '/workspace/restricted') {
          const err = new Error('EACCES: permission denied');
          err.code = 'EACCES';
          throw err;
        }
        return { isDirectory: () => false };
      }
    };

    assert.deepStrictEqual(expandGlob('restricted/*.ts', '/workspace', eaccesVfs), [
      'restricted/*.ts'
    ]);
    assert.deepStrictEqual(expandGlob('**/*.ts', '/workspace', eaccesVfs), ['ok.ts']);
  });

  await runTest('2.2 Works with any minimal VFS implementing readdirSync and statSync', () => {
    const minimalVfs = {
      readdirSync(dir) {
        if (dir === '/root') return ['x.ts', 'dir'];
        if (dir === '/root/dir') return ['y.ts'];
        const err = new Error('ENOENT');
        err.code = 'ENOENT';
        throw err;
      },
      statSync(p) {
        return { isDirectory: () => p === '/root/dir' };
      }
    };

    assert.deepStrictEqual(expandGlob('*.ts', '/root', minimalVfs), ['x.ts']);
    assert.deepStrictEqual(expandGlob('**/*.ts', '/root', minimalVfs), ['dir/y.ts', 'x.ts']);
  });

  console.log('\n--- Suite 3: Bounded VFS Call Counts & Latency at 5,000 Nested Files ---');

  const largeFiles = buildLargeWorkspaceFiles();
  const largeVfs = runtime.createVirtualFs(largeFiles);
  const instrumentedVfs = createInstrumentedVfs(largeVfs);

  await runTest(
    '3.1 expandGlob("*.ts") executes 1 readdirSync and 0 statSync at 5,000 files',
    () => {
      instrumentedVfs.resetCounts();
      const res = expandGlob('*.ts', '/workspace', instrumentedVfs);
      assert.deepStrictEqual(res, ['alpha.ts', 'beta.ts']);
      assert.strictEqual(
        instrumentedVfs.counts.readdirSync,
        1,
        `Expected 1 readdirSync, got ${instrumentedVfs.counts.readdirSync}`
      );
      assert.strictEqual(
        instrumentedVfs.counts.statSync,
        0,
        `Expected 0 statSync, got ${instrumentedVfs.counts.statSync}`
      );
    }
  );

  await runTest(
    '3.2 expandGlob("src/*.ts") executes 1 readdirSync and 0 statSync at 5,000 files',
    () => {
      instrumentedVfs.resetCounts();
      const res = expandGlob('src/*.ts', '/workspace', instrumentedVfs);
      assert.deepStrictEqual(res, ['src/app.ts', 'src/index.ts']);
      assert.strictEqual(
        instrumentedVfs.counts.readdirSync,
        1,
        `Expected 1 readdirSync, got ${instrumentedVfs.counts.readdirSync}`
      );
      assert.strictEqual(
        instrumentedVfs.counts.statSync,
        0,
        `Expected 0 statSync, got ${instrumentedVfs.counts.statSync}`
      );
    }
  );

  await runTest(
    '3.3 ./ and absolute single-level globs also execute 1 readdirSync and 0 statSync',
    () => {
      instrumentedVfs.resetCounts();
      assert.deepStrictEqual(expandGlob('./*.ts', '/workspace', instrumentedVfs), [
        './alpha.ts',
        './beta.ts'
      ]);
      assert.strictEqual(instrumentedVfs.counts.readdirSync, 1);
      assert.strictEqual(instrumentedVfs.counts.statSync, 0);

      instrumentedVfs.resetCounts();
      assert.deepStrictEqual(expandGlob('/workspace/src/*.ts', '/workspace', instrumentedVfs), [
        '/workspace/src/app.ts',
        '/workspace/src/index.ts'
      ]);
      assert.strictEqual(instrumentedVfs.counts.readdirSync, 1);
      assert.strictEqual(instrumentedVfs.counts.statSync, 0);
    }
  );

  await runTest('3.4 src/**/*.ts skips node_modules and .git completely', () => {
    instrumentedVfs.resetCounts();
    const res = expandGlob('src/**/*.ts', '/workspace', instrumentedVfs);
    assert.deepStrictEqual(res, ['src/app.ts', 'src/index.ts', 'src/nested/deep.ts']);
    assert.strictEqual(
      instrumentedVfs.counts.readdirPaths.some(
        (p) => p.includes('node_modules') || p.includes('.git') || p.includes('.hidden')
      ),
      false,
      `Unexpected traversal into excluded dirs: ${instrumentedVfs.counts.readdirPaths.join(', ')}`
    );
  });

  await runTest('3.5 **/*.ts skips .git/ hidden directory completely', () => {
    instrumentedVfs.resetCounts();
    const res = expandGlob('**/*.ts', '/workspace', instrumentedVfs);
    assert.deepStrictEqual(res, [
      'alpha.ts',
      'beta.ts',
      'src/app.ts',
      'src/index.ts',
      'src/nested/deep.ts'
    ]);
    assert.strictEqual(
      instrumentedVfs.counts.readdirPaths.some((p) => p.includes('.git')),
      false,
      'Should not descend into .git/ when pattern does not start with .'
    );
  });

  await runTest(
    '3.6 End-to-end PosixShell.execute("ls *.ts") and "echo src/*.ts" stay fast at 5,000 files',
    async () => {
      const shell = new PosixShell({ vfs: largeVfs, cwd: '/workspace' });

      // Warmup
      const lsWarm = await shell.execute('ls *.ts');
      assert.strictEqual(lsWarm.code, 0);
      assert.strictEqual(lsWarm.stdout.trim(), 'alpha.ts\nbeta.ts');

      const echoWarm = await shell.execute('echo src/*.ts');
      assert.strictEqual(echoWarm.code, 0);
      assert.strictEqual(echoWarm.stdout.trim(), 'src/app.ts src/index.ts');

      const lsTimes = [];
      const echoTimes = [];
      for (let i = 0; i < 21; i++) {
        const t0 = performance.now();
        await shell.execute('ls *.ts');
        lsTimes.push(performance.now() - t0);

        const t1 = performance.now();
        await shell.execute('echo src/*.ts');
        echoTimes.push(performance.now() - t1);
      }

      const lsMed = median(lsTimes);
      const echoMed = median(echoTimes);
      console.log(
        `    [bench 5,000 files] ls *.ts median=${lsMed.toFixed(3)}ms, echo src/*.ts median=${echoMed.toFixed(3)}ms`
      );
      // Generous upper bound for slow/loaded CI runners while still catching 18ms full-tree regression
      assert.ok(lsMed < 5, `Expected ls *.ts median < 5ms, got ${lsMed.toFixed(3)}ms`);
      assert.ok(echoMed < 5, `Expected echo src/*.ts median < 5ms, got ${echoMed.toFixed(3)}ms`);
    }
  );

  console.log(`\nPASS: ${passed} expandGlob tests passed.`);
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});
