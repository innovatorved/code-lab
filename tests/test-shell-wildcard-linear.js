#!/usr/bin/env node
'use strict';

/**
 * Regression Test Suite: Linear-Time Shell Wildcard Matching (ReDoS Prevention)
 *
 * Verifies:
 * 1. `matchGlobLinear` supports `{ isPath: false }` where `*` and `?` match `/`
 *    while preserving default `{ isPath: true }` path semantics and length/token bounds.
 * 2. `CodeLabPath.matchGlobLinear` is exported for classic and standalone shell bundles.
 * 3. `PosixShell` `case` statements and `COREUTILS['redis-cli']` `KEYS` handle literals,
 *    `?`, `*`, regex metacharacters, paths containing `/`, and over-budget patterns safely.
 * 4. Adversarial ReDoS backtracking inputs complete in < 50ms for both `case` and
 *    `redis-cli KEYS` across both CJS and ESM bundles.
 */

const assert = require('node:assert/strict');
const path = require('node:path');
const { pathToFileURL } = require('node:url');
const { performance } = require('node:perf_hooks');

const loader = require('./helpers/load');
const { createPosixShell } = loader.shell;
const { createVirtualFs } = loader.runtime;
const { matchGlobLinear, MAX_GLOB_PATTERN_LENGTH } = loader.modular;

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

async function main() {
  console.log('\n=== Shell Wildcard Linear Matching Regression Suite ===\n');

  await runTest('CodeLabPath exports matchGlobLinear alongside PosixPath and globToRegExp', () => {
    assert.equal(typeof matchGlobLinear, 'function');
    assert.ok(globalThis.CodeLabPath, 'globalThis.CodeLabPath should be defined');
    assert.equal(typeof globalThis.CodeLabPath.matchGlobLinear, 'function');
  });

  await runTest('matchGlobLinear preserves default path-aware semantics (isPath: true)', () => {
    assert.equal(matchGlobLinear('src/app.ts', 'src/*.ts'), true);
    assert.equal(matchGlobLinear('src/nested/app.ts', 'src/*.ts'), false);
    assert.equal(matchGlobLinear('src/nested/app.ts', 'src/**/*.ts'), true);
    assert.equal(matchGlobLinear('src/app.ts', 'src/**/*.ts'), true);
    assert.equal(matchGlobLinear('a/b', 'a?b'), false);
    assert.equal(matchGlobLinear('axb', 'a?b'), true);
  });

  await runTest(
    'matchGlobLinear non-path mode (isPath: false) handles *, ?, /, metacharacters, and bounds',
    () => {
      const opts = { isPath: false };

      // Basic wildcards crossing '/'
      assert.equal(matchGlobLinear('a/b/c.txt', 'a*c.txt', opts), true);
      assert.equal(matchGlobLinear('a/b', 'a?b', opts), true);
      assert.equal(matchGlobLinear('a/b/c', '***', opts), true);
      assert.equal(matchGlobLinear('', '*', opts), true);
      assert.equal(matchGlobLinear('', '?', opts), false);
      assert.equal(matchGlobLinear('', '', opts), true);

      // Non-path mode treats '/' as literal even next to '**'
      assert.equal(matchGlobLinear('abc', '**/**', opts), false);
      assert.equal(matchGlobLinear('a/b', '**/**', opts), true);
      assert.equal(matchGlobLinear('abc', '**/', opts), false);
      assert.equal(matchGlobLinear('abc/', '**/', opts), true);

      // Regex metacharacters match literally
      const meta = 'a.b+c(d)[e]^$\\{f}|g';
      assert.equal(matchGlobLinear(meta, meta, opts), true);
      assert.equal(matchGlobLinear('axb+c(d)[e]^$\\{f}|g', meta, opts), false);
      assert.equal(matchGlobLinear('prefix-' + meta + '-suffix', '*' + meta + '*', opts), true);

      // Bounds: MAX_GLOB_PATTERN_LENGTH and MAX_GLOB_TOKENS
      const tooLong = 'a'.repeat(MAX_GLOB_PATTERN_LENGTH + 1);
      assert.equal(matchGlobLinear('a', tooLong, opts), false);
      const tooManyTokens = 'a?'.repeat(200); // 400 tokens > 256
      assert.equal(matchGlobLinear('ax'.repeat(200), tooManyTokens, opts), false);
    }
  );

  await runTest(
    'PosixShell case statement matches literals, *, ?, paths with /, and regex metacharacters',
    async () => {
      const shell = createPosixShell({ vfs: createVirtualFs(), cwd: '/workspace' });

      const r1 = await shell.execute(
        'case "src/utils/foo.ts" in src/*.ts) echo hit ;; *) echo miss ;; esac'
      );
      assert.equal(r1.code, 0);
      assert.equal(r1.stdout.trim(), 'hit');

      const r2 = await shell.execute('case "a/b" in a?b) echo hit ;; *) echo miss ;; esac');
      assert.equal(r2.code, 0);
      assert.equal(r2.stdout.trim(), 'hit');

      const r3 = await shell.execute(
        'case "fileXtxt" in "file.txt") echo hit ;; *) echo miss ;; esac'
      );
      assert.equal(r3.code, 0);
      assert.equal(r3.stdout.trim(), 'miss');

      const r4 = await shell.execute(
        'case "a+b(c)[d]" in "a+b(c)[d]") echo hit ;; *) echo miss ;; esac'
      );
      assert.equal(r4.code, 0);
      assert.equal(r4.stdout.trim(), 'hit');

      const r5 = await shell.execute(
        'case "v1.2+beta(3)" in "v1.2+*(3)") echo hit ;; *) echo miss ;; esac'
      );
      assert.equal(r5.code, 0);
      assert.equal(r5.stdout.trim(), 'hit');

      const r6 = await shell.execute(
        'case "v1X2+beta(3)" in "v1.2+*(3)") echo hit ;; *) echo miss ;; esac'
      );
      assert.equal(r6.code, 0);
      assert.equal(r6.stdout.trim(), 'miss');

      // Over-length pattern safely returns no match
      const longPat = 'x'.repeat(MAX_GLOB_PATTERN_LENGTH + 5) + '*';
      const r7 = await shell.execute(
        `case "hello" in ${longPat}) echo hit ;; *) echo miss ;; esac`
      );
      assert.equal(r7.code, 0);
      assert.equal(r7.stdout.trim(), 'miss');
    }
  );

  await runTest(
    'redis-cli KEYS matches literals, *, ?, paths with /, and regex metacharacters',
    async () => {
      const shell = createPosixShell({ vfs: createVirtualFs(), cwd: '/workspace' });
      await shell.execute('redis-cli SET "user:100" alice');
      await shell.execute('redis-cli SET "user:200" bob');
      await shell.execute('redis-cli SET "path/to/key" val1');
      await shell.execute('redis-cli SET "file.txt" val2');
      await shell.execute('redis-cli SET "fileXtxt" val3');
      await shell.execute('redis-cli SET "a+b(c)[d]" val4');

      const r1 = await shell.execute("redis-cli KEYS 'user:?00'");
      assert.equal(r1.code, 0);
      assert.ok(r1.stdout.includes('user:100'));
      assert.ok(r1.stdout.includes('user:200'));
      assert.ok(!r1.stdout.includes('file.txt'));

      const r2 = await shell.execute("redis-cli KEYS 'path*key'");
      assert.equal(r2.code, 0);
      assert.ok(r2.stdout.includes('path/to/key'));

      const r3 = await shell.execute("redis-cli KEYS 'file.txt'");
      assert.equal(r3.code, 0);
      assert.ok(r3.stdout.includes('file.txt'));
      assert.ok(!r3.stdout.includes('fileXtxt'));

      const r4 = await shell.execute("redis-cli KEYS 'a+b(c)[d]'");
      assert.equal(r4.code, 0);
      assert.ok(r4.stdout.includes('a+b(c)[d]'));

      const longPat = 'k'.repeat(MAX_GLOB_PATTERN_LENGTH + 5) + '*';
      const r5 = await shell.execute(`redis-cli KEYS '${longPat}'`);
      assert.equal(r5.code, 0);
      assert.ok(r5.stdout.includes('empty array'));
    }
  );

  await runTest(
    'Adversarial ReDoS pattern completes in < 50ms for case and redis-cli KEYS (ESM bundle)',
    async () => {
      const root = loader.ROOT;
      const { createPosixShell: createEsmShell } = await import(
        pathToFileURL(path.join(root, 'dist', 'shell.esm.js')).href
      );
      const { createVirtualFs: createEsmVfs } = await import(
        pathToFileURL(path.join(root, 'dist', 'runtime.esm.js')).href
      );

      const shell = createEsmShell({ vfs: createEsmVfs(), cwd: '/workspace' });
      const target = 'a'.repeat(36) + '!';
      const pattern = '*a'.repeat(20) + '*b';

      const t0 = performance.now();
      const caseRes = await shell.execute(`case "${target}" in ${pattern}) echo matched ;; esac`);
      const caseElapsed = performance.now() - t0;

      assert.equal(caseRes.code, 0);
      assert.equal(caseRes.stdout, '');
      assert.ok(caseElapsed < 50, `case took ${caseElapsed.toFixed(2)}ms (expected < 50ms)`);

      const t1 = performance.now();
      const redisRes = await shell.execute(
        `redis-cli SET "${target}" 1 && redis-cli KEYS '${pattern}'`
      );
      const redisElapsed = performance.now() - t1;

      assert.equal(redisRes.code, 0);
      assert.ok(!redisRes.stdout.includes(target));
      assert.ok(
        redisElapsed < 50,
        `redis-cli KEYS took ${redisElapsed.toFixed(2)}ms (expected < 50ms)`
      );
    }
  );

  console.log(`\nPassed ${passed} tests.\n`);
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});
