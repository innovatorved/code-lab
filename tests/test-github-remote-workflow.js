'use strict';

/**
 * Unit & integration tests for browser-native GitHub REST API push, sync, pull, and PR workflow:
 * - In-memory PAT session store (never leaks into .git/config or localStorage)
 * - Remote SHA/tree/baseFiles tracking populated by cloneGitHubRepository & git clone
 * - Live git fetch ref + compare ahead/behind and unpublished branch detection
 * - Safe git pull (aborts on dirty conflicting files, merges clean updates, preserves unrelated edits)
 * - GitHub Git Data API push (blobs, base_tree anchored trees, commits, PATCH force:false / POST new branch)
 * - Partial-clone safety (skipped binaries/large/over-limit files never deleted remotely)
 * - Non-fast-forward rejection & non-GitHub remote rejection
 * - HTTP 401/403/404/422/429 error classification & recovery guidance
 * - Pull request creation via POST /repos/{owner}/{repo}/pulls
 */

const assert = require('node:assert/strict');
const {
  createPosixShell,
  setGitHubToken,
  getGitHubToken,
  clearGitHubToken,
  hasGitHubToken,
  classifyGitHubApiResponse,
  fetchGitHubRemote,
  pullGitHubRemote,
  pushGitHubRemote,
  createGitHubPullRequest
} = require('./helpers/load').shell;
const { createVirtualFs } = require('./helpers/load').runtime;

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
  } finally {
    clearGitHubToken();
  }
}

function makeJsonResponse(status, body, extraHeaders = {}) {
  const text = typeof body === 'string' ? body : JSON.stringify(body);
  const headersMap = new Map(
    Object.entries(extraHeaders).map(([k, v]) => [k.toLowerCase(), String(v)])
  );
  return {
    ok: status >= 200 && status < 300,
    status,
    statusText: status === 200 ? 'OK' : `HTTP ${status}`,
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

function createMockGitHubServer(initialState = {}) {
  const owner = initialState.owner || 'acme';
  const repo = initialState.repo || 'demo';
  const defaultBranch = initialState.defaultBranch || 'main';
  const calls = [];
  let shaCounter = 1;
  const nextSha = (prefix) => `${prefix}${String(shaCounter++).padStart(36, '0')}`;

  const refs = {
    [defaultBranch]: initialState.initialCommitSha || '1111111111111111111111111111111111111111'
  };
  const initialTreeSha = initialState.initialTreeSha || '2222222222222222222222222222222222222222';
  const commits = {
    [refs[defaultBranch]]: {
      sha: refs[defaultBranch],
      message: 'Initial commit',
      tree: { sha: initialTreeSha },
      parents: [],
      author: {
        name: owner,
        email: `${owner}@users.noreply.github.com`,
        date: '2026-01-01T00:00:00Z'
      }
    }
  };
  const treeEntries = initialState.tree || [
    { path: 'README.md', type: 'blob', size: 12, sha: 'blob-readme' },
    { path: 'index.js', type: 'blob', size: 24, sha: 'blob-index' },
    { path: 'logo.png', type: 'blob', size: 4096, sha: 'blob-logo' }
  ];
  const rawFiles = Object.assign(
    {
      'README.md': '# Demo\n',
      'index.js': 'console.log("hello");\n'
    },
    initialState.rawFiles || {}
  );
  const blobs = {};
  for (const [p, content] of Object.entries(rawFiles)) {
    const entry = treeEntries.find((t) => t.path === p);
    if (entry && entry.sha) {
      blobs[entry.sha] = {
        sha: entry.sha,
        size: content.length,
        encoding: 'base64',
        content: Buffer.from(content, 'utf8').toString('base64')
      };
    }
  }
  const createdTrees = [];
  const createdBlobs = [];
  const createdCommits = [];
  const refUpdates = [];
  const createdPrs = [];
  let compareResponse = null;

  const fetchImpl = async (url, init = {}) => {
    const method = (init.method || 'GET').toUpperCase();
    const headers = init.headers || {};
    const body = init.body ? JSON.parse(init.body) : null;
    calls.push({ method, url, headers, body });

    const apiPrefix = `https://api.github.com/repos/${owner}/${repo}`;
    if (url === apiPrefix && method === 'GET') {
      return makeJsonResponse(200, { default_branch: defaultBranch });
    }
    if (url.startsWith(`${apiPrefix}/git/trees/`) && method === 'GET') {
      return makeJsonResponse(200, { sha: initialTreeSha, tree: treeEntries });
    }
    if (url.startsWith(`${apiPrefix}/commits`) && method === 'GET') {
      const tipSha = refs[defaultBranch];
      return makeJsonResponse(200, [
        {
          sha: tipSha,
          commit: {
            message: commits[tipSha].message,
            author: commits[tipSha].author
          }
        }
      ]);
    }
    if (url.startsWith(`https://raw.githubusercontent.com/${owner}/${repo}/`) && method === 'GET') {
      const parts = url.split('/').slice(6);
      const filePath = decodeURIComponent(parts.join('/'));
      if (Object.prototype.hasOwnProperty.call(rawFiles, filePath)) {
        return makeJsonResponse(200, rawFiles[filePath]);
      }
      return makeJsonResponse(404, { message: 'Not Found' });
    }
    if (url.startsWith(`${apiPrefix}/git/ref/heads/`) && method === 'GET') {
      const branch = decodeURIComponent(url.slice(`${apiPrefix}/git/ref/heads/`.length));
      if (!refs[branch]) return makeJsonResponse(404, { message: 'Not Found' });
      return makeJsonResponse(200, { ref: `refs/heads/${branch}`, object: { sha: refs[branch] } });
    }
    if (url.startsWith(`${apiPrefix}/compare/`) && method === 'GET') {
      if (compareResponse) return makeJsonResponse(200, compareResponse);
      return makeJsonResponse(200, { ahead_by: 0, behind_by: 0, files: [], commits: [] });
    }
    if (url.startsWith(`${apiPrefix}/git/commits/`) && method === 'GET') {
      const sha = decodeURIComponent(url.slice(`${apiPrefix}/git/commits/`.length));
      if (!commits[sha]) return makeJsonResponse(404, { message: 'Not Found' });
      return makeJsonResponse(200, commits[sha]);
    }
    if (url.startsWith(`${apiPrefix}/git/blobs/`) && method === 'GET') {
      const sha = decodeURIComponent(url.slice(`${apiPrefix}/git/blobs/`.length));
      if (!blobs[sha]) return makeJsonResponse(404, { message: 'Not Found' });
      return makeJsonResponse(200, blobs[sha]);
    }
    if (url === `${apiPrefix}/git/blobs` && method === 'POST') {
      const sha = nextSha('blob');
      createdBlobs.push({ sha, ...body });
      blobs[sha] = {
        sha,
        size: String(body.content || '').length,
        encoding: 'base64',
        content: Buffer.from(String(body.content || ''), 'utf8').toString('base64')
      };
      return makeJsonResponse(201, { sha });
    }
    if (url === `${apiPrefix}/git/trees` && method === 'POST') {
      const sha = nextSha('tree');
      createdTrees.push({ sha, ...body });
      return makeJsonResponse(201, { sha });
    }
    if (url === `${apiPrefix}/git/commits` && method === 'POST') {
      const sha = nextSha('cmit');
      const rec = {
        sha,
        message: body.message,
        tree: { sha: body.tree },
        parents: (body.parents || []).map((p) => ({ sha: p })),
        author: { name: 'CodeLab', email: 'dev@codelab.internal', date: new Date().toISOString() }
      };
      commits[sha] = rec;
      createdCommits.push(rec);
      return makeJsonResponse(201, rec);
    }
    if (url.startsWith(`${apiPrefix}/git/refs/heads/`) && method === 'PATCH') {
      const branch = decodeURIComponent(url.slice(`${apiPrefix}/git/refs/heads/`.length));
      refUpdates.push({ kind: 'patch', branch, ...body });
      refs[branch] = body.sha;
      return makeJsonResponse(200, { ref: `refs/heads/${branch}`, object: { sha: body.sha } });
    }
    if (url === `${apiPrefix}/git/refs` && method === 'POST') {
      const branch = String(body.ref || '').replace(/^refs\/heads\//, '');
      refUpdates.push({ kind: 'create', branch, ...body });
      refs[branch] = body.sha;
      return makeJsonResponse(201, { ref: body.ref, object: { sha: body.sha } });
    }
    if (url === `${apiPrefix}/pulls` && method === 'POST') {
      const pr = {
        number: createdPrs.length + 1,
        html_url: `https://github.com/${owner}/${repo}/pull/${createdPrs.length + 1}`,
        title: body.title,
        body: body.body,
        head: { ref: body.head },
        base: { ref: body.base },
        state: 'open'
      };
      createdPrs.push(pr);
      return makeJsonResponse(201, pr);
    }
    return makeJsonResponse(404, { message: `Unhandled mock route: ${method} ${url}` });
  };

  return {
    fetchImpl,
    calls,
    refs,
    commits,
    blobs,
    rawFiles,
    createdBlobs,
    createdTrees,
    createdCommits,
    refUpdates,
    createdPrs,
    setCompare(resp) {
      compareResponse = resp;
    }
  };
}

(async () => {
  console.log('Testing browser-native GitHub REST API push, sync, pull, and PR workflow...');

  await runTest(
    'in-memory PAT session store never persists to .git/config or localStorage',
    async () => {
      const mock = createMockGitHubServer();
      const vfs = createVirtualFs({});
      const shell = createPosixShell({ vfs, fetchImpl: mock.fetchImpl });

      assert.equal(hasGitHubToken(), false);
      setGitHubToken('ghp_super_secret_session_token_123');
      assert.equal(hasGitHubToken(), true);
      assert.equal(getGitHubToken(), 'ghp_super_secret_session_token_123');

      const res = await shell.execute('git clone acme/demo .');
      assert.equal(res.code, 0, res.stderr);

      // Verify Authorization: Bearer was sent to api.github.com
      const apiCall = mock.calls.find((c) => c.url.startsWith('https://api.github.com/'));
      assert.ok(apiCall);
      assert.equal(apiCall.headers.Authorization, 'Bearer ghp_super_secret_session_token_123');

      // Verify .git/config does NOT contain the token
      const gitConfig = vfs.readFileSync('/workspace/.git/config', 'utf8');
      assert.ok(!gitConfig.includes('ghp_super_secret_session_token_123'));

      // Verify Disconnect clears token from memory
      clearGitHubToken();
      assert.equal(hasGitHubToken(), false);
      assert.equal(getGitHubToken(), '');
    }
  );

  await runTest(
    'git clone populates remoteBaseCommitSha, remoteBaseTreeSha, and remoteBranchTips',
    async () => {
      const mock = createMockGitHubServer();
      const vfs = createVirtualFs({});
      const shell = createPosixShell({ vfs, fetchImpl: mock.fetchImpl });

      const res = await shell.execute('git clone acme/demo .');
      assert.equal(res.code, 0, res.stderr);
      assert.equal(shell.gitState.remoteBaseCommitSha, '1111111111111111111111111111111111111111');
      assert.equal(shell.gitState.remoteBaseTreeSha, '2222222222222222222222222222222222222222');
      assert.equal(
        shell.gitState.remoteBranchTips.main,
        '1111111111111111111111111111111111111111'
      );
      assert.equal(shell.gitState.remoteBaseFiles['index.js'], 'console.log("hello");\n');
      // Skipped binary logo.png is NOT in remoteBaseFiles
      assert.equal(
        Object.prototype.hasOwnProperty.call(shell.gitState.remoteBaseFiles, 'logo.png'),
        false
      );
    }
  );

  await runTest(
    'git fetch queries live remote ref & compare without altering working tree',
    async () => {
      const mock = createMockGitHubServer();
      const vfs = createVirtualFs({});
      const shell = createPosixShell({ vfs, fetchImpl: mock.fetchImpl });
      await shell.execute('git clone acme/demo .');

      // Make a local uncommitted edit to verify fetch does NOT alter working tree
      vfs.writeFileSync('/workspace/index.js', 'console.log("local draft");\n');

      // Advance remote main by 2 commits
      const remoteSha2 = '3333333333333333333333333333333333333333';
      mock.refs.main = remoteSha2;
      mock.setCompare({ ahead_by: 2, behind_by: 0, files: [], commits: [] });

      const fetchRes = await shell.execute('git fetch');
      assert.equal(fetchRes.code, 0, fetchRes.stderr);
      assert.ok(fetchRes.stdout.includes('behind 2'), `Expected behind 2 in: ${fetchRes.stdout}`);
      assert.equal(shell.gitState.remoteTracking.behind, 2);
      assert.equal(shell.gitState.remoteBranchTips.main, remoteSha2);
      // Working tree file untouched
      assert.equal(
        vfs.readFileSync('/workspace/index.js', 'utf8'),
        'console.log("local draft");\n'
      );
    }
  );

  await runTest(
    'git pull aborts safely on dirty conflicting edits and merges clean updates',
    async () => {
      const mock = createMockGitHubServer();
      const vfs = createVirtualFs({});
      const shell = createPosixShell({ vfs, fetchImpl: mock.fetchImpl });
      await shell.execute('git clone acme/demo .');

      const remoteSha2 = '4444444444444444444444444444444444444444';
      const remoteTree2 = '5555555555555555555555555555555555555555';
      mock.refs.main = remoteSha2;
      mock.commits[remoteSha2] = {
        sha: remoteSha2,
        message: 'Remote update',
        tree: { sha: remoteTree2 },
        author: { name: 'upstream', email: 'up@example.com', date: '2026-01-02T00:00:00Z' }
      };
      mock.blobs['blob-index-v2'] = {
        sha: 'blob-index-v2',
        size: 26,
        encoding: 'base64',
        content: Buffer.from('console.log("from remote");\n', 'utf8').toString('base64')
      };
      mock.blobs['blob-new-file'] = {
        sha: 'blob-new-file',
        size: 16,
        encoding: 'base64',
        content: Buffer.from('export const x = 1;\n', 'utf8').toString('base64')
      };
      mock.setCompare({
        ahead_by: 1,
        behind_by: 0,
        files: [
          { filename: 'index.js', status: 'modified', sha: 'blob-index-v2' },
          { filename: 'added.js', status: 'added', sha: 'blob-new-file' }
        ],
        commits: []
      });

      // 1. Dirty conflicting edit in index.js -> pull must abort cleanly
      vfs.writeFileSync('/workspace/index.js', 'console.log("uncommitted local");\n');
      const conflictRes = await shell.execute('git pull');
      assert.equal(conflictRes.code, 1);
      assert.ok(conflictRes.stderr.includes('overwritten by pull'));
      assert.ok(conflictRes.stderr.includes('index.js'));
      assert.equal(
        vfs.readFileSync('/workspace/index.js', 'utf8'),
        'console.log("uncommitted local");\n'
      );
      assert.equal(vfs.existsSync('/workspace/added.js'), false);

      // 2. Restore index.js, keep an unrelated untracked file -> pull succeeds & preserves unrelated file
      vfs.writeFileSync('/workspace/index.js', 'console.log("hello");\n');
      vfs.writeFileSync('/workspace/notes.txt', 'keep me');
      const cleanRes = await shell.execute('git pull');
      assert.equal(cleanRes.code, 0, cleanRes.stderr);
      assert.equal(
        vfs.readFileSync('/workspace/index.js', 'utf8'),
        'console.log("from remote");\n'
      );
      assert.equal(vfs.readFileSync('/workspace/added.js', 'utf8'), 'export const x = 1;\n');
      assert.equal(vfs.readFileSync('/workspace/notes.txt', 'utf8'), 'keep me');
      assert.equal(shell.gitState.remoteBaseCommitSha, remoteSha2);
      assert.equal(shell.gitState.remoteBaseTreeSha, remoteTree2);
    }
  );

  await runTest(
    'git push creates blobs, base_tree anchored tree, commit, and updates ref with force:false (partial-clone safe)',
    async () => {
      const mock = createMockGitHubServer();
      const vfs = createVirtualFs({});
      const shell = createPosixShell({ vfs, fetchImpl: mock.fetchImpl });
      await shell.execute('git clone acme/demo .');

      setGitHubToken('ghp_push_token_test');
      // Modify index.js, delete README.md; note logo.png was skipped during clone
      vfs.writeFileSync('/workspace/index.js', 'console.log("updated");\n');
      vfs.rmSync('/workspace/README.md');
      await shell.execute('git add -A');
      const commitRes = await shell.execute('git commit -m "Update index and remove README"');
      assert.equal(commitRes.code, 0, commitRes.stderr);

      const pushRes = await shell.execute('git push');
      assert.equal(pushRes.code, 0, pushRes.stderr);
      assert.ok(pushRes.stdout.includes('main -> main'), pushRes.stdout);

      // Verify Git Data API calls
      assert.equal(mock.createdBlobs.length, 1);
      assert.equal(mock.createdBlobs[0].content, 'console.log("updated");\n');

      assert.equal(mock.createdTrees.length, 1);
      // Crucial partial-clone safety: base_tree must be set to remoteBaseTreeSha
      assert.equal(mock.createdTrees[0].base_tree, '2222222222222222222222222222222222222222');
      const treePaths = mock.createdTrees[0].tree
        .map((e) => `${e.path}:${e.sha === null ? 'DEL' : 'PUT'}`)
        .sort();
      assert.deepEqual(treePaths, ['README.md:DEL', 'index.js:PUT']);
      // Untouched binary logo.png is NEVER sent as a deletion
      assert.ok(!mock.createdTrees[0].tree.some((e) => e.path === 'logo.png'));

      assert.equal(mock.createdCommits.length, 1);
      assert.equal(mock.createdCommits[0].message, 'Update index and remove README');

      assert.equal(mock.refUpdates.length, 1);
      assert.equal(mock.refUpdates[0].kind, 'patch');
      assert.equal(mock.refUpdates[0].branch, 'main');
      assert.equal(mock.refUpdates[0].force, false);
    }
  );

  await runTest(
    'git push on new feature branch publishes refs/heads/<branch> and enables PR creation',
    async () => {
      const mock = createMockGitHubServer();
      const vfs = createVirtualFs({});
      const shell = createPosixShell({ vfs, fetchImpl: mock.fetchImpl });
      await shell.execute('git clone acme/demo .');
      setGitHubToken('ghp_feature_token');

      await shell.execute('git checkout -b feat/hello');
      vfs.writeFileSync('/workspace/feature.js', 'export const hello = true;\n');
      await shell.execute('git add feature.js');
      await shell.execute('git commit -m "Add feature"');

      // Before push, feat/hello is not in remoteBranchTips
      assert.equal(Boolean(shell.gitState.remoteBranchTips['feat/hello']), false);

      const pushRes = await shell.execute('git push -u origin feat/hello');
      assert.equal(pushRes.code, 0, pushRes.stderr);
      assert.ok(pushRes.stdout.includes('[new branch]'), pushRes.stdout);
      assert.equal(mock.refUpdates[0].kind, 'create');
      assert.equal(mock.refUpdates[0].ref, 'refs/heads/feat/hello');
      assert.ok(shell.gitState.remoteBranchTips['feat/hello']);

      // Create Pull Request via GitHub REST API
      const pr = await createGitHubPullRequest(shell.gitState, {
        fetchImpl: mock.fetchImpl,
        title: 'Add feature',
        body: 'Implements hello feature',
        base: 'main',
        head: 'feat/hello'
      });
      assert.equal(pr.number, 1);
      assert.equal(pr.url, 'https://github.com/acme/demo/pull/1');
      assert.equal(mock.createdPrs.length, 1);
      assert.equal(mock.createdPrs[0].head.ref, 'feat/hello');
      assert.equal(mock.createdPrs[0].base.ref, 'main');
    }
  );

  await runTest(
    'git push rejects non-fast-forward without overwriting remote commits',
    async () => {
      const mock = createMockGitHubServer();
      const vfs = createVirtualFs({});
      const shell = createPosixShell({ vfs, fetchImpl: mock.fetchImpl });
      await shell.execute('git clone acme/demo .');
      setGitHubToken('ghp_nff_token');

      // Remote advances independently
      mock.refs.main = '9999999999999999999999999999999999999999';

      vfs.writeFileSync('/workspace/index.js', 'console.log("local commit");\n');
      await shell.execute('git add index.js');
      await shell.execute('git commit -m "Local commit"');

      const pushRes = await shell.execute('git push');
      assert.equal(pushRes.code, 1);
      assert.ok(/non-fast-forward/i.test(pushRes.stderr), pushRes.stderr);
      assert.ok(/git pull/i.test(pushRes.stderr), pushRes.stderr);
      assert.equal(mock.refUpdates.length, 0);
    }
  );

  await runTest(
    'non-GitHub remotes display clear GitHub-only message on push and fetch',
    async () => {
      const vfs = createVirtualFs({ 'a.txt': 'hello' });
      const shell = createPosixShell({ vfs });
      await shell.execute('git init');
      await shell.execute('git remote add origin https://gitlab.com/team/project.git');
      setGitHubToken('ghp_token');

      const pushRes = await shell.execute('git push');
      assert.equal(pushRes.code, 128);
      assert.ok(/GitHub/i.test(pushRes.stderr), pushRes.stderr);

      const fetchRes = await shell.execute('git fetch');
      assert.equal(fetchRes.code, 1);
      assert.ok(/GitHub/i.test(fetchRes.stderr), fetchRes.stderr);
    }
  );

  await runTest(
    'classifyGitHubApiResponse handles 401, 403 scopes, 404, 422 non-FF/duplicate PR, and 429',
    async () => {
      const e401 = await classifyGitHubApiResponse(
        makeJsonResponse(401, { message: 'Bad credentials' }),
        {
          owner: 'acme',
          repo: 'demo',
          action: 'push',
          hasToken: true
        }
      );
      assert.equal(e401.code, 'PRIVATE_OR_UNAUTHORIZED');
      assert.ok(/401/.test(e401.message));

      const e403Push = await classifyGitHubApiResponse(
        makeJsonResponse(403, { message: 'Resource not accessible by personal access token' }),
        { owner: 'acme', repo: 'demo', action: 'push', hasToken: true }
      );
      assert.equal(e403Push.code, 'PERMISSION_DENIED');
      assert.ok(e403Push.message.includes('contents:write'));

      const e403Pr = await classifyGitHubApiResponse(
        makeJsonResponse(403, { message: 'Resource not accessible by personal access token' }),
        { owner: 'acme', repo: 'demo', action: 'pr', hasToken: true }
      );
      assert.equal(e403Pr.code, 'PERMISSION_DENIED');
      assert.ok(e403Pr.message.includes('pull_requests:write'));

      const e404 = await classifyGitHubApiResponse(
        makeJsonResponse(404, { message: 'Not Found' }),
        {
          owner: 'acme',
          repo: 'demo',
          action: 'push',
          refName: 'protected-branch',
          hasToken: true
        }
      );
      assert.equal(e404.code, 'BRANCH_NOT_FOUND');
      assert.ok(/branch protection/i.test(e404.message));

      const e422Nff = await classifyGitHubApiResponse(
        makeJsonResponse(422, { message: 'Update is not a fast forward' }),
        { owner: 'acme', repo: 'demo', action: 'push', refName: 'main', hasToken: true }
      );
      assert.equal(e422Nff.code, 'NON_FAST_FORWARD');

      const e422DupPr = await classifyGitHubApiResponse(
        makeJsonResponse(422, {
          message: 'Validation Failed',
          errors: [{ message: 'A pull request already exists for acme:feat/hello.' }]
        }),
        { owner: 'acme', repo: 'demo', action: 'pr', refName: 'feat/hello', hasToken: true }
      );
      assert.equal(e422DupPr.code, 'DUPLICATE_PR');

      const e429 = await classifyGitHubApiResponse(
        makeJsonResponse(
          429,
          { message: 'API rate limit exceeded' },
          { 'x-ratelimit-remaining': '0' }
        ),
        { owner: 'acme', repo: 'demo', action: 'fetch', hasToken: false }
      );
      assert.equal(e429.code, 'RATE_LIMITED');
    }
  );

  await runTest(
    'pushGitHubRemote updates remoteSha via copy-on-write without mutating shared branch tips and pullGitHubRemote freezes commit.files',
    async () => {
      const mock = createMockGitHubServer();
      const vfs = createVirtualFs({});
      const shell = createPosixShell({ vfs, fetchImpl: mock.fetchImpl });
      setGitHubToken('ghp_cow_test_token');

      assert.equal((await shell.execute('git clone acme/demo .')).code, 0);

      // Make a local commit on main
      vfs.writeFileSync('/workspace/README.md', '# Updated locally\n');
      assert.equal((await shell.execute('git add README.md')).code, 0);
      assert.equal((await shell.execute('git commit -m "feat: local edit"')).code, 0);

      // Create a second branch at the same commit, then switch back to main
      assert.equal((await shell.execute('git checkout -b backup')).code, 0);
      assert.equal((await shell.execute('git checkout main')).code, 0);

      const prePushCommit = shell.gitState.commits[0];
      const backupTipCommit = shell.gitState.branchHeads.backup.commits[0];
      assert.strictEqual(
        prePushCommit,
        backupTipCommit,
        'main and backup should share the same immutable commit record before push'
      );
      assert.equal(Object.isFrozen(prePushCommit.files), true);
      assert.equal(backupTipCommit.remoteSha, undefined);

      // Push main — copy-on-write must replace gitState.commits[0] without mutating backup's commit record
      const pushRes = await shell.execute('git push');
      assert.equal(pushRes.code, 0, pushRes.stderr);
      const pushedSha = mock.refs.main;
      assert.ok(pushedSha);

      const postPushMainCommit = shell.gitState.commits[0];
      assert.equal(postPushMainCommit.remoteSha, pushedSha);
      assert.equal(shell.gitState.branchHeads.main.commits[0].remoteSha, pushedSha);
      assert.notStrictEqual(
        postPushMainCommit,
        backupTipCommit,
        'pushGitHubRemote must replace commits[0] via copy-on-write'
      );
      assert.equal(
        shell.gitState.branchHeads.backup.commits[0].remoteSha,
        undefined,
        'updating remoteSha on main must not corrupt the shared backup branch tip'
      );
      assert.strictEqual(
        postPushMainCommit.files,
        backupTipCommit.files,
        'frozen files snapshot reference should remain shared across branches'
      );

      // Advance remote and pull; verify pulled commit.files is frozen
      const nextRemoteSha = '9999999999999999999999999999999999999999';
      mock.refs.main = nextRemoteSha;
      mock.commits[nextRemoteSha] = {
        sha: nextRemoteSha,
        message: 'remote: update README',
        tree: { sha: '8888888888888888888888888888888888888888' },
        parents: [{ sha: pushedSha }],
        author: {
          name: 'acme',
          email: 'acme@users.noreply.github.com',
          date: '2026-01-02T00:00:00Z'
        }
      };
      mock.rawFiles['README.md'] = '# Remote update\n';
      mock.setCompare({
        status: 'ahead',
        ahead_by: 1,
        behind_by: 0,
        commits: [{ sha: nextRemoteSha, commit: { message: 'remote: update README' } }],
        files: [{ filename: 'README.md', status: 'modified' }]
      });

      const pullRes = await shell.execute('git pull');
      assert.equal(pullRes.code, 0, pullRes.stderr);
      assert.equal(
        Object.isFrozen(shell.gitState.commits[0].files),
        true,
        'pullGitHubRemote must freeze pulled commit.files snapshot'
      );
    }
  );

  await runTest(
    'diverged git pull runs 3-way merge, preserves local commits, and allows immediate git push',
    async () => {
      const mock = createMockGitHubServer({
        rawFiles: {
          'README.md': '# Demo\n',
          'index.js': 'const a = 1;\nconst b = 2;\nconst c = 3;\nconst d = 4;\n'
        }
      });
      const vfs = createVirtualFs({});
      const shell = createPosixShell({ vfs, fetchImpl: mock.fetchImpl });
      await shell.execute('git clone acme/demo .');
      setGitHubToken('ghp_diverged_clean_token');

      // Local commit: edit first line of index.js and add local.js
      vfs.writeFileSync(
        '/workspace/index.js',
        'const a = 10;\nconst b = 2;\nconst c = 3;\nconst d = 4;\n'
      );
      vfs.writeFileSync('/workspace/local.js', 'export const localOnly = true;\n');
      await shell.execute('git add -A');
      const localCommitRes = await shell.execute('git commit -m "Local change to a and local.js"');
      assert.equal(localCommitRes.code, 0, localCommitRes.stderr);

      // Remote advances independently: edit last line of index.js, add remote.js, remove README.md
      const remoteSha2 = '6666666666666666666666666666666666666666';
      const remoteTree2 = '7777777777777777777777777777777777777777';
      mock.refs.main = remoteSha2;
      mock.commits[remoteSha2] = {
        sha: remoteSha2,
        message: 'Remote update to d and remote.js',
        tree: { sha: remoteTree2 },
        author: { name: 'upstream', email: 'up@example.com', date: '2026-01-03T00:00:00Z' }
      };
      const remoteIndex = 'const a = 1;\nconst b = 2;\nconst c = 3;\nconst d = 40;\n';
      mock.blobs['blob-index-remote'] = {
        sha: 'blob-index-remote',
        size: remoteIndex.length,
        encoding: 'base64',
        content: Buffer.from(remoteIndex, 'utf8').toString('base64')
      };
      mock.blobs['blob-remote-js'] = {
        sha: 'blob-remote-js',
        size: 31,
        encoding: 'base64',
        content: Buffer.from('export const remoteOnly = true;\n', 'utf8').toString('base64')
      };
      mock.setCompare({
        ahead_by: 1,
        behind_by: 0,
        files: [
          { filename: 'index.js', status: 'modified', sha: 'blob-index-remote' },
          { filename: 'remote.js', status: 'added', sha: 'blob-remote-js' },
          { filename: 'README.md', status: 'removed' }
        ],
        commits: []
      });

      // Push first fails with NON_FAST_FORWARD
      const nffRes = await shell.execute('git push');
      assert.equal(nffRes.code, 1);
      assert.ok(/non-fast-forward/i.test(nffRes.stderr), nffRes.stderr);

      // Pull runs 3-way merge cleanly
      const pullRes = await shell.execute('git pull');
      assert.equal(pullRes.code, 0, pullRes.stderr);
      assert.ok(pullRes.stdout.includes("Merge made by the 'ort' strategy"), pullRes.stdout);
      assert.ok(!pullRes.stdout.includes('Fast-forward'), pullRes.stdout);

      // Verify merged VFS state preserves both local and remote changes
      const expectedMerged = 'const a = 10;\nconst b = 2;\nconst c = 3;\nconst d = 40;\n';
      assert.equal(vfs.readFileSync('/workspace/index.js', 'utf8'), expectedMerged);
      assert.equal(
        vfs.readFileSync('/workspace/local.js', 'utf8'),
        'export const localOnly = true;\n'
      );
      assert.equal(
        vfs.readFileSync('/workspace/remote.js', 'utf8'),
        'export const remoteOnly = true;\n'
      );
      assert.equal(vfs.existsSync('/workspace/README.md'), false);

      // Verify gitState has merge commit, updated remoteBase*, and ahead >= 1
      assert.equal(shell.gitState.remoteBaseCommitSha, remoteSha2);
      assert.equal(shell.gitState.remoteBaseTreeSha, remoteTree2);
      assert.equal(shell.gitState.remoteBaseFiles['index.js'], remoteIndex);
      assert.equal(shell.gitState.headFiles['index.js'], expectedMerged);
      assert.equal(shell.gitState.headFiles['local.js'], 'export const localOnly = true;\n');
      assert.ok(shell.gitState.remoteTracking.ahead >= 1);
      assert.equal(shell.gitState.remoteTracking.behind, 0);
      assert.equal(shell.gitState.remoteTracking.status, 'ahead');
      assert.ok(shell.gitState.commits[0].message.includes('Merge remote-tracking branch'));
      assert.equal(shell.gitState.commits[0].parents.length, 2);

      // Subsequent git push succeeds immediately with exact combined delta & partial-clone safety
      const pushRes = await shell.execute('git push');
      assert.equal(pushRes.code, 0, pushRes.stderr);
      assert.equal(mock.createdTrees.length, 1);
      assert.equal(mock.createdTrees[0].base_tree, remoteTree2);
      const pushedPaths = mock.createdTrees[0].tree.map((e) => e.path).sort();
      assert.deepEqual(pushedPaths, ['index.js', 'local.js']);
      assert.ok(!mock.createdTrees[0].tree.some((e) => e.path === 'logo.png'));
      assert.equal(mock.refUpdates.length, 1);
      assert.equal(mock.refUpdates[0].force, false);
    }
  );

  await runTest(
    'diverged git pull with conflicting edits writes conflict markers, preserves headFiles, and exits 1',
    async () => {
      const mock = createMockGitHubServer({
        rawFiles: {
          'README.md': '# Demo\n',
          'index.js': 'const greeting = "hello";\n'
        }
      });
      const vfs = createVirtualFs({});
      const shell = createPosixShell({ vfs, fetchImpl: mock.fetchImpl });
      await shell.execute('git clone acme/demo .');
      setGitHubToken('ghp_diverged_conflict_token');

      // Local commit edits line 1
      const localContent = 'const greeting = "hello local";\n';
      vfs.writeFileSync('/workspace/index.js', localContent);
      await shell.execute('git add index.js');
      await shell.execute('git commit -m "Local greeting"');

      // Remote edits same line 1
      const remoteSha2 = '8888888888888888888888888888888888888888';
      const remoteTree2 = '8999999999999999999999999999999999999999';
      const remoteContent = 'const greeting = "hello remote";\n';
      mock.refs.main = remoteSha2;
      mock.commits[remoteSha2] = {
        sha: remoteSha2,
        message: 'Remote greeting',
        tree: { sha: remoteTree2 },
        author: { name: 'upstream', email: 'up@example.com', date: '2026-01-03T00:00:00Z' }
      };
      mock.blobs['blob-index-conflict'] = {
        sha: 'blob-index-conflict',
        size: remoteContent.length,
        encoding: 'base64',
        content: Buffer.from(remoteContent, 'utf8').toString('base64')
      };
      mock.setCompare({
        ahead_by: 1,
        behind_by: 0,
        files: [{ filename: 'index.js', status: 'modified', sha: 'blob-index-conflict' }],
        commits: []
      });

      const pullRes = await shell.execute('git pull');
      assert.equal(pullRes.code, 1);
      assert.ok(pullRes.stdout.includes('CONFLICT (content): Merge conflict in index.js'));
      assert.ok(pullRes.stdout.includes('Automatic merge failed'));

      // Conflict markers written to VFS
      const vfsContent = vfs.readFileSync('/workspace/index.js', 'utf8');
      assert.ok(vfsContent.includes('<<<<<<< HEAD'), vfsContent);
      assert.ok(vfsContent.includes('const greeting = "hello local";'), vfsContent);
      assert.ok(vfsContent.includes('======='), vfsContent);
      assert.ok(vfsContent.includes('const greeting = "hello remote";'), vfsContent);
      assert.ok(vfsContent.includes('>>>>>>> origin/main'), vfsContent);

      // Local headFiles preserved; remoteBase* advanced
      assert.equal(shell.gitState.headFiles['index.js'], localContent);
      assert.equal(shell.gitState.remoteBaseCommitSha, remoteSha2);
      assert.equal(shell.gitState.remoteBaseFiles['index.js'], remoteContent);
      assert.ok(shell.gitState.remoteTracking.ahead >= 1);

      // Resolve conflict, commit, and push cleanly
      const resolved = 'const greeting = "hello both";\n';
      vfs.writeFileSync('/workspace/index.js', resolved);
      await shell.execute('git add index.js');
      const commitRes = await shell.execute('git commit -m "Resolve conflict"');
      assert.equal(commitRes.code, 0, commitRes.stderr);

      const pushRes = await shell.execute('git push');
      assert.equal(pushRes.code, 0, pushRes.stderr);
      assert.equal(mock.createdBlobs[0].content, resolved);
    }
  );

  await runTest(
    'diverged git pull detects modify-delete collision and returns structured conflict result',
    async () => {
      const mock = createMockGitHubServer();
      const vfs = createVirtualFs({});
      const shell = createPosixShell({ vfs, fetchImpl: mock.fetchImpl });
      await shell.execute('git clone acme/demo .');

      // Local commit modifies README.md
      vfs.writeFileSync('/workspace/README.md', '# Demo Updated Locally\n');
      await shell.execute('git add README.md');
      await shell.execute('git commit -m "Update README"');

      // Remote deletes README.md
      const remoteSha2 = 'aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa';
      mock.refs.main = remoteSha2;
      mock.setCompare({
        ahead_by: 1,
        behind_by: 0,
        files: [{ filename: 'README.md', status: 'removed' }],
        commits: []
      });

      const res = await pullGitHubRemote(shell.gitState, vfs, {
        targetDir: '/workspace',
        fetchImpl: mock.fetchImpl
      });
      assert.equal(res.status, 'conflict');
      assert.deepEqual(res.conflicts, ['README.md']);
      const vfsReadme = vfs.readFileSync('/workspace/README.md', 'utf8');
      assert.ok(vfsReadme.includes('<<<<<<< HEAD'));
      assert.ok(vfsReadme.includes('# Demo Updated Locally'));
      assert.ok(vfsReadme.includes('>>>>>>> origin/main'));
      assert.equal(shell.gitState.headFiles['README.md'], '# Demo Updated Locally\n');
    }
  );

  await runTest(
    'workbench pullGitHubChanges syncs all open models, disposes deleted tabs, and alerts on conflict',
    async () => {
      const { CodeLabWorkbench } = require('./helpers/load').workbench;
      const mock = createMockGitHubServer({
        rawFiles: {
          'README.md': '# Demo\n',
          'index.js': 'console.log("v1");\n',
          'keep.js': 'export const k = 1;\n'
        },
        tree: [
          { path: 'README.md', type: 'blob', size: 7, sha: 'blob-readme' },
          { path: 'index.js', type: 'blob', size: 19, sha: 'blob-index' },
          { path: 'keep.js', type: 'blob', size: 20, sha: 'blob-keep' }
        ]
      });
      const vfs = createVirtualFs({});
      const shell = createPosixShell({ vfs, fetchImpl: mock.fetchImpl });
      await shell.execute('git clone acme/demo .');

      const makeMockModel = (initial) => {
        let value = initial;
        let setValueCalls = 0;
        let disposed = false;
        return {
          getValue: () => value,
          setValue: (next) => {
            setValueCalls++;
            value = next;
          },
          dispose: () => {
            disposed = true;
          },
          get setValueCalls() {
            return setValueCalls;
          },
          get disposed() {
            return disposed;
          }
        };
      };

      const readmeModel = makeMockModel('# Demo\n');
      const indexModel = makeMockModel('console.log("v1");\n');
      const keepModel = makeMockModel('export const k = 1;\n');
      const clearedDiags = [];
      let syncViewCalls = 0;
      let collapsedSecondary = false;
      const openedFiles = [];

      const primaryGroup = {
        id: 'primary',
        openTabs: ['index.js', 'README.md'],
        pinnedTabs: ['index.js'],
        activeFile: 'index.js',
        activeTab: 'index.js'
      };
      const secondaryGroup = {
        id: 'secondary',
        openTabs: ['index.js'],
        pinnedTabs: [],
        activeFile: 'index.js',
        activeTab: 'index.js'
      };

      const wb = Object.create(CodeLabWorkbench.prototype);
      wb.shell = shell;
      wb.options = { fetchImpl: mock.fetchImpl };
      wb.files = {
        'README.md': '# Demo\n',
        'index.js': 'console.log("v1");\n',
        'keep.js': 'export const k = 1;\n'
      };
      wb.folders = new Set();
      wb.models = new Map([
        ['README.md', readmeModel],
        ['index.js', indexModel],
        ['keep.js', keepModel]
      ]);
      wb.editorGroups = [primaryGroup, secondaryGroup];
      wb.activeTab = 'index.js';
      wb._dirtyFiles = new Set();
      wb._savedSnapshot = { ...wb.files };
      wb._compareSelectedFile = 'index.js';
      wb._scmRemoteNotice = null;
      wb._scmRemoteBusy = '';
      wb._getGitState = () => shell.gitState;
      wb.getGitHubToken = () => '';
      wb._getRemoteFetchImpl = () => mock.fetchImpl;
      wb._getSecondaryGroup = () => secondaryGroup;
      wb._collapseSecondaryGroup = () => {
        collapsedSecondary = true;
      };
      wb._clearDiagnosticsForPath = (rel) => clearedDiags.push(rel);
      wb._lintFile = () => {};
      wb._syncActiveFileToView = () => {
        syncViewCalls++;
      };
      wb._updateProblemsBadge = () => {};
      wb._renderFileLists = () => {};
      wb._renderScmSidebar = () => {};
      wb._updateStatusBar = () => {};
      wb._updateEditorGitGutter = () => {};
      wb._saveState = () => {};
      wb.openFile = (rel) => {
        openedFiles.push(rel);
        primaryGroup.activeFile = rel;
        wb.activeTab = rel;
      };

      // Remote updates background tab README.md and deletes active tab index.js
      const remoteSha2 = 'bbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbb';
      mock.refs.main = remoteSha2;
      const updatedReadme = '# Demo v2 from remote\n';
      mock.blobs['blob-readme-v2'] = {
        sha: 'blob-readme-v2',
        size: updatedReadme.length,
        encoding: 'base64',
        content: Buffer.from(updatedReadme, 'utf8').toString('base64')
      };
      mock.setCompare({
        ahead_by: 1,
        behind_by: 0,
        files: [
          { filename: 'README.md', status: 'modified', sha: 'blob-readme-v2' },
          { filename: 'index.js', status: 'removed' }
        ],
        commits: []
      });

      const res1 = await wb.pullGitHubChanges();
      assert.equal(res1.status, 'updated');
      // Non-active tab model updated
      assert.equal(readmeModel.getValue(), updatedReadme);
      assert.equal(readmeModel.setValueCalls, 1);
      // Deleted active tab model disposed, diagnostics cleared, removed from both groups, focus shifted
      assert.equal(indexModel.disposed, true);
      assert.equal(wb.models.has('index.js'), false);
      assert.ok(clearedDiags.includes('index.js'));
      assert.deepEqual(primaryGroup.openTabs, ['README.md']);
      assert.deepEqual(primaryGroup.pinnedTabs, []);
      assert.equal(primaryGroup.activeFile, 'README.md');
      assert.equal(wb.activeTab, 'README.md');
      assert.deepEqual(secondaryGroup.openTabs, []);
      assert.equal(collapsedSecondary, true);
      assert.equal(wb._compareSelectedFile, null);
      assert.equal(syncViewCalls, 1);

      // Now diverge on README.md with conflicting edits -> alert banner & model conflict markers
      vfs.writeFileSync('/workspace/README.md', '# Demo Local Conflict\n');
      wb.files['README.md'] = '# Demo Local Conflict\n';
      readmeModel.setValue('# Demo Local Conflict\n');
      await shell.execute('git add README.md');
      await shell.execute('git commit -m "Local README conflict"');

      const remoteSha3 = 'cccccccccccccccccccccccccccccccccccccccc';
      mock.refs.main = remoteSha3;
      const remoteReadmeConflict = '# Demo Remote Conflict\n';
      mock.blobs['blob-readme-v3'] = {
        sha: 'blob-readme-v3',
        size: remoteReadmeConflict.length,
        encoding: 'base64',
        content: Buffer.from(remoteReadmeConflict, 'utf8').toString('base64')
      };
      mock.setCompare({
        ahead_by: 1,
        behind_by: 0,
        files: [{ filename: 'README.md', status: 'modified', sha: 'blob-readme-v3' }],
        commits: []
      });

      const res2 = await wb.pullGitHubChanges();
      assert.equal(res2.status, 'conflict');
      assert.equal(wb._scmRemoteNotice.kind, 'error');
      assert.ok(wb._scmRemoteNotice.message.includes('README.md'));
      assert.ok(readmeModel.getValue().includes('<<<<<<< HEAD'));
      assert.ok(readmeModel.getValue().includes('>>>>>>> origin/main'));
    }
  );

  console.log(`\nGitHub remote workflow tests: ${passed} passed, ${failed} failed`);
  if (failed > 0) process.exit(1);
})();
