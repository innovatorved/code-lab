'use strict';

/**
 * Unit tests for GitHub clone ergonomics:
 * - parseGitHubRepoUrl: query strings (?tab=readme-ov-file), /commit/<sha>, /pull/<num>,
 *   /pull/<num>/files, SSH, HTTPS, and owner/repo shorthand.
 * - _cloneGitHubRepository / cloneGitHubRepository:
 *   - /commit/<sha> and /pull/<num> resolution (including fork PR head repo/ref)
 *   - Typed GitHubCloneError taxonomy: INVALID_URL, RATE_LIMITED (403 + X-RateLimit-Remaining: 0),
 *     PRIVATE_OR_UNAUTHORIZED (401 & non-rate-limit 403), NOT_FOUND (404),
 *     BRANCH_NOT_FOUND, NETWORK_OFFLINE, ABORTED
 *   - In-memory token option: sends Authorization: Bearer <token> to GitHub API,
 *     never leaks to .git/config or jsDelivr
 *   - Truncation summary: exact skippedBinary, skippedTooLarge, skippedOverLimit counts
 *     and samplePaths in both `ready` onProgress event and return payload.
 */

const assert = require('node:assert/strict');
const { parseGitHubRepoUrl, cloneGitHubRepository, GitHubCloneError } =
  require('./helpers/load').shell;
const { createVirtualFs } = require('./helpers/load').runtime;
const { CloneProgressEventSchema } = require('./helpers/load').schemas;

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
  console.log('Testing GitHub clone parser, error taxonomy, token auth, and truncation...');

  await runTest('parseGitHubRepoUrl strips query strings like ?tab=readme-ov-file', () => {
    const p1 = parseGitHubRepoUrl('https://github.com/innovatorved/code-lab?tab=readme-ov-file');
    assert.ok(p1, 'should parse URL with ?tab=readme-ov-file');
    assert.equal(p1.owner, 'innovatorved');
    assert.equal(p1.repo, 'code-lab');
    assert.equal(p1.branch, null);
    assert.equal(p1.commitSha, null);
    assert.equal(p1.pullNumber, null);
    assert.equal(p1.subpath, null);

    const p2 = parseGitHubRepoUrl(
      'https://github.com/innovatorved/code-lab?tab=readme-ov-file#readme'
    );
    assert.ok(p2, 'should parse URL with query string and readme anchor');
    assert.equal(p2.owner, 'innovatorved');
    assert.equal(p2.repo, 'code-lab');
    assert.equal(p2.branch, null);

    const p3 = parseGitHubRepoUrl(
      'https://github.com/sindresorhus/is/tree/main/source?utm_source=test'
    );
    assert.ok(p3);
    assert.equal(p3.owner, 'sindresorhus');
    assert.equal(p3.repo, 'is');
    assert.equal(p3.branch, 'main');
    assert.equal(p3.subpath, 'source');
  });

  await runTest('parseGitHubRepoUrl parses /commit/<sha> URLs', () => {
    const sha = 'abcdef1234567890';
    const p = parseGitHubRepoUrl(`https://github.com/acme/demo-repo/commit/${sha}?diff=split`);
    assert.ok(p, 'should parse /commit/<sha> URL');
    assert.equal(p.owner, 'acme');
    assert.equal(p.repo, 'demo-repo');
    assert.equal(p.commitSha, sha);
    assert.equal(p.branch, null);
    assert.equal(p.pullNumber, null);
    assert.equal(p.subpath, null);

    assert.equal(
      parseGitHubRepoUrl('https://github.com/acme/demo-repo/commit/not-a-hex-sha'),
      null
    );
  });

  await runTest('parseGitHubRepoUrl parses /pull/<num> and PR tab URLs', () => {
    const p1 = parseGitHubRepoUrl('https://github.com/acme/demo-repo/pull/42');
    assert.ok(p1, 'should parse /pull/42');
    assert.equal(p1.owner, 'acme');
    assert.equal(p1.repo, 'demo-repo');
    assert.equal(p1.pullNumber, 42);
    assert.equal(p1.branch, null);
    assert.equal(p1.commitSha, null);

    const p2 = parseGitHubRepoUrl('https://github.com/acme/demo-repo/pull/42/files?w=1#diff-123');
    assert.ok(p2, 'should parse /pull/42/files');
    assert.equal(p2.pullNumber, 42);

    assert.equal(parseGitHubRepoUrl('https://github.com/acme/demo-repo/pull/0'), null);
    assert.equal(parseGitHubRepoUrl('https://github.com/acme/demo-repo/pull/abc'), null);
  });

  await runTest('parseGitHubRepoUrl preserves SSH, HTTPS, #branch, and owner/repo formats', () => {
    const ssh = parseGitHubRepoUrl('git@github.com:innovatorved/code-lab.git');
    assert.ok(ssh);
    assert.equal(ssh.owner, 'innovatorved');
    assert.equal(ssh.repo, 'code-lab');
    assert.equal(ssh.commitSha, null);
    assert.equal(ssh.pullNumber, null);

    const hashBranch = parseGitHubRepoUrl('https://github.com/lukeed/clsx#master');
    assert.ok(hashBranch);
    assert.equal(hashBranch.branch, 'master');

    const short = parseGitHubRepoUrl('mdn/todo-react@main');
    assert.ok(short);
    assert.equal(short.owner, 'mdn');
    assert.equal(short.repo, 'todo-react');
    assert.equal(short.branch, 'main');
  });

  await runTest('cloneGitHubRepository clones /commit/<sha> target', async () => {
    const vfs = createVirtualFs();
    const requestedUrls = [];
    const sha = 'abcdef1234';

    const mockFetch = async (url) => {
      const u = String(url);
      requestedUrls.push(u);
      if (u.includes(`/git/trees/${sha}?recursive=1`)) {
        return {
          ok: true,
          status: 200,
          json: async () => ({ tree: [{ path: 'README.md', type: 'blob', size: 12 }] })
        };
      }
      if (u.includes(`raw.githubusercontent.com/acme/repo/${sha}/README.md`)) {
        return { ok: true, status: 200, text: async () => '# At commit\n' };
      }
      if (u.includes('/commits?')) {
        return { ok: true, status: 200, json: async () => [] };
      }
      return { ok: false, status: 404 };
    };

    const res = await cloneGitHubRepository(`https://github.com/acme/repo/commit/${sha}`, vfs, {
      targetDir: '/workspace/commit-test',
      fetchImpl: mockFetch
    });

    assert.equal(res.branch, sha);
    assert.equal(res.filesWritten, 1);
    assert.equal(vfs.readFileSync('/workspace/commit-test/README.md', 'utf8'), '# At commit\n');
    assert.ok(requestedUrls.some((u) => u.includes(`/git/trees/${sha}?recursive=1`)));
  });

  await runTest('cloneGitHubRepository resolves /pull/<num> head repo and branch', async () => {
    const vfs = createVirtualFs();
    const requestedUrls = [];

    const mockFetch = async (url) => {
      const u = String(url);
      requestedUrls.push(u);
      if (u === 'https://api.github.com/repos/upstream/app/pulls/42') {
        return {
          ok: true,
          status: 200,
          json: async () => ({
            head: {
              ref: 'feat-pr-branch',
              sha: '1122334455',
              repo: {
                name: 'app-fork',
                owner: { login: 'contributor' }
              }
            }
          })
        };
      }
      if (
        u.includes('api.github.com/repos/contributor/app-fork/git/trees/feat-pr-branch?recursive=1')
      ) {
        return {
          ok: true,
          status: 200,
          json: async () => ({ tree: [{ path: 'index.js', type: 'blob', size: 24 }] })
        };
      }
      if (u.includes('raw.githubusercontent.com/contributor/app-fork/feat-pr-branch/index.js')) {
        return { ok: true, status: 200, text: async () => 'console.log("from pr");\n' };
      }
      if (u.includes('/commits?')) {
        return { ok: true, status: 200, json: async () => [] };
      }
      return { ok: false, status: 404 };
    };

    const res = await cloneGitHubRepository('https://github.com/upstream/app/pull/42', vfs, {
      targetDir: '/workspace/pr-test',
      fetchImpl: mockFetch
    });

    assert.equal(res.owner, 'contributor');
    assert.equal(res.repo, 'app-fork');
    assert.equal(res.branch, 'feat-pr-branch');
    assert.equal(
      vfs.readFileSync('/workspace/pr-test/index.js', 'utf8'),
      'console.log("from pr");\n'
    );
    assert.ok(requestedUrls.includes('https://api.github.com/repos/upstream/app/pulls/42'));
  });

  await runTest(
    'GitHubCloneError classifies INVALID_URL, RATE_LIMITED, PRIVATE_OR_UNAUTHORIZED, NOT_FOUND, BRANCH_NOT_FOUND, NETWORK_OFFLINE, ABORTED',
    async () => {
      assert.equal(typeof GitHubCloneError, 'function', 'GitHubCloneError must be exported');
      const vfs = createVirtualFs();

      // 1. INVALID_URL
      await assert.rejects(
        () => cloneGitHubRepository('not a valid url', vfs),
        (err) =>
          err instanceof GitHubCloneError && err.code === 'INVALID_URL' && err.hint.length > 0
      );

      // 2. RATE_LIMITED (403 with X-RateLimit-Remaining: 0 and X-RateLimit-Reset)
      const resetSec = Math.floor(Date.now() / 1000) + 600;
      await assert.rejects(
        () =>
          cloneGitHubRepository('acme/rate-limited', vfs, {
            fetchImpl: async (url) => {
              if (String(url).includes('api.github.com')) {
                return {
                  ok: false,
                  status: 403,
                  statusText: 'Forbidden',
                  headers: {
                    'X-RateLimit-Remaining': '0',
                    'X-RateLimit-Reset': String(resetSec)
                  }
                };
              }
              return { ok: false, status: 404 };
            }
          }),
        (err) =>
          err instanceof GitHubCloneError &&
          err.code === 'RATE_LIMITED' &&
          err.status === 403 &&
          err.rateLimitRemaining === 0 &&
          err.resetAt === resetSec * 1000 &&
          err.hint.length > 0
      );

      // 2b. RATE_LIMITED (403 with rate-limit JSON body and no exposed X-RateLimit-Remaining header falls back to jsDelivr)
      let jsDelivrFallbackCalled = false;
      const fallbackRes = await cloneGitHubRepository('acme/rate-limited-body', vfs, {
        targetDir: '/workspace/rl-body-fallback',
        fetchImpl: async (url) => {
          const u = String(url);
          if (u.includes('api.github.com')) {
            return {
              ok: false,
              status: 403,
              statusText: 'Forbidden',
              text: async () => JSON.stringify({ message: 'API rate limit exceeded' })
            };
          }
          if (u.includes('data.jsdelivr.com/v1/package/gh/acme/rate-limited-body@main/flat')) {
            jsDelivrFallbackCalled = true;
            return {
              ok: true,
              status: 200,
              json: async () => ({ files: [{ name: '/index.js', size: 20 }] })
            };
          }
          if (u.includes('cdn.jsdelivr.net/gh/acme/rate-limited-body@main/index.js')) {
            return { ok: true, status: 200, text: async () => 'export const ok = 1;\n' };
          }
          return { ok: false, status: 404 };
        }
      });
      assert.equal(
        jsDelivrFallbackCalled,
        true,
        '403 with rate limit body must fall back to jsDelivr'
      );
      assert.equal(fallbackRes.fileCount, 1);

      // 3. PRIVATE_OR_UNAUTHORIZED (401)
      let jsDelivrCalledOn401 = false;
      await assert.rejects(
        () =>
          cloneGitHubRepository('acme/private-repo', vfs, {
            fetchImpl: async (url) => {
              if (String(url).includes('jsdelivr.net')) jsDelivrCalledOn401 = true;
              return { ok: false, status: 401, statusText: 'Unauthorized' };
            }
          }),
        (err) =>
          err instanceof GitHubCloneError &&
          err.code === 'PRIVATE_OR_UNAUTHORIZED' &&
          err.status === 401
      );
      assert.equal(jsDelivrCalledOn401, false, 'should not fall back to jsDelivr on HTTP 401');

      // 4. NOT_FOUND (404)
      await assert.rejects(
        () =>
          cloneGitHubRepository('acme/does-not-exist', vfs, {
            fetchImpl: async () => ({ ok: false, status: 404, statusText: 'Not Found' })
          }),
        (err) => err instanceof GitHubCloneError && err.code === 'NOT_FOUND' && err.status === 404
      );

      // 5. BRANCH_NOT_FOUND (repo exists 200, tree 404)
      await assert.rejects(
        () =>
          cloneGitHubRepository('acme/valid-repo', vfs, {
            branch: 'nonexistent-branch',
            fetchImpl: async (url) => {
              const u = String(url);
              if (u === 'https://api.github.com/repos/acme/valid-repo') {
                return { ok: true, status: 200, json: async () => ({ default_branch: 'main' }) };
              }
              return { ok: false, status: 404, statusText: 'Not Found' };
            }
          }),
        (err) =>
          err instanceof GitHubCloneError && err.code === 'BRANCH_NOT_FOUND' && err.status === 404
      );

      // 6. NETWORK_OFFLINE (fetch throws TypeError)
      await assert.rejects(
        () =>
          cloneGitHubRepository('acme/offline-repo', vfs, {
            fetchImpl: async () => {
              throw new TypeError('Failed to fetch');
            }
          }),
        (err) => err instanceof GitHubCloneError && err.code === 'NETWORK_OFFLINE'
      );

      // 7. ABORTED (pre-aborted signal)
      const ac = new AbortController();
      ac.abort();
      await assert.rejects(
        () =>
          cloneGitHubRepository('acme/aborted-repo', vfs, {
            signal: ac.signal,
            fetchImpl: async () => {
              throw new Error('should not fetch when already aborted');
            }
          }),
        (err) =>
          err instanceof GitHubCloneError && err.code === 'ABORTED' && err.name === 'AbortError'
      );
    }
  );

  await runTest(
    'token option attaches Authorization: Bearer header and never leaks to .git/config',
    async () => {
      const vfs = createVirtualFs();
      const secretToken = 'ghp_test_memory_only_token_12345';
      const seenAuthHeaders = [];

      const mockFetch = async (url, init = {}) => {
        const u = String(url);
        const auth = init && init.headers ? init.headers.Authorization : undefined;
        if (u.includes('api.github.com')) {
          seenAuthHeaders.push({ url: u, auth });
        }
        if (u === 'https://api.github.com/repos/acme/private-demo') {
          return { ok: true, status: 200, json: async () => ({ default_branch: 'main' }) };
        }
        if (u.includes('/git/trees/main?recursive=1')) {
          return {
            ok: true,
            status: 200,
            json: async () => ({ tree: [{ path: 'secret.js', type: 'blob', size: 20 }] })
          };
        }
        if (u.includes('raw.githubusercontent.com/acme/private-demo/main/secret.js')) {
          assert.equal(auth, `Bearer ${secretToken}`, 'raw fetch should carry Bearer token');
          return { ok: true, status: 200, text: async () => 'export const ok = true;\n' };
        }
        if (u.includes('/commits?')) {
          return { ok: true, status: 200, json: async () => [] };
        }
        return { ok: false, status: 404 };
      };

      await cloneGitHubRepository('acme/private-demo', vfs, {
        targetDir: '/workspace/priv',
        token: secretToken,
        fetchImpl: mockFetch
      });

      assert.ok(seenAuthHeaders.length >= 2, 'GitHub API calls should have been made');
      assert.ok(
        seenAuthHeaders.every((entry) => entry.auth === `Bearer ${secretToken}`),
        'all GitHub API requests must include Authorization: Bearer <token>'
      );

      const gitConfig = vfs.readFileSync('/workspace/priv/.git/config', 'utf8');
      assert.ok(!gitConfig.includes(secretToken), '.git/config must NEVER contain the auth token');
    }
  );

  await runTest(
    'truncation summary reports exact skippedBinary, skippedTooLarge, and skippedOverLimit counts',
    async () => {
      const vfs = createVirtualFs();
      const tree = [
        // 2 binary files
        { path: 'assets/logo.png', type: 'blob', size: 1024 },
        { path: 'assets/demo.mp4', type: 'blob', size: 2048 },
        // 2 files over 512 KB
        { path: 'data/huge-1.json', type: 'blob', size: 600 * 1024 },
        { path: 'data/huge-2.txt', type: 'blob', size: 700 * 1024 }
      ];
      // 255 valid text files -> 5 over default 250-file cap
      for (let i = 0; i < 255; i++) {
        tree.push({ path: `src/file-${String(i).padStart(3, '0')}.js`, type: 'blob', size: 32 });
      }

      const mockFetch = async (url) => {
        const u = String(url);
        if (u === 'https://api.github.com/repos/acme/large-repo') {
          return { ok: true, status: 200, json: async () => ({ default_branch: 'main' }) };
        }
        if (u.includes('/git/trees/main?recursive=1')) {
          return { ok: true, status: 200, json: async () => ({ tree }) };
        }
        if (u.includes('raw.githubusercontent.com/')) {
          return { ok: true, status: 200, text: async () => 'export const x = 1;\n' };
        }
        if (u.includes('/commits?')) {
          return { ok: true, status: 200, json: async () => [] };
        }
        return { ok: false, status: 404 };
      };

      const progressEvents = [];
      const res = await cloneGitHubRepository('acme/large-repo', vfs, {
        targetDir: '/workspace/large',
        fetchImpl: mockFetch,
        onProgress: (evt) => {
          CloneProgressEventSchema.parse(evt);
          progressEvents.push(evt);
        }
      });

      assert.equal(res.filesWritten, 250);
      assert.ok(res.truncation, 'return payload must include truncation summary');
      assert.equal(res.truncation.truncated, true);
      assert.equal(res.truncation.skippedBinary, 2);
      assert.equal(res.truncation.skippedTooLarge, 2);
      assert.equal(res.truncation.skippedOverLimit, 5);
      assert.equal(res.truncation.totalSkipped, 9);
      assert.deepEqual(res.truncation.samplePaths.binary, ['assets/logo.png', 'assets/demo.mp4']);
      assert.deepEqual(res.truncation.samplePaths.tooLarge, [
        'data/huge-1.json',
        'data/huge-2.txt'
      ]);
      assert.equal(res.truncation.samplePaths.overLimit.length, 5);

      const readyEvt = progressEvents.find((e) => e.phase === 'ready');
      assert.ok(
        readyEvt && readyEvt.truncation,
        'ready progress event must include truncation summary'
      );
      assert.deepEqual(readyEvt.truncation, res.truncation);
    }
  );

  console.log(`\nGitHub clone ergonomics tests: ${passed} passed, ${failed} failed`);
  if (failed > 0) process.exit(1);
})().catch((err) => {
  console.error(err);
  process.exit(1);
});
