#!/usr/bin/env node
'use strict';

/**
 * Shared Cloud IDE GitHub Routing & Workspace-First Hydration — Unit Test Suite
 *
 * Verifies:
 *   1. Route parsing & arbitrary subpath prefix extraction across root (`/`),
 *      `/cloud-ide`, `/code-lab`, and nested `/apps/code-lab`.
 *   2. `404.astro` fallback plan preserves `pathname + search + hash` in
 *      `sessionStorage` and preserves query parameters & hash when `sessionStorage`
 *      is unavailable.
 *   3. `validateFallbackTarget` & `restoreFallbackPath` reject absolute URLs,
 *      protocol-relative paths, backslash open redirects, and non-GitHub paths.
 *   4. `computeReplacedUrl` preserves dynamic subpath prefixes without hardcoding
 *      `/cloud-ide`, preserves non-snapshot hashes, and preserves non-GitHub
 *      subpath query routing (`/cloud-ide?repo=...`).
 *   5. `resolveGitHubRouteHydration` enforces workspace-first hydration when
 *      local files exist for `?workspace=` and falls back to cloning when missing.
 */

const assert = require('node:assert/strict');
const path = require('node:path');

const ROOT = path.resolve(__dirname, '..');
const CodeLab = require(path.join(ROOT, 'dist', 'code-lab.js'));
const ROUTING_MODULE_PATH = path.join(
  ROOT,
  'examples',
  'cloud-ide',
  'src',
  'lib',
  'github-routing.js'
);
const routing = require(ROUTING_MODULE_PATH);

let passed = 0;
let failed = 0;

async function test(name, fn) {
  try {
    await fn();
    passed++;
    console.log(`  ✓ ${name}`);
  } catch (err) {
    failed++;
    console.log(`  ✗ ${name}`);
    console.log(`    ${err && err.message ? err.message : err}`);
  }
}

async function run() {
  console.log('\n════════════════════════════════════════════════════════════════════════════');
  console.log('   Cloud IDE Shared GitHub Routing & Workspace-First Hydration');
  console.log('════════════════════════════════════════════════════════════════════════════\n');

  await test('parseGitHubRoutePath parses root, /cloud-ide, /code-lab, and nested subpaths', () => {
    const cases = [
      {
        input: '/github/owner/repo',
        basePrefix: '',
        canonicalPath: '/github/owner/repo',
        targetRepo: 'owner/repo'
      },
      {
        input: '/github.com/owner/repo/tree/main/src',
        basePrefix: '',
        canonicalPath: '/github/owner/repo/tree/main/src',
        targetRepo: 'https://github.com/owner/repo/tree/main/src'
      },
      {
        input: '/cloud-ide/github/owner/repo',
        basePrefix: '/cloud-ide',
        canonicalPath: '/cloud-ide/github/owner/repo',
        targetRepo: 'owner/repo'
      },
      {
        input: '/code-lab/github/owner/repo/blob/dev/README.md',
        basePrefix: '/code-lab',
        canonicalPath: '/code-lab/github/owner/repo/blob/dev/README.md',
        targetRepo: 'https://github.com/owner/repo/blob/dev/README.md'
      },
      {
        input: '/apps/demo/code-lab/github.com/owner/repo/pull/42',
        basePrefix: '/apps/demo/code-lab',
        canonicalPath: '/apps/demo/code-lab/github/owner/repo/pull/42',
        targetRepo: 'https://github.com/owner/repo/pull/42'
      }
    ];

    for (const c of cases) {
      const parsed = routing.parseGitHubRoutePath(c.input, CodeLab.parseGitHubRepoUrl);
      assert.equal(parsed.isGitHubRoute, true, `${c.input}: isGitHubRoute`);
      assert.equal(parsed.valid, true, `${c.input}: valid`);
      assert.equal(parsed.basePrefix, c.basePrefix, `${c.input}: basePrefix`);
      assert.equal(parsed.canonicalPath, c.canonicalPath, `${c.input}: canonicalPath`);
      assert.equal(parsed.targetRepo, c.targetRepo, `${c.input}: targetRepo`);
    }

    // Non-GitHub routes
    assert.equal(routing.parseGitHubRoutePath('/code-lab/').isGitHubRoute, false);
    assert.equal(routing.parseGitHubRoutePath('/my-github/owner/repo').isGitHubRoute, false);

    // Malformed GitHub routes still detect basePrefix
    const invalid = routing.parseGitHubRoutePath('/code-lab/github/only-owner');
    assert.equal(invalid.isGitHubRoute, true);
    assert.equal(invalid.valid, false);
    assert.equal(invalid.basePrefix, '/code-lab');
    assert.equal(invalid.rawTail, 'only-owner');
  });

  await test('build404FallbackPlan preserves pathname, search, and hash with and without sessionStorage', () => {
    const planRoot = routing.build404FallbackPlan({
      pathname: '/github/owner/repo',
      search: '?workspace=repo-owner-repo-m1abc',
      hash: '#L10'
    });
    assert.equal(planRoot.matched, true);
    assert.equal(planRoot.basePrefix, '');
    assert.equal(planRoot.rootUrl, '/');
    assert.equal(planRoot.fallbackValue, '/github/owner/repo?workspace=repo-owner-repo-m1abc#L10');
    assert.equal(
      planRoot.noStorageRedirectUrl,
      '/?workspace=repo-owner-repo-m1abc&repo=https%3A%2F%2Fgithub.com%2Fowner%2Frepo#L10'
    );

    const planSubpath = routing.build404FallbackPlan({
      pathname: '/code-lab/github/owner/repo',
      search: '?workspace=repo-owner-repo-m1abc&tab=editor',
      hash: '#L10'
    });
    assert.equal(planSubpath.matched, true);
    assert.equal(planSubpath.basePrefix, '/code-lab');
    assert.equal(planSubpath.rootUrl, '/code-lab/');
    assert.equal(
      planSubpath.fallbackValue,
      '/code-lab/github/owner/repo?workspace=repo-owner-repo-m1abc&tab=editor#L10'
    );
    assert.equal(
      planSubpath.noStorageRedirectUrl,
      '/code-lab/?workspace=repo-owner-repo-m1abc&tab=editor&repo=https%3A%2F%2Fgithub.com%2Fowner%2Frepo#L10'
    );

    const planEmptyTail = routing.build404FallbackPlan({
      pathname: '/cloud-ide/github/',
      search: '?workspace=ws-1',
      hash: '#top'
    });
    assert.equal(planEmptyTail.matched, true);
    assert.equal(planEmptyTail.rootUrl, '/cloud-ide/');
    assert.equal(planEmptyTail.noStorageRedirectUrl, '/cloud-ide/?workspace=ws-1#top');

    const nonMatch = routing.build404FallbackPlan({
      pathname: '/code-lab/unknown',
      search: '',
      hash: ''
    });
    assert.equal(nonMatch.matched, false);
  });

  await test('validateFallbackTarget and restoreFallbackPath preserve valid routes and reject unsafe targets', () => {
    const validTargets = [
      '/github/owner/repo?workspace=repo-owner-repo-m1abc#L10',
      '/cloud-ide/github/owner/repo?workspace=repo-owner-repo-m1abc',
      '/code-lab/github/owner/repo?workspace=repo-owner-repo-m1abc#L10',
      '/apps/code-lab/github.com/owner/repo/tree/main/src#L5'
    ];
    for (const target of validTargets) {
      const result = routing.validateFallbackTarget(target);
      assert.equal(result.valid, true, `Expected valid target: ${target}`);
      assert.equal(result.fullPath, target);
    }

    const unsafeTargets = [
      'https://evil.example/github/owner/repo',
      'http://evil.example/github/owner/repo',
      '//evil.example/github/owner/repo',
      '///evil.example/github/owner/repo',
      '/\\evil.example/github/owner/repo',
      'javascript:alert(1)//github/owner/repo',
      'github/owner/repo',
      '/code-lab/not-a-github-route',
      '/github/owner/repo\r\nLocation: https://evil.example'
    ];
    for (const target of unsafeTargets) {
      const result = routing.validateFallbackTarget(target);
      assert.equal(result.valid, false, `Expected unsafe target to be rejected: ${target}`);
    }

    // restoreFallbackPath consumes storage and calls replaceState for valid targets
    const store = new Map([
      [
        routing.FALLBACK_STORAGE_KEY,
        '/code-lab/github/owner/repo?workspace=repo-owner-repo-m1abc#L10'
      ]
    ]);
    const replaced = [];
    const mockStorage = {
      getItem: (k) => (store.has(k) ? store.get(k) : null),
      removeItem: (k) => store.delete(k)
    };
    const mockHistory = {
      replaceState: (_state, _title, url) => replaced.push(url)
    };
    const restored = routing.restoreFallbackPath(mockStorage, mockHistory);
    assert.ok(restored && restored.valid);
    assert.equal(store.has(routing.FALLBACK_STORAGE_KEY), false);
    assert.deepEqual(replaced, ['/code-lab/github/owner/repo?workspace=repo-owner-repo-m1abc#L10']);

    // Unsafe target is removed from storage and never passed to replaceState
    store.set(routing.FALLBACK_STORAGE_KEY, '//evil.example/github/owner/repo');
    replaced.length = 0;
    const rejected = routing.restoreFallbackPath(mockStorage, mockHistory);
    assert.equal(rejected, null);
    assert.equal(store.has(routing.FALLBACK_STORAGE_KEY), false);
    assert.deepEqual(replaced, []);
  });

  await test('computeReplacedUrl preserves dynamic subpath prefixes and non-snapshot hashes', () => {
    // Root GitHub route keeps ?workspace= and #L10
    assert.equal(
      routing.computeReplacedUrl(
        'https://example.com/github/owner/repo?workspace=old#L10',
        { repo: 'owner/repo', workspace: 'repo-owner-repo-m1abc' },
        CodeLab.parseGitHubRepoUrl
      ),
      'https://example.com/github/owner/repo?workspace=repo-owner-repo-m1abc#L10'
    );

    // Custom /code-lab subpath preserves /code-lab prefix and hash
    assert.equal(
      routing.computeReplacedUrl(
        'https://example.github.io/code-lab/github/owner/repo?workspace=repo-owner-repo-m1abc#L10',
        { repo: 'owner/repo', workspace: 'repo-owner-repo-m1abc' },
        CodeLab.parseGitHubRepoUrl
      ),
      'https://example.github.io/code-lab/github/owner/repo?workspace=repo-owner-repo-m1abc#L10'
    );

    // Clearing repo from /code-lab/github/owner/repo returns to /code-lab/?demo=react
    assert.equal(
      routing.computeReplacedUrl(
        'https://example.github.io/code-lab/github/owner/repo?workspace=repo-owner-repo-m1abc',
        { demo: 'react' },
        CodeLab.parseGitHubRepoUrl
      ),
      'https://example.github.io/code-lab/?demo=react'
    );

    // Clearing repo from /cloud-ide/github/owner/repo returns to /cloud-ide/?demo=sql
    assert.equal(
      routing.computeReplacedUrl(
        'https://example.com/cloud-ide/github/owner/repo',
        { demo: 'sql' },
        CodeLab.parseGitHubRepoUrl
      ),
      'https://example.com/cloud-ide/?demo=sql'
    );

    // Non-GitHub /cloud-ide subpath preserves ?repo= query param behavior
    assert.equal(
      routing.computeReplacedUrl(
        'https://example.com/cloud-ide?demo=sql',
        { repo: 'mdn/todo-react', workspace: 'repo-mdn-todo-react' },
        CodeLab.parseGitHubRepoUrl
      ),
      'https://example.com/cloud-ide?repo=mdn%2Ftodo-react&workspace=repo-mdn-todo-react'
    );

    // Snapshot hashes are cleared when navigating away
    assert.equal(
      routing.computeReplacedUrl(
        'https://example.com/github/owner/repo#codelab=abc123',
        { repo: 'owner/repo', workspace: 'repo-owner-repo' },
        CodeLab.parseGitHubRepoUrl
      ),
      'https://example.com/github/owner/repo?workspace=repo-owner-repo'
    );
  });

  await test('resolveGitHubRouteHydration prioritizes saved isolated workspaces and falls back to clone when missing', () => {
    for (const prefix of ['', '/cloud-ide', '/code-lab']) {
      const ghRoute = routing.parseGitHubRoutePath(
        `${prefix}/github/owner/repo`,
        CodeLab.parseGitHubRepoUrl
      );

      // Saved isolated workspace -> hydrate-workspace with repo context
      const hydratePlan = routing.resolveGitHubRouteHydration({
        githubRoute: ghRoute,
        urlWorkspace: 'repo-owner-repo-m1abc',
        urlRepo: null,
        hasSavedWorkspace: true
      });
      assert.equal(hydratePlan.action, 'hydrate-workspace');
      assert.equal(hydratePlan.workspaceId, 'repo-owner-repo-m1abc');
      assert.equal(hydratePlan.targetRepo, 'owner/repo');
      assert.equal(hydratePlan.basePrefix, prefix);

      // Unknown / unsaved workspace ID -> clone-repo fallback
      const missingPlan = routing.resolveGitHubRouteHydration({
        githubRoute: ghRoute,
        urlWorkspace: 'repo-owner-repo-missing',
        urlRepo: null,
        hasSavedWorkspace: false
      });
      assert.equal(missingPlan.action, 'clone-repo');
      assert.equal(missingPlan.targetRepo, 'owner/repo');
      assert.equal(missingPlan.basePrefix, prefix);

      // No workspace ID -> clone-repo
      const defaultPlan = routing.resolveGitHubRouteHydration({
        githubRoute: ghRoute,
        urlWorkspace: null,
        urlRepo: null,
        hasSavedWorkspace: false
      });
      assert.equal(defaultPlan.action, 'clone-repo');
      assert.equal(defaultPlan.targetRepo, 'owner/repo');
    }

    // Invalid GitHub route -> invalid-github-route
    const invalidRoute = routing.parseGitHubRoutePath('/code-lab/github/only-owner');
    const invalidPlan = routing.resolveGitHubRouteHydration({
      githubRoute: invalidRoute,
      urlWorkspace: 'repo-owner-repo-m1abc',
      urlRepo: null,
      hasSavedWorkspace: true
    });
    assert.equal(invalidPlan.action, 'invalid-github-route');

    // No-sessionStorage 404 fallback (?workspace=...&repo=...) -> hydrate if saved, else clone
    const querySaved = routing.resolveGitHubRouteHydration({
      githubRoute: null,
      urlWorkspace: 'repo-owner-repo-m1abc',
      urlRepo: 'https://github.com/owner/repo',
      hasSavedWorkspace: true
    });
    assert.equal(querySaved.action, 'hydrate-workspace');
    assert.equal(querySaved.workspaceId, 'repo-owner-repo-m1abc');
    assert.equal(querySaved.targetRepo, 'https://github.com/owner/repo');

    const queryMissing = routing.resolveGitHubRouteHydration({
      githubRoute: null,
      urlWorkspace: 'repo-owner-repo-missing',
      urlRepo: 'https://github.com/owner/repo',
      hasSavedWorkspace: false
    });
    assert.equal(queryMissing.action, 'clone-repo');
    assert.equal(queryMissing.targetRepo, 'https://github.com/owner/repo');
  });

  console.log(`\nResults: ${passed} passed, ${failed} failed\n`);
  if (failed > 0) process.exit(1);
}

run().catch((err) => {
  console.error(err);
  process.exit(1);
});
