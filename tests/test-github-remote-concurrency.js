'use strict';

/**
 * ═══════════════════════════════════════════════════════════════════════════════
 * GitHub Remote Pull & Push Bounded Blob Concurrency — Verification Suite
 *
 * Deterministic, offline (simulated network latencies). Verifies:
 *   1. `pullGitHubRemote` and `pushGitHubRemote` bound peak in-flight blob
 *      requests to `options.concurrency` (explicit, default 8/6, invalid
 *      fallback, and ceiling clamp <= 16) and fail if sequential.
 *   2. `pullGitHubRemote` pre-filters deletions, `.git/` / `node_modules/`, and
 *      `BINARY_OR_HEAVY_EXT_RE` entries before enqueuing blob fetches, and
 *      preserves deterministic `updatedFiles`, `skippedFiles`, `removedFiles`,
 *      and `headFiles` ordering even under inverted response resolution order.
 *   3. `pushGitHubRemote` preserves deterministic `treeEntries` ordering in
 *      `POST /git/trees` even when `POST /git/blobs` responses resolve out of
 *      order.
 *   4. Aborting `options.signal` or returning HTTP 401, 403, or 429 on one blob
 *      aborts sibling in-flight requests, rejects with the exact classified
 *      `GitHubCloneError`, leaves VFS/gitState unchanged on pull, skips
 *      `POST /git/trees` on push, and emits zero `unhandledRejection` events.
 *   5. Offline 100-file benchmark at 25 ms RTT finishes under 450 ms at
 *      concurrency 8 and achieves >= 5x speedup over sequential transfers on
 *      both pull and push.
 * ═══════════════════════════════════════════════════════════════════════════════
 */

const assert = require('node:assert/strict');
const { performance } = require('node:perf_hooks');

const { pullGitHubRemote, pushGitHubRemote, GitHubCloneError } = require('./helpers/load').shell;
const { createVirtualFs } = require('./helpers/load').runtime;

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

function makeJsonResponse(status, body, extraHeaders = {}) {
  const text = typeof body === 'string' ? body : JSON.stringify(body);
  const headersMap = new Map(
    Object.entries(extraHeaders).map(([k, v]) => [k.toLowerCase(), String(v)])
  );
  return {
    ok: status >= 200 && status < 300,
    status,
    statusText: status === 200 || status === 201 ? 'OK' : `HTTP ${status}`,
    headers: {
      get(name) {
        return headersMap.get(String(name).toLowerCase()) ?? null;
      }
    },
    async json() {
      return JSON.parse(text);
    },
    async text() {
      return text;
    }
  };
}

function makeGitState(overrides = {}) {
  return Object.assign(
    {
      repoRoot: '/workspace',
      branch: 'main',
      remoteUrl: 'https://github.com/acme/demo.git',
      remotes: { origin: 'https://github.com/acme/demo.git' },
      remoteDefaultBranch: 'main',
      remoteBaseCommitSha: '1111111111111111111111111111111111111111',
      remoteBaseTreeSha: '2222222222222222222222222222222222222222',
      remoteBranchTips: { main: '1111111111111111111111111111111111111111' },
      remoteBaseFiles: {},
      headFiles: {},
      headSnapshot: {},
      staged: new Map(),
      commits: []
    },
    overrides
  );
}

function createPullMock(fileCount, { blobDelayMs = 15, useFullTree = false } = {}) {
  const remoteSha = 'aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa';
  const remoteTreeSha = 'bbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbb';
  const files = [];
  const blobs = {};

  for (let i = 0; i < fileCount; i++) {
    const filename = `src/file_${String(i).padStart(3, '0')}.js`;
    const sha = `blob_${String(i).padStart(3, '0')}`;
    const content = `export const id = ${i};\n`;
    files.push({ filename, status: 'added', sha });
    blobs[sha] = {
      sha,
      size: content.length,
      encoding: 'base64',
      content: Buffer.from(content, 'utf8').toString('base64')
    };
  }

  let activeBlobs = 0;
  let peakBlobs = 0;
  let totalBlobs = 0;

  const fetchImpl = async (url, init = {}) => {
    const u = String(url);
    const signal = init && init.signal;
    if (u.includes('/git/ref/heads/')) {
      return makeJsonResponse(200, { ref: 'refs/heads/main', object: { sha: remoteSha } });
    }
    if (u.includes('/compare/')) {
      return makeJsonResponse(200, {
        ahead_by: 1,
        behind_by: 0,
        files: useFullTree ? [] : files,
        commits: []
      });
    }
    if (u.includes('/git/commits/')) {
      return makeJsonResponse(200, {
        sha: remoteSha,
        message: 'Bulk update',
        tree: { sha: remoteTreeSha },
        author: { name: 'Dev', email: 'dev@example.com', date: '2026-01-01T00:00:00Z' }
      });
    }
    if (u.includes('/git/trees/')) {
      return makeJsonResponse(200, {
        sha: remoteTreeSha,
        tree: files.map((f) => ({ path: f.filename, type: 'blob', sha: f.sha }))
      });
    }
    if (u.includes('/git/blobs/')) {
      activeBlobs++;
      totalBlobs++;
      if (activeBlobs > peakBlobs) peakBlobs = activeBlobs;
      try {
        await delay(blobDelayMs, signal);
        const sha = decodeURIComponent(u.split('/git/blobs/')[1]);
        if (!blobs[sha]) return makeJsonResponse(404, { message: 'Not Found' });
        return makeJsonResponse(200, blobs[sha]);
      } finally {
        activeBlobs--;
      }
    }
    return makeJsonResponse(404, { message: 'Not Found' });
  };

  return {
    fetchImpl,
    remoteSha,
    files,
    getMetrics: () => ({ activeBlobs, peakBlobs, totalBlobs })
  };
}

function createPushMock({ blobDelayMs = 15 } = {}) {
  const baseSha = '1111111111111111111111111111111111111111';
  const baseTreeSha = '2222222222222222222222222222222222222222';
  let activeBlobs = 0;
  let peakBlobs = 0;
  let totalBlobs = 0;
  let blobSeq = 0;
  const treePayloads = [];

  const fetchImpl = async (url, init = {}) => {
    const u = String(url);
    const method = String(init.method || 'GET').toUpperCase();
    const signal = init && init.signal;
    const body = init.body ? JSON.parse(init.body) : null;

    if (u.includes('/git/ref/heads/') && method === 'GET') {
      return makeJsonResponse(200, { ref: 'refs/heads/main', object: { sha: baseSha } });
    }
    if (u.includes('/git/commits/') && method === 'GET') {
      return makeJsonResponse(200, { sha: baseSha, tree: { sha: baseTreeSha } });
    }
    if (u.endsWith('/git/blobs') && method === 'POST') {
      activeBlobs++;
      totalBlobs++;
      if (activeBlobs > peakBlobs) peakBlobs = activeBlobs;
      try {
        await delay(blobDelayMs, signal);
        const id = ++blobSeq;
        return makeJsonResponse(201, { sha: `pushed_blob_${String(id).padStart(4, '0')}` });
      } finally {
        activeBlobs--;
      }
    }
    if (u.endsWith('/git/trees') && method === 'POST') {
      treePayloads.push(body);
      return makeJsonResponse(201, { sha: '3333333333333333333333333333333333333333' });
    }
    if (u.endsWith('/git/commits') && method === 'POST') {
      return makeJsonResponse(201, { sha: '4444444444444444444444444444444444444444' });
    }
    if (u.includes('/git/refs/heads/') && method === 'PATCH') {
      return makeJsonResponse(200, { ref: 'refs/heads/main', object: { sha: body.sha } });
    }
    return makeJsonResponse(404, { message: `Unhandled ${method} ${u}` });
  };

  return {
    fetchImpl,
    treePayloads,
    getMetrics: () => ({ activeBlobs, peakBlobs, totalBlobs })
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
  console.log('Testing GitHub pull/push bounded blob concurrency, ordering, abort, and speed...');

  await runTest(
    'pullGitHubRemote honors options.concurrency=4, default 8, invalid fallback, and ceiling clamp <= 16',
    async () => {
      // explicit concurrency = 4
      {
        const vfs = createVirtualFs({});
        const gs = makeGitState();
        const mock = createPullMock(24, { blobDelayMs: 15 });
        const res = await pullGitHubRemote(gs, vfs, {
          concurrency: 4,
          fetchImpl: mock.fetchImpl
        });
        assert.equal(res.updatedFiles.length, 24);
        assert.equal(
          mock.getMetrics().peakBlobs,
          4,
          `expected pull peak === 4 (got ${mock.getMetrics().peakBlobs})`
        );
      }

      // default (omitted) -> 8
      {
        const vfs = createVirtualFs({});
        const gs = makeGitState();
        const mock = createPullMock(24, { blobDelayMs: 15 });
        const res = await pullGitHubRemote(gs, vfs, { fetchImpl: mock.fetchImpl });
        assert.equal(res.updatedFiles.length, 24);
        assert.equal(
          mock.getMetrics().peakBlobs,
          8,
          `expected pull default peak === 8 (got ${mock.getMetrics().peakBlobs})`
        );
      }

      // invalid values -> default 8
      for (const badVal of [0, -3, Number.NaN]) {
        const vfs = createVirtualFs({});
        const gs = makeGitState();
        const mock = createPullMock(16, { blobDelayMs: 12 });
        await pullGitHubRemote(gs, vfs, { concurrency: badVal, fetchImpl: mock.fetchImpl });
        assert.equal(
          mock.getMetrics().peakBlobs,
          8,
          `expected pull fallback peak === 8 for concurrency=${badVal} (got ${mock.getMetrics().peakBlobs})`
        );
      }

      // excessive value (50) -> clamped to <= 16
      {
        const vfs = createVirtualFs({});
        const gs = makeGitState();
        const mock = createPullMock(24, { blobDelayMs: 15 });
        const res = await pullGitHubRemote(gs, vfs, {
          concurrency: 50,
          fetchImpl: mock.fetchImpl
        });
        assert.equal(res.updatedFiles.length, 24);
        assert.equal(
          mock.getMetrics().peakBlobs,
          16,
          `expected pull clamped peak === 16 (got ${mock.getMetrics().peakBlobs})`
        );
      }
    }
  );

  await runTest(
    'pushGitHubRemote honors options.concurrency=3, default 6, invalid fallback, and ceiling clamp <= 16',
    async () => {
      const makeHeadFiles = (n) => {
        const map = {};
        for (let i = 0; i < n; i++) {
          map[`src/f_${String(i).padStart(3, '0')}.js`] = `export const v = ${i};\n`;
        }
        return map;
      };

      // explicit concurrency = 3
      {
        const headFiles = makeHeadFiles(18);
        const gs = makeGitState({ headFiles, headSnapshot: headFiles });
        const mock = createPushMock({ blobDelayMs: 15 });
        const res = await pushGitHubRemote(gs, {
          token: 'ghp_test',
          concurrency: 3,
          fetchImpl: mock.fetchImpl
        });
        assert.equal(res.filesPushed, 18);
        assert.equal(
          mock.getMetrics().peakBlobs,
          3,
          `expected push peak === 3 (got ${mock.getMetrics().peakBlobs})`
        );
      }

      // default (omitted) -> 6
      {
        const headFiles = makeHeadFiles(18);
        const gs = makeGitState({ headFiles, headSnapshot: headFiles });
        const mock = createPushMock({ blobDelayMs: 15 });
        const res = await pushGitHubRemote(gs, {
          token: 'ghp_test',
          fetchImpl: mock.fetchImpl
        });
        assert.equal(res.filesPushed, 18);
        assert.equal(
          mock.getMetrics().peakBlobs,
          6,
          `expected push default peak === 6 (got ${mock.getMetrics().peakBlobs})`
        );
      }

      // invalid values -> default 6
      for (const badVal of [0, -2, Number.NaN]) {
        const headFiles = makeHeadFiles(12);
        const gs = makeGitState({ headFiles, headSnapshot: headFiles });
        const mock = createPushMock({ blobDelayMs: 12 });
        await pushGitHubRemote(gs, {
          token: 'ghp_test',
          concurrency: badVal,
          fetchImpl: mock.fetchImpl
        });
        assert.equal(
          mock.getMetrics().peakBlobs,
          6,
          `expected push fallback peak === 6 for concurrency=${badVal} (got ${mock.getMetrics().peakBlobs})`
        );
      }

      // excessive value (50) -> clamped to <= 16
      {
        const headFiles = makeHeadFiles(24);
        const gs = makeGitState({ headFiles, headSnapshot: headFiles });
        const mock = createPushMock({ blobDelayMs: 15 });
        const res = await pushGitHubRemote(gs, {
          token: 'ghp_test',
          concurrency: 50,
          fetchImpl: mock.fetchImpl
        });
        assert.equal(res.filesPushed, 24);
        assert.equal(
          mock.getMetrics().peakBlobs,
          16,
          `expected push clamped peak === 16 (got ${mock.getMetrics().peakBlobs})`
        );
      }
    }
  );

  await runTest(
    'pullGitHubRemote pre-filters ignored/binary/removed entries and preserves deterministic output order under out-of-order responses',
    async () => {
      const vfs = createVirtualFs({
        '/workspace/old.js': 'old\n',
        '/workspace/legacy.js': 'legacy\n'
      });
      const gs = makeGitState({
        headFiles: { 'old.js': 'old\n', 'legacy.js': 'legacy\n' },
        headSnapshot: { 'old.js': 'old\n', 'legacy.js': 'legacy\n' },
        remoteBaseFiles: { 'old.js': 'old\n', 'legacy.js': 'legacy\n' }
      });

      const remoteSha = 'cccccccccccccccccccccccccccccccccccccccc';
      const compareFiles = [
        { filename: 'old.js', status: 'removed' },
        { filename: '.git/config', status: 'modified', sha: 'sha-git-config' },
        { filename: 'node_modules/pkg/index.js', status: 'added', sha: 'sha-nm' },
        { filename: 'assets/logo.png', status: 'added', sha: 'sha-png' },
        { filename: 'a-first.js', status: 'added', sha: 'sha-a' },
        { filename: 'big-meta.txt', status: 'added', sha: 'sha-big-meta' },
        {
          filename: 'renamed.js',
          status: 'renamed',
          previous_filename: 'legacy.js',
          sha: 'sha-ren'
        },
        { filename: 'raw-fallback.js', status: 'added', sha: 'sha-404' },
        { filename: 'big-raw.txt', status: 'added' },
        { filename: 'z-last.js', status: 'added', sha: 'sha-z' }
      ];

      // Invert response latencies so later entries resolve earlier
      const blobDelays = {
        'sha-a': 50,
        'sha-big-meta': 40,
        'sha-ren': 30,
        'sha-404': 20,
        'sha-z': 5
      };
      const fetchedUrls = [];

      const fetchImpl = async (url, init = {}) => {
        const u = String(url);
        const signal = init && init.signal;
        if (u.includes('/git/ref/heads/')) {
          return makeJsonResponse(200, { ref: 'refs/heads/main', object: { sha: remoteSha } });
        }
        if (u.includes('/compare/')) {
          return makeJsonResponse(200, {
            ahead_by: 1,
            behind_by: 0,
            files: compareFiles,
            commits: []
          });
        }
        if (u.includes('/git/commits/')) {
          return makeJsonResponse(200, {
            sha: remoteSha,
            message: 'Mixed update',
            tree: { sha: 'dddddddddddddddddddddddddddddddddddddddd' }
          });
        }
        if (u.includes('/git/blobs/')) {
          fetchedUrls.push(u);
          const sha = decodeURIComponent(u.split('/git/blobs/')[1]);
          await delay(blobDelays[sha] || 5, signal);
          if (sha === 'sha-404') return makeJsonResponse(404, { message: 'Not Found' });
          if (sha === 'sha-big-meta') {
            return makeJsonResponse(200, { sha, size: 9999, encoding: 'utf-8', content: 'huge' });
          }
          const text = `content:${sha}`;
          return makeJsonResponse(200, {
            sha,
            size: text.length,
            encoding: 'base64',
            content: Buffer.from(text, 'utf8').toString('base64')
          });
        }
        if (u.includes('raw.githubusercontent.com/')) {
          fetchedUrls.push(u);
          if (u.endsWith('/raw-fallback.js')) {
            await delay(10, signal);
            return makeJsonResponse(200, 'raw-content');
          }
          if (u.endsWith('/big-raw.txt')) {
            await delay(5, signal);
            return makeJsonResponse(200, 'x'.repeat(500));
          }
        }
        return makeJsonResponse(404, { message: 'Not Found' });
      };

      const res = await pullGitHubRemote(gs, vfs, {
        concurrency: 6,
        maxFileSize: 100,
        fetchImpl
      });

      // Verify ignored, removed, and binary paths were pre-filtered and never fetched
      assert.ok(!fetchedUrls.some((u) => u.includes('sha-git-config')));
      assert.ok(!fetchedUrls.some((u) => u.includes('sha-nm')));
      assert.ok(!fetchedUrls.some((u) => u.includes('sha-png')));

      // Exact sequential order preserved for all output arrays
      assert.deepEqual(res.removedFiles, ['old.js', 'legacy.js']);
      assert.deepEqual(res.skippedFiles, ['assets/logo.png', 'big-meta.txt', 'big-raw.txt']);
      assert.deepEqual(res.updatedFiles, [
        'a-first.js',
        'renamed.js',
        'raw-fallback.js',
        'z-last.js'
      ]);
      assert.equal(vfs.readFileSync('/workspace/a-first.js', 'utf8'), 'content:sha-a');
      assert.equal(vfs.readFileSync('/workspace/renamed.js', 'utf8'), 'content:sha-ren');
      assert.equal(vfs.readFileSync('/workspace/raw-fallback.js', 'utf8'), 'raw-content');
      assert.equal(vfs.readFileSync('/workspace/z-last.js', 'utf8'), 'content:sha-z');
      assert.equal(vfs.existsSync('/workspace/old.js'), false);
      assert.equal(vfs.existsSync('/workspace/legacy.js'), false);
    }
  );

  await runTest(
    'pushGitHubRemote preserves deterministic treeEntries order when POST /git/blobs resolves out of order',
    async () => {
      const headFiles = {
        'src/a.js': 'a',
        'src/b.js': 'b',
        'src/c.js': 'c',
        'src/d.js': 'd',
        'src/e.js': 'e'
      };
      const baseFiles = {
        'src/removed-1.js': 'r1',
        'src/removed-2.js': 'r2'
      };
      const gs = makeGitState({
        headFiles,
        headSnapshot: headFiles,
        remoteBaseFiles: baseFiles
      });

      const contentDelays = { a: 50, b: 40, c: 30, d: 20, e: 5 };
      const treePayloads = [];

      const fetchImpl = async (url, init = {}) => {
        const u = String(url);
        const method = String(init.method || 'GET').toUpperCase();
        const body = init.body ? JSON.parse(init.body) : null;
        if (u.includes('/git/ref/heads/') && method === 'GET') {
          return makeJsonResponse(200, {
            ref: 'refs/heads/main',
            object: { sha: gs.remoteBaseCommitSha }
          });
        }
        if (u.includes('/git/commits/') && method === 'GET') {
          return makeJsonResponse(200, {
            sha: gs.remoteBaseCommitSha,
            tree: { sha: gs.remoteBaseTreeSha }
          });
        }
        if (u.endsWith('/git/blobs') && method === 'POST') {
          await delay(contentDelays[body.content] || 5, init.signal);
          return makeJsonResponse(201, { sha: `sha-${body.content}` });
        }
        if (u.endsWith('/git/trees') && method === 'POST') {
          treePayloads.push(body);
          return makeJsonResponse(201, { sha: '3333333333333333333333333333333333333333' });
        }
        if (u.endsWith('/git/commits') && method === 'POST') {
          return makeJsonResponse(201, { sha: '4444444444444444444444444444444444444444' });
        }
        if (u.includes('/git/refs/heads/') && method === 'PATCH') {
          return makeJsonResponse(200, { ref: 'refs/heads/main', object: { sha: body.sha } });
        }
        return makeJsonResponse(404, { message: 'Not Found' });
      };

      const initialBaseTreeSha = gs.remoteBaseTreeSha;
      const res = await pushGitHubRemote(gs, {
        token: 'ghp_test',
        concurrency: 5,
        fetchImpl
      });

      assert.equal(res.filesPushed, 5);
      assert.equal(res.filesDeleted, 2);
      assert.equal(treePayloads.length, 1);
      assert.equal(treePayloads[0].base_tree, initialBaseTreeSha);
      assert.equal(gs.remoteBaseTreeSha, '3333333333333333333333333333333333333333');
      assert.deepEqual(
        treePayloads[0].tree.map((e) => `${e.path}:${e.sha}`),
        [
          'src/a.js:sha-a',
          'src/b.js:sha-b',
          'src/c.js:sha-c',
          'src/d.js:sha-d',
          'src/e.js:sha-e',
          'src/removed-1.js:null',
          'src/removed-2.js:null'
        ]
      );
    }
  );

  await runTest(
    'pullGitHubRemote aborts sibling requests on AbortSignal and HTTP 401/403/429, keeps VFS unchanged, and emits 0 unhandled rejections',
    async () => {
      const unhandled = [];
      const onUnhandled = (reason) => unhandled.push(reason);
      process.on('unhandledRejection', onUnhandled);

      try {
        // 1. User AbortSignal mid-pull
        {
          const vfs = createVirtualFs({ '/workspace/keep.js': 'original\n' });
          const gs = makeGitState({
            headFiles: { 'keep.js': 'original\n' },
            headSnapshot: { 'keep.js': 'original\n' },
            remoteBaseFiles: { 'keep.js': 'original\n' }
          });
          const ac = new AbortController();
          const remoteSha = 'eeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeee';
          const compareFiles = Array.from({ length: 20 }, (_, i) => ({
            filename: `src/f_${i}.js`,
            status: 'added',
            sha: `sha_${i}`
          }));
          compareFiles.unshift({ filename: 'keep.js', status: 'removed' });

          let started = 0;
          let abortedCount = 0;
          const fetchImpl = async (url, init = {}) => {
            const u = String(url);
            if (u.includes('/git/ref/heads/')) {
              return makeJsonResponse(200, { ref: 'refs/heads/main', object: { sha: remoteSha } });
            }
            if (u.includes('/compare/')) {
              return makeJsonResponse(200, {
                ahead_by: 1,
                behind_by: 0,
                files: compareFiles,
                commits: []
              });
            }
            if (u.includes('/git/commits/')) {
              return makeJsonResponse(200, {
                sha: remoteSha,
                tree: { sha: 'ffffffffffffffffffffffffffffffffffffffff' }
              });
            }
            if (u.includes('/git/blobs/')) {
              started++;
              if (started === 4) setTimeout(() => ac.abort(), 5);
              try {
                await delay(80, init.signal);
                return makeJsonResponse(200, {
                  sha: 'ok',
                  size: 2,
                  encoding: 'utf-8',
                  content: 'ok'
                });
              } catch (err) {
                abortedCount++;
                throw err;
              }
            }
            return makeJsonResponse(404, { message: 'Not Found' });
          };

          await assert.rejects(
            () =>
              pullGitHubRemote(gs, vfs, {
                concurrency: 4,
                signal: ac.signal,
                fetchImpl
              }),
            (err) => err instanceof GitHubCloneError && err.code === 'ABORTED'
          );
          await delay(30);
          assert.ok(abortedCount >= 1, 'in-flight blob fetches must be aborted on signal');
          assert.ok(started <= 6, `worker pool must stop launching tasks (started=${started}/20)`);
          assert.equal(vfs.readFileSync('/workspace/keep.js', 'utf8'), 'original\n');
          assert.equal(vfs.existsSync('/workspace/src/f_0.js'), false);
          assert.equal(gs.remoteBaseCommitSha, '1111111111111111111111111111111111111111');
        }

        // 2. HTTP 401, 403, 429 on one blob aborts sibling requests and leaves VFS unchanged
        const errorCases = [
          {
            status: 401,
            body: { message: 'Bad credentials' },
            headers: {},
            expectedCode: 'PRIVATE_OR_UNAUTHORIZED'
          },
          {
            status: 403,
            body: { message: 'Resource not accessible by personal access token' },
            headers: {},
            expectedCode: 'PERMISSION_DENIED'
          },
          {
            status: 429,
            body: { message: 'API rate limit exceeded' },
            headers: { 'x-ratelimit-remaining': '0' },
            expectedCode: 'RATE_LIMITED'
          }
        ];

        for (const tc of errorCases) {
          const vfs = createVirtualFs({ '/workspace/keep.js': 'original\n' });
          const gs = makeGitState({
            headFiles: { 'keep.js': 'original\n' },
            headSnapshot: { 'keep.js': 'original\n' },
            remoteBaseFiles: { 'keep.js': 'original\n' }
          });
          const remoteSha = 'eeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeee';
          const compareFiles = Array.from({ length: 16 }, (_, i) => ({
            filename: `src/e_${i}.js`,
            status: 'added',
            sha: `sha_${i}`
          }));

          let siblingAborted = 0;
          let started = 0;
          const fetchImpl = async (url, init = {}) => {
            const u = String(url);
            if (u.includes('/git/ref/heads/')) {
              return makeJsonResponse(200, { ref: 'refs/heads/main', object: { sha: remoteSha } });
            }
            if (u.includes('/compare/')) {
              return makeJsonResponse(200, {
                ahead_by: 1,
                behind_by: 0,
                files: compareFiles,
                commits: []
              });
            }
            if (u.includes('/git/commits/')) {
              return makeJsonResponse(200, {
                sha: remoteSha,
                tree: { sha: 'ffffffffffffffffffffffffffffffffffffffff' }
              });
            }
            if (u.includes('/git/blobs/')) {
              started++;
              const sha = decodeURIComponent(u.split('/git/blobs/')[1]);
              if (sha === 'sha_1') {
                await delay(10, init.signal);
                return makeJsonResponse(tc.status, tc.body, tc.headers);
              }
              try {
                await delay(120, init.signal);
                return makeJsonResponse(200, { sha, size: 2, encoding: 'utf-8', content: 'ok' });
              } catch (err) {
                siblingAborted++;
                throw err;
              }
            }
            return makeJsonResponse(404, { message: 'Not Found' });
          };

          await assert.rejects(
            () =>
              pullGitHubRemote(gs, vfs, {
                token: 'ghp_test',
                concurrency: 4,
                fetchImpl
              }),
            (err) => err instanceof GitHubCloneError && err.code === tc.expectedCode
          );
          await delay(30);
          assert.ok(
            siblingAborted >= 2,
            `expected sibling requests to be aborted on HTTP ${tc.status} (got ${siblingAborted})`
          );
          assert.ok(
            started <= 6,
            `worker pool must stop on HTTP ${tc.status} (started=${started})`
          );
          assert.equal(vfs.readFileSync('/workspace/keep.js', 'utf8'), 'original\n');
          assert.equal(vfs.existsSync('/workspace/src/e_0.js'), false);
        }

        assert.equal(
          unhandled.length,
          0,
          `expected 0 unhandled rejections during pull abort/error tests, got ${unhandled.length}`
        );
      } finally {
        process.off('unhandledRejection', onUnhandled);
      }
    }
  );

  await runTest(
    'pushGitHubRemote aborts sibling uploads on AbortSignal and HTTP 401/403/429, skips POST /git/trees, and emits 0 unhandled rejections',
    async () => {
      const unhandled = [];
      const onUnhandled = (reason) => unhandled.push(reason);
      process.on('unhandledRejection', onUnhandled);

      const makeFiles = (n) => {
        const out = {};
        for (let i = 0; i < n; i++) out[`src/p_${i}.js`] = `content_${i}`;
        return out;
      };

      try {
        // 1. User AbortSignal mid-push
        {
          const headFiles = makeFiles(20);
          const gs = makeGitState({ headFiles, headSnapshot: headFiles });
          const ac = new AbortController();
          let started = 0;
          let abortedCount = 0;
          let treesCalled = 0;

          const fetchImpl = async (url, init = {}) => {
            const u = String(url);
            const method = String(init.method || 'GET').toUpperCase();
            if (u.includes('/git/ref/heads/') && method === 'GET') {
              return makeJsonResponse(200, {
                ref: 'refs/heads/main',
                object: { sha: gs.remoteBaseCommitSha }
              });
            }
            if (u.includes('/git/commits/') && method === 'GET') {
              return makeJsonResponse(200, {
                sha: gs.remoteBaseCommitSha,
                tree: { sha: gs.remoteBaseTreeSha }
              });
            }
            if (u.endsWith('/git/blobs') && method === 'POST') {
              started++;
              if (started === 4) setTimeout(() => ac.abort(), 5);
              try {
                await delay(80, init.signal);
                return makeJsonResponse(201, { sha: `blob_${started}` });
              } catch (err) {
                abortedCount++;
                throw err;
              }
            }
            if (u.endsWith('/git/trees') && method === 'POST') {
              treesCalled++;
              return makeJsonResponse(201, { sha: 'tree_should_not_run' });
            }
            return makeJsonResponse(404, { message: 'Not Found' });
          };

          await assert.rejects(
            () =>
              pushGitHubRemote(gs, {
                token: 'ghp_test',
                concurrency: 4,
                signal: ac.signal,
                fetchImpl
              }),
            (err) => err instanceof GitHubCloneError && err.code === 'ABORTED'
          );
          await delay(30);
          assert.ok(abortedCount >= 1, 'in-flight blob uploads must be aborted on signal');
          assert.equal(treesCalled, 0, 'POST /git/trees must not be called after abort');
        }

        // 2. HTTP 401, 403, 429 on one blob upload aborts sibling uploads
        const errorCases = [
          {
            status: 401,
            body: { message: 'Bad credentials' },
            headers: {},
            expectedCode: 'PRIVATE_OR_UNAUTHORIZED'
          },
          {
            status: 403,
            body: { message: 'Resource not accessible by personal access token' },
            headers: {},
            expectedCode: 'PERMISSION_DENIED'
          },
          {
            status: 429,
            body: { message: 'API rate limit exceeded' },
            headers: { 'x-ratelimit-remaining': '0' },
            expectedCode: 'RATE_LIMITED'
          }
        ];

        for (const tc of errorCases) {
          const headFiles = makeFiles(16);
          const gs = makeGitState({ headFiles, headSnapshot: headFiles });
          let started = 0;
          let siblingAborted = 0;
          let treesCalled = 0;

          const fetchImpl = async (url, init = {}) => {
            const u = String(url);
            const method = String(init.method || 'GET').toUpperCase();
            const body = init.body ? JSON.parse(init.body) : null;
            if (u.includes('/git/ref/heads/') && method === 'GET') {
              return makeJsonResponse(200, {
                ref: 'refs/heads/main',
                object: { sha: gs.remoteBaseCommitSha }
              });
            }
            if (u.includes('/git/commits/') && method === 'GET') {
              return makeJsonResponse(200, {
                sha: gs.remoteBaseCommitSha,
                tree: { sha: gs.remoteBaseTreeSha }
              });
            }
            if (u.endsWith('/git/blobs') && method === 'POST') {
              started++;
              if (body && body.content === 'content_1') {
                await delay(10, init.signal);
                return makeJsonResponse(tc.status, tc.body, tc.headers);
              }
              try {
                await delay(120, init.signal);
                return makeJsonResponse(201, { sha: `blob_${started}` });
              } catch (err) {
                siblingAborted++;
                throw err;
              }
            }
            if (u.endsWith('/git/trees') && method === 'POST') {
              treesCalled++;
              return makeJsonResponse(201, { sha: 'tree_should_not_run' });
            }
            return makeJsonResponse(404, { message: 'Not Found' });
          };

          await assert.rejects(
            () =>
              pushGitHubRemote(gs, {
                token: 'ghp_test',
                concurrency: 4,
                fetchImpl
              }),
            (err) => err instanceof GitHubCloneError && err.code === tc.expectedCode
          );
          await delay(30);
          assert.ok(
            siblingAborted >= 2,
            `expected sibling uploads to be aborted on HTTP ${tc.status} (got ${siblingAborted})`
          );
          assert.equal(treesCalled, 0, `POST /git/trees must not be called on HTTP ${tc.status}`);
        }

        assert.equal(
          unhandled.length,
          0,
          `expected 0 unhandled rejections during push abort/error tests, got ${unhandled.length}`
        );
      } finally {
        process.off('unhandledRejection', onUnhandled);
      }
    }
  );

  await runTest(
    'Benchmark regression: 100-file pull and push at 25ms RTT finish under 450ms at concurrency 8 with >= 5x speedup over sequential',
    async () => {
      const FILE_COUNT = 100;
      const RTT_MS = 25;

      // 1. Pull benchmark (no baseSha -> full tree + 100 blobs)
      const pullSeqMock = createPullMock(FILE_COUNT, { blobDelayMs: RTT_MS, useFullTree: true });
      const pullSeqVfs = createVirtualFs({});
      const pullSeqGs = makeGitState({ remoteBaseCommitSha: null, remoteBaseTreeSha: null });
      const tPullSeq0 = performance.now();
      const pullSeqRes = await pullGitHubRemote(pullSeqGs, pullSeqVfs, {
        concurrency: 1,
        fetchImpl: pullSeqMock.fetchImpl
      });
      const pullSeqMs = performance.now() - tPullSeq0;

      const pullConcMock = createPullMock(FILE_COUNT, { blobDelayMs: RTT_MS, useFullTree: true });
      const pullConcVfs = createVirtualFs({});
      const pullConcGs = makeGitState({ remoteBaseCommitSha: null, remoteBaseTreeSha: null });
      const tPullConc0 = performance.now();
      const pullConcRes = await pullGitHubRemote(pullConcGs, pullConcVfs, {
        concurrency: 8,
        fetchImpl: pullConcMock.fetchImpl
      });
      const pullConcMs = performance.now() - tPullConc0;
      const pullSpeedup = pullSeqMs / pullConcMs;

      console.log(
        `    [bench pull 100 files @ ${RTT_MS}ms RTT] seq=${pullSeqMs.toFixed(1)}ms, conc8=${pullConcMs.toFixed(1)}ms, speedup=${pullSpeedup.toFixed(2)}x, peak=${pullConcMock.getMetrics().peakBlobs}`
      );

      assert.equal(pullSeqRes.updatedFiles.length, FILE_COUNT);
      assert.equal(pullConcRes.updatedFiles.length, FILE_COUNT);
      assert.deepEqual(pullConcRes.updatedFiles, pullSeqRes.updatedFiles);
      assert.equal(pullConcMock.getMetrics().peakBlobs, 8);
      assert.ok(
        pullConcMs < 450,
        `expected 100-file pull at concurrency 8 to finish < 450ms (got ${pullConcMs.toFixed(1)}ms)`
      );
      assert.ok(
        pullSpeedup >= 5,
        `expected >= 5x pull speedup (seq=${pullSeqMs.toFixed(1)}ms, conc8=${pullConcMs.toFixed(1)}ms, speedup=${pullSpeedup.toFixed(2)}x)`
      );

      // 2. Push benchmark (100 added files)
      const headFiles = {};
      for (let i = 0; i < FILE_COUNT; i++) {
        headFiles[`src/file_${String(i).padStart(3, '0')}.js`] = `export const n = ${i};\n`;
      }

      const pushSeqMock = createPushMock({ blobDelayMs: RTT_MS });
      const pushSeqGs = makeGitState({ headFiles, headSnapshot: headFiles });
      const tPushSeq0 = performance.now();
      const pushSeqRes = await pushGitHubRemote(pushSeqGs, {
        token: 'ghp_bench',
        concurrency: 1,
        fetchImpl: pushSeqMock.fetchImpl
      });
      const pushSeqMs = performance.now() - tPushSeq0;

      const pushConcMock = createPushMock({ blobDelayMs: RTT_MS });
      const pushConcGs = makeGitState({ headFiles, headSnapshot: headFiles });
      const tPushConc0 = performance.now();
      const pushConcRes = await pushGitHubRemote(pushConcGs, {
        token: 'ghp_bench',
        concurrency: 8,
        fetchImpl: pushConcMock.fetchImpl
      });
      const pushConcMs = performance.now() - tPushConc0;
      const pushSpeedup = pushSeqMs / pushConcMs;

      console.log(
        `    [bench push 100 files @ ${RTT_MS}ms RTT] seq=${pushSeqMs.toFixed(1)}ms, conc8=${pushConcMs.toFixed(1)}ms, speedup=${pushSpeedup.toFixed(2)}x, peak=${pushConcMock.getMetrics().peakBlobs}`
      );

      assert.equal(pushSeqRes.filesPushed, FILE_COUNT);
      assert.equal(pushConcRes.filesPushed, FILE_COUNT);
      assert.deepEqual(
        pushConcMock.treePayloads[0].tree.map((e) => e.path),
        pushSeqMock.treePayloads[0].tree.map((e) => e.path)
      );
      assert.equal(pushConcMock.getMetrics().peakBlobs, 8);
      assert.ok(
        pushConcMs < 450,
        `expected 100-file push at concurrency 8 to finish < 450ms (got ${pushConcMs.toFixed(1)}ms)`
      );
      assert.ok(
        pushSpeedup >= 5,
        `expected >= 5x push speedup (seq=${pushSeqMs.toFixed(1)}ms, conc8=${pushConcMs.toFixed(1)}ms, speedup=${pushSpeedup.toFixed(2)}x)`
      );
    }
  );

  console.log(`\nGitHub remote concurrency tests: ${passed} passed, ${failed} failed`);
  if (failed > 0) process.exit(1);
})().catch((err) => {
  console.error(err);
  process.exit(1);
});
