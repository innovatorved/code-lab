'use strict';

/**
 * ═══════════════════════════════════════════════════════════════════════════════
 * Bounded Concurrency Worker Pools & Batched Manifest Writes — Verification Suite
 *
 * Deterministic, offline (canned CDN with simulated 20 ms RTT). Verifies:
 *   1. preloadNpmPackages bounds both metadata and bundle fetches to <= 8
 *      concurrent workers and cuts 15-package cold latency well below 337.5 ms.
 *   2. PosixShell `npm install` with 30 transitive dependencies bounds active
 *      package workers to <= 8 and cuts latency well below 1319.5 ms.
 *   3. Multi-package `runInstallTranscript` writes `package.json` and
 *      `package-lock.json` exactly once and records all direct + transitive deps.
 *   4. Diamond dependency graphs fetch and write shared transitives once with
 *      no duplicate fetches or duplicate transcript lines.
 *   5. Offline fallbacks and manager-specific footers (`npm`, `pnpm`, `bun`)
 *      preserve exact output and stderr warning formatting.
 * ═══════════════════════════════════════════════════════════════════════════════
 */

const assert = require('node:assert/strict');
const { performance } = require('node:perf_hooks');

const runtime = require('./helpers/load').runtime;
const shellModule = require('./helpers/load').shell;
const { createVirtualFs } = runtime;

function delay(ms) {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

function makeShell(fetchImpl) {
  const vfs = createVirtualFs();
  const shell = shellModule.createPosixShell({
    vfs,
    fetchImpl,
    env: {
      PATH: '/bin:/usr/bin:/workspace/node_modules/.bin',
      HOME: '/workspace',
      PWD: '/workspace',
      SHELL: '/bin/sh'
    }
  });
  return { vfs, shell };
}

function createCannedCdn(packages, rttMs) {
  const metrics = {
    metaFetches: new Map(),
    fileFetches: new Map(),
    activePackages: new Set(),
    maxActivePackages: 0,
    activeMeta: 0,
    maxActiveMeta: 0,
    activeBundles: 0,
    maxActiveBundles: 0
  };

  async function fetchImpl(url) {
    const u = String(url);
    const prefix = 'https://cdn.jsdelivr.net/npm/';
    if (!u.startsWith(prefix)) {
      return {
        ok: false,
        status: 404,
        headers: { get: () => '' },
        text: async () => '',
        json: async () => ({})
      };
    }
    const rest = u.slice(prefix.length).split('?')[0];
    const slash = rest.indexOf('/');
    const pkgRef = slash === -1 ? rest : rest.slice(0, slash);
    const file = slash === -1 ? '' : rest.slice(slash + 1);
    const at = pkgRef.indexOf('@');
    const name = at === -1 ? pkgRef : pkgRef.slice(0, at);

    const isMeta = file === 'package.json';
    const isBundle = file === '';

    metrics.activePackages.add(name);
    if (metrics.activePackages.size > metrics.maxActivePackages) {
      metrics.maxActivePackages = metrics.activePackages.size;
    }

    if (isMeta) {
      metrics.activeMeta++;
      if (metrics.activeMeta > metrics.maxActiveMeta) metrics.maxActiveMeta = metrics.activeMeta;
      metrics.metaFetches.set(name, (metrics.metaFetches.get(name) || 0) + 1);
    } else if (isBundle) {
      metrics.activeBundles++;
      if (metrics.activeBundles > metrics.maxActiveBundles)
        metrics.maxActiveBundles = metrics.activeBundles;
    } else {
      metrics.fileFetches.set(
        `${name}/${file}`,
        (metrics.fileFetches.get(`${name}/${file}`) || 0) + 1
      );
    }

    try {
      if (rttMs > 0) await delay(rttMs);

      const pkg = packages[name];
      if (!pkg) {
        return {
          ok: false,
          status: 404,
          headers: { get: () => 'text/plain' },
          text: async () => 'not found',
          json: async () => ({})
        };
      }

      if (isMeta) {
        const body = JSON.stringify({
          name,
          version: pkg.version || '1.0.0',
          main: 'index.js',
          dependencies: pkg.dependencies || {}
        });
        return {
          ok: true,
          status: 200,
          headers: { get: () => 'application/json' },
          text: async () => body,
          json: async () => JSON.parse(body)
        };
      }

      if (isBundle || file === 'index.js') {
        const code = pkg.code || `module.exports = ${JSON.stringify(name)};\n`;
        return {
          ok: true,
          status: 200,
          headers: { get: () => 'application/javascript' },
          text: async () => code,
          json: async () => ({})
        };
      }

      return {
        ok: false,
        status: 404,
        headers: { get: () => 'text/plain' },
        text: async () => 'not found',
        json: async () => ({})
      };
    } finally {
      if (isMeta) metrics.activeMeta--;
      else if (isBundle) metrics.activeBundles--;
      metrics.activePackages.delete(name);
    }
  }

  return { fetchImpl, metrics };
}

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
  console.log('   Bounded Worker Pools & Batched Manifest Writes');
  console.log('════════════════════════════════════════════════════════════════════════════\n');

  await test('preloadNpmPackages: 15 cold packages at 20ms RTT bounds concurrency to 2..8 and beats 337.5ms baseline', async () => {
    const prevFetch = globalThis.fetch;
    const pkgs = {};
    const deps = {};
    for (let i = 1; i <= 15; i++) {
      const name = `cl-pool-pkg-${String(i).padStart(2, '0')}`;
      pkgs[name] = { version: '1.0.0', code: `module.exports = ${i};` };
      deps[name] = '^1.0.0';
    }
    const { fetchImpl, metrics } = createCannedCdn(pkgs, 20);
    const progressSeen = [];

    try {
      globalThis.fetch = fetchImpl;
      const t0 = performance.now();
      const loaded = await runtime.preloadNpmPackages(
        { 'package.json': JSON.stringify({ dependencies: deps }) },
        new Map(),
        (pkgName) => progressSeen.push(pkgName)
      );
      const elapsed = performance.now() - t0;

      assert.equal(Object.keys(loaded).length, 15, 'all 15 packages must be loaded');
      assert.equal(progressSeen.length, 15, 'onProgress must fire once per package');
      assert.ok(
        metrics.maxActiveBundles >= 2 && metrics.maxActiveBundles <= 8,
        `bundle_max_concurrent expected in [2, 8], got ${metrics.maxActiveBundles}`
      );
      assert.ok(
        metrics.maxActiveMeta >= 2 && metrics.maxActiveMeta <= 8,
        `meta_max_concurrent expected in [2, 8], got ${metrics.maxActiveMeta}`
      );
      assert.ok(
        elapsed < 280,
        `expected 15-package preload < 280ms (baseline 337.5ms), got ${elapsed.toFixed(1)}ms`
      );
    } finally {
      globalThis.fetch = prevFetch;
    }
  });

  await test('PosixShell npm install: 30 transitive deps at 20ms RTT bounds workers <= 8 and beats 1319.5ms baseline', async () => {
    const pkgs = {};
    const rootDeps = {};
    for (let i = 1; i <= 30; i++) {
      const name = `cl-trans-dep-${String(i).padStart(2, '0')}`;
      pkgs[name] = { version: '1.0.0' };
      rootDeps[name] = '^1.0.0';
    }
    pkgs['cl-trans-root'] = { version: '1.0.0', dependencies: rootDeps };

    const { fetchImpl, metrics } = createCannedCdn(pkgs, 20);
    const { vfs, shell } = makeShell(fetchImpl);

    const t0 = performance.now();
    const res = await shell.execute('npm install cl-trans-root');
    const elapsed = performance.now() - t0;

    assert.equal(res.exitCode, 0, res.stderr);
    assert.equal(res.stderr, '');
    assert.ok(
      metrics.maxActivePackages >= 2 && metrics.maxActivePackages <= 8,
      `active package workers expected in [2, 8], got ${metrics.maxActivePackages}`
    );
    assert.ok(
      elapsed < 800,
      `expected 30-dep install < 800ms (baseline 1319.5ms), got ${elapsed.toFixed(1)}ms`
    );

    const lock = JSON.parse(vfs.readFileSync('/workspace/package-lock.json', 'utf8'));
    assert.equal(lock.lockfileVersion, 3);
    assert.ok(lock.packages['node_modules/cl-trans-root'], 'root recorded in lockfile');
    for (let i = 1; i <= 30; i++) {
      const name = `cl-trans-dep-${String(i).padStart(2, '0')}`;
      assert.ok(lock.packages[`node_modules/${name}`], `${name} recorded in lockfile`);
      assert.ok(
        vfs.existsSync(`/workspace/node_modules/${name}/index.js`),
        `${name} installed in node_modules`
      );
    }
    assert.match(res.stdout, /added 31 package\(s\) in \d+ms/);
  });

  await test('runInstallTranscript: multi-package install writes package.json and package-lock.json exactly once', async () => {
    const pkgs = {
      'multi-a': { version: '1.2.0', dependencies: { 'multi-sub-a': '^1.0.0' } },
      'multi-sub-a': { version: '1.0.1' },
      'multi-b': { version: '2.0.0', dependencies: { 'multi-sub-b': '^1.0.0' } },
      'multi-sub-b': { version: '1.0.2' },
      'multi-c': { version: '3.1.0' }
    };
    const { fetchImpl } = createCannedCdn(pkgs, 5);
    const { vfs, shell } = makeShell(fetchImpl);

    let pkgJsonWrites = 0;
    let lockJsonWrites = 0;
    const origWriteFileSync = vfs.writeFileSync.bind(vfs);
    vfs.writeFileSync = function (filePath, data) {
      if (filePath === '/workspace/package.json') pkgJsonWrites++;
      if (filePath === '/workspace/package-lock.json') lockJsonWrites++;
      return origWriteFileSync(filePath, data);
    };

    const res = await shell.execute('npm install multi-a multi-b multi-c');
    assert.equal(res.exitCode, 0, res.stderr);
    assert.equal(pkgJsonWrites, 1, `expected 1 package.json write, got ${pkgJsonWrites}`);
    assert.equal(lockJsonWrites, 1, `expected 1 package-lock.json write, got ${lockJsonWrites}`);

    const pkgJson = JSON.parse(vfs.readFileSync('/workspace/package.json', 'utf8'));
    assert.equal(pkgJson.dependencies['multi-a'], '^1.2.0');
    assert.equal(pkgJson.dependencies['multi-b'], '^2.0.0');
    assert.equal(pkgJson.dependencies['multi-c'], '^3.1.0');

    const lockJson = JSON.parse(vfs.readFileSync('/workspace/package-lock.json', 'utf8'));
    assert.equal(lockJson.lockfileVersion, 3);
    for (const [name, version] of [
      ['multi-a', '1.2.0'],
      ['multi-sub-a', '1.0.1'],
      ['multi-b', '2.0.0'],
      ['multi-sub-b', '1.0.2'],
      ['multi-c', '3.1.0']
    ]) {
      assert.deepEqual(lockJson.packages[`node_modules/${name}`], {
        version,
        resolved: `https://cdn.jsdelivr.net/npm/${name}@${version}`
      });
    }
    assert.match(res.stdout, /^npm install v10\.2\.0\n\nResolving dependencies\.\.\.\n/);
    assert.match(res.stdout, /\nadded 5 package\(s\) in \d+ms\n$/);
  });

  await test('diamond graph: duplicate transitive dependency is fetched once with no duplicate writes', async () => {
    const pkgs = {
      'diamond-root': {
        version: '1.0.0',
        dependencies: { 'diamond-left': '^1.0.0', 'diamond-right': '^1.0.0' }
      },
      'diamond-left': { version: '1.0.0', dependencies: { 'diamond-shared': '^1.0.0' } },
      'diamond-right': { version: '1.0.0', dependencies: { 'diamond-shared': '^1.0.0' } },
      'diamond-shared': { version: '1.4.2' }
    };
    const { fetchImpl, metrics } = createCannedCdn(pkgs, 15);
    const { vfs, shell } = makeShell(fetchImpl);

    let sharedIndexWrites = 0;
    const origWriteFileSync = vfs.writeFileSync.bind(vfs);
    vfs.writeFileSync = function (filePath, data) {
      if (filePath === '/workspace/node_modules/diamond-shared/index.js') sharedIndexWrites++;
      return origWriteFileSync(filePath, data);
    };

    const res = await shell.execute('npm install diamond-root');
    assert.equal(res.exitCode, 0, res.stderr);
    assert.equal(
      metrics.metaFetches.get('diamond-shared'),
      1,
      'diamond-shared metadata fetched exactly once'
    );
    assert.equal(sharedIndexWrites, 1, 'diamond-shared/index.js written exactly once');
    const sharedLines = res.stdout.split('\n').filter((l) => l.includes('diamond-shared@1.4.2'));
    assert.equal(sharedLines.length, 1, 'diamond-shared emitted once in transcript');
  });

  await test('offline fallback & manager footers (npm, pnpm, bun) preserve exact formatting', async () => {
    const pkgs = {
      'ok-pkg': { version: '2.1.0' }
    };
    const { fetchImpl } = createCannedCdn(pkgs, 2);

    // npm with one valid + one missing package
    {
      const { vfs, shell } = makeShell(fetchImpl);
      const res = await shell.execute('npm install ok-pkg missing-pkg');
      assert.equal(res.exitCode, 0);
      assert.ok(res.stdout.includes('  + ok-pkg@2.1.0\n'), res.stdout);
      assert.ok(res.stdout.includes('  + missing-pkg@0.0.0 (offline fallback)\n'), res.stdout);
      assert.match(res.stdout, /\nadded 2 package\(s\) in \d+ms\n$/);
      assert.match(res.stderr, /^npm warn missing-pkg: /);
      assert.equal(
        vfs.readFileSync('/workspace/node_modules/missing-pkg/index.js', 'utf8'),
        'module.exports = {};\n'
      );
    }

    // pnpm footer + warning format
    {
      const { shell } = makeShell(fetchImpl);
      const res = await shell.execute('pnpm add missing-pkg');
      assert.equal(res.exitCode, 0);
      assert.match(res.stdout, /\nPackages: \+1\n\+\nDone in \d+ms using pnpm v9\.0\.0\n$/);
      assert.match(res.stderr, /^pnpm warn missing-pkg: /);
    }

    // bun footer + warning format
    {
      const { shell } = makeShell(fetchImpl);
      const res = await shell.execute('bun add missing-pkg');
      assert.equal(res.exitCode, 0);
      assert.match(res.stdout, /Saved lockfile\n\n1 package\(s\) installed \[\d+ms\]\n$/);
      assert.match(res.stderr, /^bun warn missing-pkg: /);
    }
  });

  console.log('\n════════════════════════════════════════════════════════════════════════════');
  console.log(`Bounded Worker Pools & Batched Manifest Writes: ${passed} passed, ${failed} failed`);
  console.log('════════════════════════════════════════════════════════════════════════════\n');

  if (failed > 0) {
    for (const f of failures) {
      console.error(`FAIL: ${f.name}\n`, f.err && f.err.stack ? f.err.stack : f.err);
    }
    process.exit(1);
  }
}

runSuite().catch((err) => {
  console.error(err);
  process.exit(1);
});
