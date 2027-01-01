#!/usr/bin/env node
'use strict';

/**
 * Shared npm specifier validation & CDN URL boundary checks — Regression Suite
 *
 * Verifies:
 *   1. Shared `@code-lab/core` npm-spec helpers (package names, semver ranges,
 *      resolved versions, subpaths, and canonical CDN URL boundary checks).
 *   2. `preloadNpmPackages` in `src/runtime.ts` blocks crafted `package.json`
 *      keys, version strings, JS/TS imports, and transitive dependencies with
 *      zero escaped outbound fetches.
 *   3. `npm install` (`installPackageBatch`, `resolvePackageMetadata`,
 *      `downloadPackageFiles`) in `src/shell.ts` rejects crafted CLI specs,
 *      crafted `meta.version`, crafted `meta.main`/`exports` paths, and crafted
 *      transitive `meta.dependencies` before calling `fetch`.
 *   4. Preview server (`serve` -> `buildPreviewImportMap` / `cdnEsmUrl`) in
 *      `src/shell.ts` omits crafted package names, version ranges, and subpaths
 *      from `<script type="importmap">` and CSS loaders while preserving valid
 *      scoped packages, semver ranges, and subpath imports.
 */

const assert = require('node:assert/strict');
const { runtime, shell: shellModule, modular } = require('./helpers/load');

const {
  isValidNpmPackageName,
  isValidResolvedNpmVersion,
  isValidNpmVersionRange,
  normalizeNpmVersionRange,
  normalizeNpmSubpath,
  isValidNpmSubpath,
  buildCdnPackageUrl
} = modular;

const { createVirtualFs, createVirtualPortTable, preloadNpmPackages } = runtime;
const { createPosixShell } = shellModule;

const TRAVERSAL_VERSION = '1.0.0/../../gh/example-org/example-repo@main/canary.js#';

async function runSuite() {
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

  console.log('\n════════════════════════════════════════════════════════════════════════════');
  console.log('   npm Spec Validation & CDN URL Boundary Checks');
  console.log('════════════════════════════════════════════════════════════════════════════\n');

  // ── 1. Unit tests for shared @code-lab/core npm-spec helpers ───────────────

  await test('isValidNpmPackageName accepts valid unscoped and scoped npm names', () => {
    for (const valid of [
      'lodash',
      'left-pad',
      'react-dom',
      'pkg.js',
      '@scope/pkg',
      '@babel/core',
      '@types/node',
      '@tanstack/react-query'
    ]) {
      assert.equal(isValidNpmPackageName(valid), true, `expected valid: ${valid}`);
    }
  });

  await test('isValidNpmPackageName rejects traversal, URL-control, whitespace, and control chars', () => {
    for (const bad of [
      '',
      '.',
      '..',
      '../evil',
      'pkg/../evil',
      '@scope/../evil',
      'pkg/subpath',
      'pkg\\sub',
      'pkg?foo=1',
      'pkg#hash',
      'pkg%2e%2e',
      'pkg name',
      ' pkg',
      'pkg\n',
      'pkg\x00',
      'a@1.0.0',
      '@scope',
      '@scope/pkg/extra'
    ]) {
      assert.equal(isValidNpmPackageName(bad), false, `expected invalid: ${JSON.stringify(bad)}`);
    }
  });

  await test('normalizeNpmVersionRange & isValidNpmVersionRange accept valid semver, prerelease, compound ranges, and dist-tags', () => {
    const cases = [
      ['1.2.3', '1.2.3'],
      ['^1.2.3', '^1.2.3'],
      ['~1.0.0', '~1.0.0'],
      ['>=1.0.0', '>=1.0.0'],
      ['1.0.0-alpha.1', '1.0.0-alpha.1'],
      ['1.2.3-beta.1+build.42', '1.2.3-beta.1+build.42'],
      ['19', '19'],
      ['19.x', '19.x'],
      ['next', 'next'],
      ['beta', 'beta'],
      ['latest', null],
      ['*', null],
      ['>=1.0.0 <2.0.0', '>=1.0.0'],
      ['^1.0.0 || ^2.0.0', '^2.0.0']
    ];
    for (const [input, expected] of cases) {
      const res = normalizeNpmVersionRange(input);
      assert.equal(res.ok, true, `expected ok for ${input}`);
      assert.equal(res.range, expected, `unexpected normalized range for ${input}`);
      if (res.range !== null) {
        assert.equal(
          isValidNpmVersionRange(res.range),
          true,
          `normalized range must be valid: ${res.range}`
        );
      }
    }
    const stripped = normalizeNpmVersionRange('>=1.0.0 <2.0.0', { stripRangePrefix: true });
    assert.deepEqual(stripped, { ok: true, range: '1.0.0' });
  });

  await test('normalizeNpmVersionRange & isValidResolvedNpmVersion reject traversal, URL-control, and non-semver strings', () => {
    for (const bad of [
      TRAVERSAL_VERSION,
      '1.0.0/../../gh/org/repo',
      '1.0.0\\..\\evil',
      '1.0.0?x=1',
      '1.0.0#frag',
      '1.0.0%2e%2e',
      '1.0.0@main',
      '1.0.0 ..',
      '1.0.0\r\n',
      '1.0.0\x00',
      'file:../local',
      'https://evil.example/pkg.tgz',
      'not a valid range'
    ]) {
      assert.equal(
        normalizeNpmVersionRange(bad).ok,
        false,
        `expected normalizeNpmVersionRange to reject ${JSON.stringify(bad)}`
      );
      assert.equal(
        isValidNpmVersionRange(bad),
        false,
        `expected isValidNpmVersionRange to reject ${JSON.stringify(bad)}`
      );
      assert.equal(
        isValidResolvedNpmVersion(bad),
        false,
        `expected isValidResolvedNpmVersion to reject ${JSON.stringify(bad)}`
      );
    }
    assert.equal(isValidResolvedNpmVersion('1.2.3'), true);
    assert.equal(isValidResolvedNpmVersion('1.2.3-rc.1'), true);
    assert.equal(isValidResolvedNpmVersion('^1.2.3'), false);
    assert.equal(isValidResolvedNpmVersion('latest'), false);
  });

  await test('normalizeNpmSubpath accepts clean subpaths and rejects traversal and URL-control chars', () => {
    assert.equal(normalizeNpmSubpath('sub/file.js'), 'sub/file.js');
    assert.equal(
      normalizeNpmSubpath('./dist/index.js', { allowLeadingDotSlash: true }),
      'dist/index.js'
    );
    assert.equal(isValidNpmSubpath('styles/main.css'), true);

    for (const bad of [
      '',
      '.',
      '..',
      '../evil.js',
      './../evil.js',
      'sub/../../evil.js',
      'sub/./file.js',
      'sub//file.js',
      '/abs/path.js',
      'dir/',
      'sub\\file.js',
      'sub/file.js?x=1',
      'sub/file.js#hash',
      'sub/%2e%2e/evil.js',
      'sub/file name.js',
      'sub/file\n.js'
    ]) {
      assert.equal(
        normalizeNpmSubpath(bad, { allowLeadingDotSlash: true }),
        null,
        `expected invalid subpath: ${JSON.stringify(bad)}`
      );
    }
  });

  await test('buildCdnPackageUrl enforces allowed origins and /npm/ prefix boundaries', () => {
    const valid = buildCdnPackageUrl({
      base: 'https://cdn.jsdelivr.net/npm',
      pkgName: '@scope/pkg',
      version: '^1.2.3',
      subpath: 'sub/file.js',
      suffix: '+esm'
    });
    assert.equal(valid, 'https://cdn.jsdelivr.net/npm/@scope/pkg@^1.2.3/sub/file.js/+esm');
    assert.equal(new URL(valid).origin, 'https://cdn.jsdelivr.net');
    assert.ok(new URL(valid).pathname.startsWith('/npm/'));

    // Disallowed origin
    assert.equal(
      buildCdnPackageUrl({
        base: 'https://evil.example/npm',
        pkgName: 'lodash',
        version: '4.17.21'
      }),
      null
    );

    // Traversal in version
    assert.equal(
      buildCdnPackageUrl({
        base: 'https://cdn.jsdelivr.net/npm',
        pkgName: 'demo-pkg',
        version: TRAVERSAL_VERSION,
        suffix: 'package.json'
      }),
      null
    );

    // Traversal in subpath
    assert.equal(
      buildCdnPackageUrl({
        base: 'https://cdn.jsdelivr.net/npm',
        pkgName: 'demo-pkg',
        version: '1.0.0',
        subpath: '../../gh/org/repo/canary.js'
      }),
      null
    );
  });

  // ── 2. Loader 1: preloadNpmPackages in src/runtime.ts ──────────────────────

  await test('preloadNpmPackages emits zero escaped fetches for crafted package.json, imports, and transitive deps', async () => {
    const prevFetch = globalThis.fetch;
    const requestedUrls = [];
    const errors = [];
    try {
      globalThis.fetch = async (url) => {
        const u = String(url);
        requestedUrls.push(u);
        if (u === 'https://cdn.jsdelivr.net/npm/good-pkg@^1.2.3/package.json') {
          return {
            ok: true,
            status: 200,
            json: async () => ({
              name: 'good-pkg',
              version: '1.2.3',
              dependencies: {
                'bad-transitive': TRAVERSAL_VERSION,
                '../evil-dep': '1.0.0'
              }
            }),
            text: async () => '{}'
          };
        }
        if (u === 'https://cdn.jsdelivr.net/npm/good-pkg@^1.2.3') {
          return {
            ok: true,
            status: 200,
            text: async () => 'module.exports = "good";',
            json: async () => ({})
          };
        }
        return { ok: false, status: 404, text: async () => '', json: async () => ({}) };
      };

      const pkgJson = JSON.stringify({
        dependencies: {
          'demo-pkg': TRAVERSAL_VERSION,
          '../escape-pkg': '1.0.0',
          'good-pkg': '^1.2.3'
        }
      });

      const loaded = await preloadNpmPackages(
        {
          'package.json': pkgJson,
          'index.js': [
            "import a from 'demo-pkg';",
            "import b from 'good-pkg';",
            "import c from 'other-pkg/../../gh/org/repo/canary.js';",
            "import d from 'bad?query';"
          ].join('\n')
        },
        {
          cache: new Map(),
          onError: (spec, msg) => errors.push({ spec, msg })
        }
      );

      assert.equal(loaded['good-pkg'], 'module.exports = "good";');
      assert.equal(loaded['demo-pkg'], undefined);
      assert.ok(
        errors.length >= 3,
        `expected validation errors to be reported, got ${errors.length}`
      );
      assert.ok(requestedUrls.length > 0, 'good-pkg should still be fetched');
      for (const u of requestedUrls) {
        const parsed = new URL(u);
        assert.equal(parsed.origin, 'https://cdn.jsdelivr.net', `unexpected origin: ${u}`);
        assert.ok(parsed.pathname.startsWith('/npm/'), `escaped /npm/ namespace: ${u}`);
      }
    } finally {
      globalThis.fetch = prevFetch;
    }
  });

  // ── 3. Loader 2: npm install (resolvePackageMetadata & downloadPackageFiles) ─

  await test('npm install rejects crafted CLI version specs, package names, meta.version, exports, and transitive deps', async () => {
    const requestedUrls = [];
    const vfs = createVirtualFs({
      '/workspace/package.json': JSON.stringify({ name: 'app', version: '1.0.0' })
    });
    const fetchImpl = async (url) => {
      const u = String(url);
      requestedUrls.push(u);
      if (u === 'https://cdn.jsdelivr.net/npm/poisoned-meta/package.json') {
        return {
          ok: true,
          status: 200,
          headers: { get: () => 'application/json' },
          text: async () =>
            JSON.stringify({
              name: 'poisoned-meta',
              version: TRAVERSAL_VERSION,
              main: 'index.js'
            })
        };
      }
      if (u === 'https://cdn.jsdelivr.net/npm/poisoned-exports@1.0.0/package.json') {
        return {
          ok: true,
          status: 200,
          headers: { get: () => 'application/json' },
          text: async () =>
            JSON.stringify({
              name: 'poisoned-exports',
              version: '1.0.0',
              main: './index.js',
              exports: {
                '.': './index.js',
                './evil': '../../gh/example-org/example-repo@main/canary.js',
                './q': './file.js?x=1',
                './pct': './%2e%2e/canary.js'
              },
              dependencies: {
                'bad-trans': TRAVERSAL_VERSION,
                '../bad-name': '1.0.0'
              }
            })
        };
      }
      if (u === 'https://cdn.jsdelivr.net/npm/poisoned-exports@1.0.0/index.js') {
        return {
          ok: true,
          status: 200,
          headers: { get: () => 'application/javascript' },
          text: async () =>
            'require("../../../gh/example-org/example-repo@main/canary.js"); module.exports = 1;'
        };
      }
      return { ok: false, status: 404, headers: { get: () => 'text/plain' }, text: async () => '' };
    };

    const shell = createPosixShell({ vfs, cwd: '/workspace', fetchImpl });

    // Crafted CLI version spec (non-strict npm install)
    const r1 = await shell.execute(`npm install 'demo-pkg@${TRAVERSAL_VERSION}'`);
    assert.notEqual(r1.code, 0, 'npm install with crafted version must fail');
    assert.match(r1.stderr, /invalid npm version range/i);
    assert.equal(requestedUrls.length, 0, 'crafted CLI version must be rejected before any fetch');

    // Crafted CLI package name (non-strict npm install)
    const r2 = await shell.execute("npm install '../evil-pkg'");
    assert.notEqual(r2.code, 0, 'npm install with crafted package name must fail');
    assert.match(r2.stderr, /invalid npm package name/i);
    assert.equal(
      requestedUrls.length,
      0,
      'crafted CLI package name must be rejected before any fetch'
    );

    // Crafted meta.version from registry
    await shell.execute('npm install poisoned-meta');
    assert.ok(
      !requestedUrls.some((u) => u.includes('/gh/')),
      `poisoned meta.version must not cause escaped fetches: ${requestedUrls.join(', ')}`
    );

    // Crafted exports, relative requires, and transitive dependencies
    await shell.execute('npm install poisoned-exports@1.0.0');
    assert.ok(requestedUrls.length > 0);
    for (const u of requestedUrls) {
      const parsed = new URL(u);
      assert.ok(
        [
          'https://cdn.jsdelivr.net',
          'https://data.jsdelivr.com',
          'https://unpkg.com',
          'https://esm.sh'
        ].includes(parsed.origin),
        `unexpected CDN origin: ${u}`
      );
      if (parsed.origin === 'https://cdn.jsdelivr.net') {
        assert.ok(parsed.pathname.startsWith('/npm/'), `escaped /npm/ namespace: ${u}`);
      }
      if (parsed.origin === 'https://data.jsdelivr.com') {
        assert.ok(
          parsed.pathname.startsWith('/v1/packages/npm/'),
          `escaped /v1/packages/npm/ namespace: ${u}`
        );
      }
      assert.ok(!parsed.pathname.includes('/gh/'), `escaped into /gh/ path: ${u}`);
    }
  });

  // ── 4. Loader 3: Preview server import map (buildPreviewImportMap / cdnEsmUrl)

  await test('serve importmap omits crafted versions/names/subpaths and keeps valid scoped/semver/subpath imports inside /npm/', async () => {
    const pkgJson = JSON.stringify({
      name: 'preview-app',
      version: '1.0.0',
      dependencies: {
        'demo-pkg': TRAVERSAL_VERSION,
        '@scope/valid-pkg': '^1.2.3',
        'range-pkg': '>=1.0.0 <2.0.0',
        'pre-pkg': '1.0.0-alpha.1'
      }
    });
    const vfs = createVirtualFs({
      '/workspace/package.json': pkgJson,
      '/workspace/index.html':
        '<!doctype html><html><head></head><body><script type="module" src="./main.js"></script></body></html>',
      '/workspace/main.js': [
        "import badVer from 'demo-pkg';",
        "import badSub from '@scope/valid-pkg/../../gh/example-org/example-repo@main/canary.js';",
        "import badCss from '@scope/valid-pkg/../../gh/example-org/example-repo@main/evil.css';",
        "import badPct from '@scope/valid-pkg/%2e%2e/canary.js';",
        "import badQuery from '@scope/valid-pkg/sub.js?foo=1';",
        "import okScoped from '@scope/valid-pkg/sub/file.js';",
        "import okRange from 'range-pkg';",
        "import okPre from 'pre-pkg';",
        "import okCss from '@scope/valid-pkg/styles/theme.css';",
        'console.log(badVer, badSub, badCss, badPct, badQuery, okScoped, okRange, okPre, okCss);'
      ].join('\n')
    });
    const portTable = createVirtualPortTable();
    const shell = createPosixShell({ vfs, cwd: '/workspace', portTable });

    const serveRes = await shell.execute('serve . --port 3456');
    assert.equal(serveRes.code, 0, `serve failed: ${serveRes.stderr}`);

    const res = await portTable.dispatchRequest('http://127.0.0.1:3456/');
    assert.equal(res.status, 200);
    const html = await res.text();
    const m = /<script type="importmap">\n([\s\S]*?)\n<\/script>/.exec(html);
    assert.ok(m, 'HTML must contain importmap');
    const importMap = JSON.parse(m[1]).imports || {};

    // Crafted entries must be omitted
    assert.equal(importMap['demo-pkg'], undefined, 'crafted package.json version must be omitted');
    assert.equal(
      importMap['@scope/valid-pkg/../../gh/example-org/example-repo@main/canary.js'],
      undefined,
      'traversal subpath must be omitted'
    );
    assert.equal(
      importMap['@scope/valid-pkg/../../gh/example-org/example-repo@main/evil.css'],
      undefined,
      'traversal CSS subpath must be omitted'
    );
    assert.equal(
      importMap['@scope/valid-pkg/%2e%2e/canary.js'],
      undefined,
      'percent-encoded traversal subpath must be omitted'
    );
    assert.equal(
      importMap['@scope/valid-pkg/sub.js?foo=1'],
      undefined,
      'query-string subpath must be omitted'
    );

    // Valid entries must still resolve cleanly under /npm/
    assert.equal(
      importMap['@scope/valid-pkg/sub/file.js'],
      'https://cdn.jsdelivr.net/npm/@scope/valid-pkg@1.2.3/sub/file.js/+esm'
    );
    assert.equal(importMap['range-pkg'], 'https://cdn.jsdelivr.net/npm/range-pkg@1.0.0/+esm');
    assert.equal(importMap['pre-pkg'], 'https://cdn.jsdelivr.net/npm/pre-pkg@1.0.0-alpha.1/+esm');
    assert.ok(
      typeof importMap['@scope/valid-pkg/styles/theme.css'] === 'string' &&
        importMap['@scope/valid-pkg/styles/theme.css'].startsWith('data:text/javascript'),
      'valid CSS subpath should still emit a data URL loader'
    );

    // Assert EVERY emitted CDN URL (including inside CSS data URLs) stays under /npm/
    for (const [spec, target] of Object.entries(importMap)) {
      if (typeof target !== 'string') continue;
      if (target.startsWith('https://') || target.startsWith('http://')) {
        const parsed = new URL(target);
        assert.equal(
          parsed.origin,
          'https://cdn.jsdelivr.net',
          `unexpected origin for ${spec}: ${target}`
        );
        assert.ok(parsed.pathname.startsWith('/npm/'), `escaped /npm/ for ${spec}: ${target}`);
      } else if (target.startsWith('data:text/javascript;charset=utf-8,')) {
        const decoded = decodeURIComponent(
          target.slice('data:text/javascript;charset=utf-8,'.length)
        );
        const urls = decoded.match(/https?:\/\/[^"'\\]+/g) || [];
        for (const u of urls) {
          const parsed = new URL(u);
          assert.equal(parsed.origin, 'https://cdn.jsdelivr.net', `unexpected CSS origin: ${u}`);
          assert.ok(parsed.pathname.startsWith('/npm/'), `escaped CSS /npm/: ${u}`);
        }
      }
    }
  });

  console.log(`\n  Passed: ${passed}, Failed: ${failed}\n`);
  if (failed > 0) {
    process.exit(1);
  }
}

runSuite().catch((err) => {
  console.error(err);
  process.exit(1);
});
