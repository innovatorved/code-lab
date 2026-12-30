'use strict';

/**
 * ═══════════════════════════════════════════════════════════════════════════════
 * GitHub Clone Bounded Worker Pool & Overlapped Commits — Verification Suite
 *
 * Deterministic, offline (simulated network latencies). Verifies:
 *   1. `options.concurrency` bounds peak in-flight file fetches to requested
 *      limits (4, 16, default 12, invalid fallback 12, clamped ceiling <= 64).
 *   2. `CodeLabWorkbench.cloneRepo` forwards `options.concurrency` end-to-end.
 *   3. `GET /repos/{owner}/{repo}/commits` starts before file downloads finish
 *      and overlaps file downloads without adding a serial round-trip.
 *   4. `headSnapshot` preserves deterministic priority-sorted `selectedFiles`
 *      key order even under skewed/reverse completion order, while `onProgress`
 *      streams monotonically from 0 to total and `onFile` fires per file.
 *   5. Mid-clone `AbortSignal` rejects with `GitHubCloneError('ABORTED')`,
 *      stops launching new workers, aborts the overlapped `/commits` request,
 *      and produces zero `unhandledRejection` events.
 *   6. Benchmark regression on 60, 180, and 250 files with 10% slow raw->CDN
 *      fallbacks confirms >= 2.5x speedup over lockstep batches + serial
 *      commits with identical VFS files, `headSnapshot`, `truncation`, and
 *      `commits`.
 * ═══════════════════════════════════════════════════════════════════════════════
 */

const assert = require('node:assert/strict');
const { performance } = require('node:perf_hooks');

const { doc } = require('./helpers/mock-dom');
const { cloneGitHubRepository, GitHubCloneError } = require('./helpers/load').shell;
const { createVirtualFs } = require('./helpers/load').runtime;
const { CodeLabWorkbench } = require('./helpers/load').workbench;

function delay(ms, signal) {
  return new Promise((resolve, reject) => {
    if (signal && signal.aborted) {
      const err = new Error('The operation was aborted');
      err.name = 'AbortError';
      reject(err);
      return;
    }
    const timer = setTimeout(() => {
      if (signal && onAbort) {
        signal.removeEventListener('abort', onAbort);
      }
      resolve();
    }, ms);
    const onAbort = signal
      ? () => {
          clearTimeout(timer);
          const err = new Error('The operation was aborted');
          err.name = 'AbortError';
          reject(err);
        }
      : null;
    if (signal && onAbort) {
      signal.addEventListener('abort', onAbort, { once: true });
    }
  });
}

function makeTree(count) {
  const tree = [];
  for (let i = 0; i < count; i++) {
    const name = `src/file_${String(i).padStart(3, '0')}.js`;
    tree.push({ path: name, type: 'blob', size: 32 });
  }
  return tree;
}

function createConcurrencyMockFetch(tree, { fileDelayMs = 12, commitsDelayMs = 10 } = {}) {
  let activeFileFetches = 0;
  let peakFileFetches = 0;
  let totalFileFetches = 0;

  const fetchImpl = async (url, init = {}) => {
    const u = String(url);
    const signal = init && init.signal;
    if (u.includes('/git/trees/')) {
      return { ok: true, status: 200, json: async () => ({ tree }) };
    }
    if (u.includes('/commits?')) {
      if (commitsDelayMs > 0) await delay(commitsDelayMs, signal);
      return {
        ok: true,
        status: 200,
        json: async () => [
          {
            sha: 'abc1234567890',
            commit: {
              message: 'Initial commit\nDetails',
              author: {
                name: 'Octocat',
                email: 'octo@example.com',
                date: '2026-01-01T00:00:00Z'
              }
            }
          }
        ]
      };
    }
    if (u.includes('api.github.com/repos/')) {
      return { ok: true, status: 200, json: async () => ({ default_branch: 'main' }) };
    }
    if (u.includes('raw.githubusercontent.com/')) {
      activeFileFetches++;
      totalFileFetches++;
      if (activeFileFetches > peakFileFetches) peakFileFetches = activeFileFetches;
      try {
        await delay(fileDelayMs, signal);
        const fileName = u.split('/').slice(-2).join('/');
        return {
          ok: true,
          status: 200,
          text: async () => `// ${fileName}\nexport const ok = 1;\n`
        };
      } finally {
        activeFileFetches--;
      }
    }
    return { ok: false, status: 404 };
  };

  return {
    fetchImpl,
    getMetrics: () => ({
      activeFileFetches,
      peakFileFetches,
      totalFileFetches
    })
  };
}

let passed = 0;
let failed = 0;

async function runTest(name, fn) {
  try {
    await fn();
    passed++;
    console.log(`  ✓ ${name}`);
  } catch (err) {
    failed++;
    console.error(`  ✗ ${name}`);
    console.error(`    ${err && err.stack ? err.stack : err}`);
  }
}

(async () => {
  console.log('Testing GitHub clone bounded worker pool, concurrency, overlap, and abort...');

  await runTest(
    'cloneGitHubRepository honors options.concurrency=4, 16, default 12, invalid fallback, and ceiling clamp',
    async () => {
      const tree32 = makeTree(32);

      // concurrency = 4
      {
        const vfs = createVirtualFs();
        const mock = createConcurrencyMockFetch(tree32, { fileDelayMs: 12 });
        const res = await cloneGitHubRepository('acme/conc-4', vfs, {
          targetDir: '/workspace/c4',
          concurrency: 4,
          fetchImpl: mock.fetchImpl
        });
        assert.equal(res.filesWritten, 32);
        assert.ok(
          mock.getMetrics().peakFileFetches <= 4 && mock.getMetrics().peakFileFetches >= 2,
          `expected peak in-flight <= 4 (got ${mock.getMetrics().peakFileFetches})`
        );
        assert.equal(mock.getMetrics().peakFileFetches, 4);
      }

      // concurrency = 16
      {
        const vfs = createVirtualFs();
        const mock = createConcurrencyMockFetch(tree32, { fileDelayMs: 15 });
        const res = await cloneGitHubRepository('acme/conc-16', vfs, {
          targetDir: '/workspace/c16',
          concurrency: 16,
          fetchImpl: mock.fetchImpl
        });
        assert.equal(res.filesWritten, 32);
        assert.equal(
          mock.getMetrics().peakFileFetches,
          16,
          `expected peak in-flight === 16 (got ${mock.getMetrics().peakFileFetches})`
        );
      }

      // default (omitted) -> 12
      {
        const vfs = createVirtualFs();
        const mock = createConcurrencyMockFetch(tree32, { fileDelayMs: 12 });
        await cloneGitHubRepository('acme/conc-default', vfs, {
          targetDir: '/workspace/cdef',
          fetchImpl: mock.fetchImpl
        });
        assert.equal(
          mock.getMetrics().peakFileFetches,
          12,
          `expected default peak in-flight === 12 (got ${mock.getMetrics().peakFileFetches})`
        );
      }

      // invalid values (0, -5, NaN) -> default 12
      for (const badVal of [0, -5, Number.NaN]) {
        const vfs = createVirtualFs();
        const mock = createConcurrencyMockFetch(tree32, { fileDelayMs: 10 });
        await cloneGitHubRepository('acme/conc-bad', vfs, {
          targetDir: '/workspace/cbad',
          concurrency: badVal,
          fetchImpl: mock.fetchImpl
        });
        assert.equal(
          mock.getMetrics().peakFileFetches,
          12,
          `expected fallback peak === 12 for concurrency=${badVal} (got ${mock.getMetrics().peakFileFetches})`
        );
      }

      // excessive value (500) -> clamped to <= 64
      {
        const tree80 = makeTree(80);
        const vfs = createVirtualFs();
        const mock = createConcurrencyMockFetch(tree80, { fileDelayMs: 15 });
        const res = await cloneGitHubRepository('acme/conc-clamp', vfs, {
          targetDir: '/workspace/cclamp',
          concurrency: 500,
          fetchImpl: mock.fetchImpl
        });
        assert.equal(res.filesWritten, 80);
        assert.ok(
          mock.getMetrics().peakFileFetches <= 64,
          `expected clamped peak <= 64 (got ${mock.getMetrics().peakFileFetches})`
        );
      }
    }
  );

  await runTest(
    'CodeLabWorkbench.cloneRepo forwards options.concurrency=4 and 16 end-to-end',
    async () => {
      const tree24 = makeTree(24);
      for (const requested of [4, 16]) {
        const mount = doc.createElement('div');
        doc.body.appendChild(mount);
        const wb = new CodeLabWorkbench(mount, {
          labId: `conc-wb-${requested}`,
          files: { 'index.js': '// initial\n' }
        });
        const mock = createConcurrencyMockFetch(tree24, { fileDelayMs: 15 });
        try {
          const res = await wb.cloneRepo('acme/wb-conc', {
            intoRoot: true,
            concurrency: requested,
            fetchImpl: mock.fetchImpl
          });
          assert.equal(res.filesWritten, 24);
          assert.equal(
            mock.getMetrics().peakFileFetches,
            requested,
            `CodeLabWorkbench.cloneRepo must bound peak in-flight to ${requested} (got ${mock.getMetrics().peakFileFetches})`
          );
        } finally {
          wb.destroy();
          mount.remove();
        }
      }
    }
  );

  await runTest(
    '/commits starts before file downloads complete and overlaps without adding a serial round-trip',
    async () => {
      const vfs = createVirtualFs();
      const tree = makeTree(24);
      let commitsStartedAt = null;
      let commitsFinishedAt = null;
      let firstFileStartedAt = null;
      let lastFileFinishedAt = null;

      const fetchImpl = async (url, init = {}) => {
        const u = String(url);
        const signal = init && init.signal;
        if (u.includes('/git/trees/')) {
          return { ok: true, status: 200, json: async () => ({ tree }) };
        }
        if (u.includes('/commits?')) {
          commitsStartedAt = performance.now();
          await delay(30, signal);
          commitsFinishedAt = performance.now();
          return {
            ok: true,
            status: 200,
            json: async () => [
              {
                sha: 'deadbeef1234',
                commit: {
                  message: 'Overlapped commit',
                  author: { name: 'Dev', email: 'dev@example.com', date: '2026-02-01T00:00:00Z' }
                }
              }
            ]
          };
        }
        if (u.includes('api.github.com/repos/')) {
          return { ok: true, status: 200, json: async () => ({ default_branch: 'main' }) };
        }
        if (u.includes('raw.githubusercontent.com/')) {
          if (firstFileStartedAt === null) firstFileStartedAt = performance.now();
          await delay(25, signal);
          lastFileFinishedAt = performance.now();
          return { ok: true, status: 200, text: async () => 'export const x = 1;\n' };
        }
        return { ok: false, status: 404 };
      };

      const t0 = performance.now();
      const res = await cloneGitHubRepository('acme/overlap-test', vfs, {
        targetDir: '/workspace/overlap',
        concurrency: 6,
        fetchImpl
      });
      const elapsed = performance.now() - t0;

      assert.equal(res.filesWritten, 24);
      assert.equal(res.commits[0].hash, 'deadbee');
      assert.equal(res.commits[0].message, 'Overlapped commit');
      assert.ok(commitsStartedAt !== null, '/commits must have been requested');
      assert.ok(lastFileFinishedAt !== null, 'files must have been downloaded');
      assert.ok(
        commitsStartedAt < lastFileFinishedAt,
        `expected /commits to start before files finished (commitsStart=${commitsStartedAt.toFixed(1)}, lastFileEnd=${lastFileFinishedAt.toFixed(1)})`
      );
      assert.ok(
        commitsFinishedAt <= lastFileFinishedAt + 10,
        `expected /commits (30ms) to finish during ~100ms file downloads (commitsEnd=${commitsFinishedAt.toFixed(1)}, lastFileEnd=${lastFileFinishedAt.toFixed(1)})`
      );
      // 24 files / 6 concurrency * 25ms = ~100ms; serial commits would push it to >= 130ms.
      assert.ok(
        elapsed < 160,
        `expected overlapped clone under 160ms, got ${elapsed.toFixed(1)}ms`
      );
    }
  );

  await runTest(
    'headSnapshot preserves deterministic priority-sorted key order with monotonic progress and onFile streaming',
    async () => {
      const vfs = createVirtualFs();
      const tree = [
        { path: 'z-last.txt', type: 'blob', size: 10 },
        { path: 'src/b.js', type: 'blob', size: 10 },
        { path: 'README.md', type: 'blob', size: 10 },
        { path: 'src/a.js', type: 'blob', size: 10 },
        { path: 'package.json', type: 'blob', size: 10 },
        { path: 'src/oversize.txt', type: 'blob', size: 10 }
      ];
      // Deliberately invert completion order: higher-priority files finish last.
      const delays = {
        'package.json': 45,
        'README.md': 35,
        'src/a.js': 25,
        'src/b.js': 15,
        'src/oversize.txt': 10,
        'z-last.txt': 5
      };

      const fetchImpl = async (url) => {
        const u = String(url);
        if (u.includes('/git/trees/')) {
          return { ok: true, status: 200, json: async () => ({ tree }) };
        }
        if (u.includes('/commits?')) {
          return { ok: true, status: 200, json: async () => [] };
        }
        if (u.includes('api.github.com/repos/')) {
          return { ok: true, status: 200, json: async () => ({ default_branch: 'main' }) };
        }
        for (const [p, ms] of Object.entries(delays)) {
          if (u.endsWith(`/${p}`)) {
            await delay(ms);
            if (p === 'src/oversize.txt') {
              return { ok: true, status: 200, text: async () => 'x'.repeat(200) };
            }
            return { ok: true, status: 200, text: async () => `content:${p}` };
          }
        }
        return { ok: false, status: 404 };
      };

      const phases = [];
      const loadedValues = [];
      const onFilePaths = [];
      const res = await cloneGitHubRepository('acme/order-test', vfs, {
        targetDir: '/workspace/order',
        maxFileSize: 100,
        concurrency: 6,
        fetchImpl,
        onProgress: (evt) => {
          phases.push(evt.phase);
          if (evt.phase === 'downloading') {
            loadedValues.push(evt.loaded);
          }
        },
        onFile: (_absPath, _text, relPath) => {
          onFilePaths.push(relPath);
        }
      });

      // Verify phase order
      assert.equal(phases[0], 'connecting');
      assert.equal(phases[1], 'metadata');
      assert.equal(phases[phases.length - 2], 'mounting');
      assert.equal(phases[phases.length - 1], 'ready');

      // Verify monotonic loaded values: 0, 1, 2, 3, 4, 5
      assert.deepEqual(loadedValues, [0, 1, 2, 3, 4, 5]);
      // Verify onFile streamed in completion order (z-last.txt finished before package.json)
      assert.equal(onFilePaths.length, 5);
      assert.equal(onFilePaths[0], 'z-last.txt');
      assert.equal(onFilePaths[onFilePaths.length - 1], 'package.json');

      // Verify headSnapshot keys are in deterministic priority-sorted selectedFiles order
      assert.deepEqual(Object.keys(res.headSnapshot), [
        'package.json',
        'README.md',
        'src/a.js',
        'src/b.js',
        'z-last.txt'
      ]);
      assert.equal(res.truncation.skippedTooLarge, 1);
      assert.deepEqual(res.truncation.samplePaths.tooLarge, ['src/oversize.txt']);
    }
  );

  await runTest(
    'AbortSignal mid-clone rejects with GitHubCloneError(ABORTED), stops workers, aborts /commits, and leaves no unhandled rejections',
    async () => {
      const unhandled = [];
      const onUnhandled = (reason) => unhandled.push(reason);
      process.on('unhandledRejection', onUnhandled);

      try {
        const vfs = createVirtualFs();
        const tree = makeTree(40);
        const ac = new AbortController();
        let startedFiles = 0;
        let commitsAborted = false;

        const fetchImpl = async (url, init = {}) => {
          const u = String(url);
          const signal = init && init.signal;
          if (u.includes('/git/trees/')) {
            return { ok: true, status: 200, json: async () => ({ tree }) };
          }
          if (u.includes('/commits?')) {
            try {
              await delay(250, signal);
              return { ok: true, status: 200, json: async () => [] };
            } catch (err) {
              commitsAborted = true;
              throw err;
            }
          }
          if (u.includes('api.github.com/repos/')) {
            return { ok: true, status: 200, json: async () => ({ default_branch: 'main' }) };
          }
          if (u.includes('raw.githubusercontent.com/')) {
            startedFiles++;
            if (startedFiles === 4) {
              // Abort while first 4 workers are in flight and 36 files remain queued
              setTimeout(() => ac.abort(), 5);
            }
            await delay(60, signal);
            return { ok: true, status: 200, text: async () => 'export const ok = 1;\n' };
          }
          return { ok: false, status: 404 };
        };

        await assert.rejects(
          () =>
            cloneGitHubRepository('acme/abort-mid', vfs, {
              targetDir: '/workspace/abort-mid',
              concurrency: 4,
              signal: ac.signal,
              fetchImpl
            }),
          (err) => err instanceof GitHubCloneError && err.code === 'ABORTED'
        );

        // Allow any remaining microtasks/timers to flush
        await delay(40);

        assert.equal(commitsAborted, true, 'overlapped /commits fetch must be aborted');
        assert.ok(
          startedFiles <= 6,
          `worker pool must stop launching new tasks on abort (started=${startedFiles}/40)`
        );
        assert.equal(
          unhandled.length,
          0,
          `expected 0 unhandled rejections, got ${unhandled.length}`
        );
      } finally {
        process.off('unhandledRejection', onUnhandled);
      }
    }
  );

  await runTest(
    'Benchmark regression: 60, 180, and 250 files with 10% slow fallbacks achieve >= 2.5x speedup with identical outputs',
    async () => {
      // Scaled tail-latency model preserving the realistic 10% slow fallback ratio:
      // fast raw fetch = 4ms, slow fallback (raw fail 12ms + jsDelivr 24ms = 36ms), /commits = 20ms.
      const FAST_MS = 4;
      const SLOW_RAW_FAIL_MS = 12;
      const SLOW_CDN_MS = 24;
      const COMMITS_MS = 20;

      function createBenchmarkFetch(tree) {
        const slowSet = new Set();
        for (let i = 0; i < tree.length; i++) {
          if (i % 10 === 0) slowSet.add(tree[i].path);
        }

        const commitPayload = [
          {
            sha: '1234567890abcdef',
            commit: {
              message: 'Benchmark commit',
              author: { name: 'Bench', email: 'bench@example.com', date: '2026-03-01T00:00:00Z' }
            }
          }
        ];

        return async (url) => {
          const u = String(url);
          if (u.includes('/git/trees/')) {
            return { ok: true, status: 200, json: async () => ({ tree }) };
          }
          if (u.includes('/commits?')) {
            await delay(COMMITS_MS);
            return { ok: true, status: 200, json: async () => commitPayload };
          }
          if (u.includes('api.github.com/repos/')) {
            return { ok: true, status: 200, json: async () => ({ default_branch: 'main' }) };
          }
          if (u.includes('raw.githubusercontent.com/')) {
            const match = u.match(/\/main\/(.+)$/);
            const rel = match ? decodeURIComponent(match[1]) : '';
            if (slowSet.has(rel)) {
              await delay(SLOW_RAW_FAIL_MS);
              return { ok: false, status: 500 };
            }
            await delay(FAST_MS);
            return { ok: true, status: 200, text: async () => `// raw:${rel}\n` };
          }
          if (u.includes('cdn.jsdelivr.net/gh/')) {
            const match = u.match(/@main\/(.+)$/);
            const rel = match ? decodeURIComponent(match[1]) : '';
            await delay(SLOW_CDN_MS);
            return { ok: true, status: 200, text: async () => `// cdn:${rel}\n` };
          }
          return { ok: false, status: 404 };
        };
      }

      // Reference baseline: lockstep BATCH_SIZE = 12 Promise.all + serial /commits
      async function runLockstepBaseline(tree, fetchImpl) {
        const vfs = createVirtualFs();
        const targetDir = '/workspace/bench-baseline';
        vfs.mkdirSync(targetDir, { recursive: true });
        const headSnapshot = {};
        const BATCH_SIZE = 12;

        for (let i = 0; i < tree.length; i += BATCH_SIZE) {
          const batch = tree.slice(i, i + BATCH_SIZE);
          await Promise.all(
            batch.map(async (item) => {
              const rawUrl = `https://raw.githubusercontent.com/acme/bench/main/${item.path}`;
              const cdnUrl = `https://cdn.jsdelivr.net/gh/acme/bench@main/${item.path}`;
              let text = null;
              const r1 = await fetchImpl(rawUrl);
              if (r1 && r1.ok) text = await r1.text();
              if (text === null) {
                const r2 = await fetchImpl(cdnUrl);
                if (r2 && r2.ok) text = await r2.text();
              }
              if (text !== null) {
                const abs = `${targetDir}/${item.path}`;
                const parent = abs.slice(0, abs.lastIndexOf('/'));
                if (!vfs.existsSync(parent)) vfs.mkdirSync(parent, { recursive: true });
                vfs.writeFileSync(abs, text);
                headSnapshot[item.path] = text;
              }
            })
          );
        }

        const commitsRes = await fetchImpl(
          'https://api.github.com/repos/acme/bench/commits?sha=main&per_page=10'
        );
        const commitsJson = await commitsRes.json();
        return { vfs, headSnapshot, commitsCount: commitsJson.length };
      }

      for (const fileCount of [60, 180, 250]) {
        const tree = makeTree(fileCount);
        const fetchImpl = createBenchmarkFetch(tree);

        const tBase0 = performance.now();
        const baseline = await runLockstepBaseline(tree, fetchImpl);
        const baselineMs = performance.now() - tBase0;

        const vfs = createVirtualFs();
        const tPool0 = performance.now();
        const res = await cloneGitHubRepository('acme/bench', vfs, {
          targetDir: `/workspace/bench-pool-${fileCount}`,
          maxFiles: 250,
          concurrency: 12,
          fetchImpl
        });
        const poolMs = performance.now() - tPool0;
        const speedup = baselineMs / poolMs;

        console.log(
          `    [bench ${fileCount} files] baseline=${baselineMs.toFixed(1)}ms, workerPool=${poolMs.toFixed(1)}ms, speedup=${speedup.toFixed(2)}x`
        );

        assert.ok(
          speedup >= 2.5,
          `expected >= 2.5x speedup for ${fileCount} files (baseline=${baselineMs.toFixed(1)}ms, pool=${poolMs.toFixed(1)}ms, speedup=${speedup.toFixed(2)}x)`
        );

        // Verify identical VFS files, headSnapshot (values and key order), truncation, and commits
        assert.equal(res.filesWritten, fileCount);
        assert.deepEqual(
          Object.keys(res.headSnapshot),
          tree.map((t) => t.path)
        );
        assert.deepEqual(res.headSnapshot, baseline.headSnapshot);
        assert.equal(res.truncation.truncated, false);
        assert.equal(res.truncation.totalSkipped, 0);
        assert.equal(res.commits.length, baseline.commitsCount);
        assert.equal(res.commits[0].hash, '1234567');
        for (const item of tree) {
          assert.equal(
            vfs.readFileSync(`/workspace/bench-pool-${fileCount}/${item.path}`, 'utf8'),
            baseline.vfs.readFileSync(`/workspace/bench-baseline/${item.path}`, 'utf8')
          );
        }
      }
    }
  );

  console.log(`\nGitHub clone concurrency tests: ${passed} passed, ${failed} failed`);
  if (failed > 0) process.exit(1);
})().catch((err) => {
  console.error(err);
  process.exit(1);
});
