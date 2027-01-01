#!/usr/bin/env node
'use strict';

/**
 * ═══════════════════════════════════════════════════════════════════════════════
 * CDN File Manifest Resolution & Bounded Fetch Pool — Regression Suite
 *
 * Deterministic and fully offline. Verifies:
 *   1. jsDelivr flat manifest resolves entry (`index.js`) and 100 extensionless
 *      relative imports with 0 HTTP 404 requests.
 *   2. unpkg nested `?meta` manifest resolves nested files, ignores directory
 *      entries, and sends 0 HTTP 404 requests.
 *   3. 8 concurrent 20-import packages stay bounded at or below the global
 *      semaphore cap (<= 6 simultaneous in-flight CDN file fetches, never 960).
 *   4. Manifest 404, invalid JSON, and empty file lists fall back smoothly to
 *      extension-aware ordered probing without retrying manifest 404s, installing
 *      the exact same file set while keeping in-flight fetches bounded.
 *   5. Scoped packages, directory `main`, `exports` subpaths, and `index.js`
 *      fallback work cleanly under manifest mode with strict URL validation.
 * ═══════════════════════════════════════════════════════════════════════════════
 */

const assert = require('node:assert/strict');
const { runtime, shell: shellModule } = require('./helpers/load');
const { createVirtualFs, executeInVirtualRuntime } = runtime;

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

function buildMultiModulePkg(name, version, count) {
  const imports = [];
  const files = {};
  for (let i = 1; i <= count; i++) {
    imports.push(`const m${i} = require('./mod${i}');`);
    files[`mod${i}.js`] = `module.exports = ${i};\n`;
  }
  const sumExpr = Array.from({ length: count }, (_, i) => `m${i + 1}`).join(' + ');
  files['index.js'] = `${imports.join('\n')}\nmodule.exports = ${sumExpr};\n`;
  files['package.json'] = JSON.stringify({ name, version, main: 'index.js' });
  return { name, version, files };
}

function listFilesRecursive(vfs, dir, out = {}) {
  let entries = [];
  try {
    entries = vfs.readdirSync(dir);
  } catch (_err) {
    return out;
  }
  for (const name of entries) {
    const full = dir === '/' ? `/${name}` : `${dir}/${name}`;
    if (vfs.statSync(full).isDirectory()) {
      listFilesRecursive(vfs, full, out);
    } else {
      out[full] = vfs.readFileSync(full, 'utf8');
    }
  }
  return out;
}

function createMockCdn({
  packages,
  cdn = 'jsdelivr',
  manifestMode = 'ok', // 'ok' | '404' | 'invalid-json' | 'empty'
  rttMs = 0
}) {
  const stats = {
    totalRequests: 0,
    status404: 0,
    file404s: [],
    manifestRequests: 0,
    inFlightFiles: 0,
    peakInFlightFiles: 0,
    urls: []
  };

  function buildUnpkgTree(filePaths) {
    const root = { path: '/', type: 'directory', files: [] };
    for (const rel of filePaths) {
      const parts = rel.split('/');
      let node = root;
      let acc = '';
      for (let i = 0; i < parts.length; i++) {
        const part = parts[i];
        acc += '/' + part;
        const isLast = i === parts.length - 1;
        if (isLast) {
          node.files.push({ path: acc, type: 'file', size: 10 });
        } else {
          let dir = node.files.find((c) => c.type === 'directory' && c.path === acc);
          if (!dir) {
            dir = { path: acc, type: 'directory', files: [] };
            node.files.push(dir);
          }
          node = dir;
        }
      }
    }
    return root;
  }

  async function fetchImpl(url) {
    const u = String(url);
    stats.totalRequests++;
    stats.urls.push(u);

    const isJsDelivrManifest = u.startsWith('https://data.jsdelivr.com/v1/packages/npm/');
    const isUnpkgManifest = u.startsWith('https://unpkg.com/') && u.endsWith('/?meta');
    const isManifest = isJsDelivrManifest || isUnpkgManifest;

    const isFileFetch =
      !isManifest &&
      !u.endsWith('/package.json') &&
      (u.startsWith('https://cdn.jsdelivr.net/npm/') || u.startsWith('https://unpkg.com/'));

    if (isManifest) stats.manifestRequests++;
    if (isFileFetch) {
      stats.inFlightFiles++;
      if (stats.inFlightFiles > stats.peakInFlightFiles) {
        stats.peakInFlightFiles = stats.inFlightFiles;
      }
    }

    try {
      if (rttMs > 0) await delay(rttMs);

      if (isManifest) {
        if (manifestMode === '404') {
          stats.status404++;
          return {
            ok: false,
            status: 404,
            headers: { get: () => 'text/plain' },
            text: async () => 'not found'
          };
        }
        if (manifestMode === 'invalid-json') {
          return {
            ok: true,
            status: 200,
            headers: { get: () => 'application/json' },
            text: async () => '{not-valid-json'
          };
        }
        if (manifestMode === 'empty') {
          return {
            ok: true,
            status: 200,
            headers: { get: () => 'application/json' },
            text: async () => JSON.stringify({ files: [] })
          };
        }
        let pkgKey = '';
        if (isJsDelivrManifest) {
          pkgKey = u.slice('https://data.jsdelivr.com/v1/packages/npm/'.length).split('?')[0];
        } else {
          pkgKey = u.slice('https://unpkg.com/'.length, -'/?meta'.length);
        }
        const pkg = packages[pkgKey];
        if (!pkg) {
          stats.status404++;
          return {
            ok: false,
            status: 404,
            headers: { get: () => 'text/plain' },
            text: async () => 'not found'
          };
        }
        if (isJsDelivrManifest) {
          const body = JSON.stringify({
            type: 'npm',
            name: pkg.name,
            version: pkg.version,
            files: [
              { name: '/dir/' }, // directory entry should be dropped
              ...Object.keys(pkg.files).map((f) => ({ name: '/' + f }))
            ]
          });
          return {
            ok: true,
            status: 200,
            headers: { get: () => 'application/json' },
            text: async () => body
          };
        }
        const tree = buildUnpkgTree(Object.keys(pkg.files));
        const body = JSON.stringify(tree);
        return {
          ok: true,
          status: 200,
          headers: { get: () => 'application/json' },
          text: async () => body
        };
      }

      const activePrefix = cdn === 'unpkg' ? 'https://unpkg.com/' : 'https://cdn.jsdelivr.net/npm/';
      if (!u.startsWith(activePrefix)) {
        stats.status404++;
        return {
          ok: false,
          status: 404,
          headers: { get: () => 'text/plain' },
          text: async () => 'not found'
        };
      }

      const rest = u.slice(activePrefix.length).split('?')[0];
      // Support both unscoped (name@ver/rel) and scoped (@scope/name@ver/rel)
      let splitIdx = -1;
      if (rest.startsWith('@')) {
        const firstSlash = rest.indexOf('/');
        splitIdx = firstSlash === -1 ? -1 : rest.indexOf('/', firstSlash + 1);
      } else {
        splitIdx = rest.indexOf('/');
      }
      const pkgRef = splitIdx === -1 ? rest : rest.slice(0, splitIdx);
      const rel = splitIdx === -1 ? '' : rest.slice(splitIdx + 1);
      const pkg = packages[pkgRef] || packages[`${pkgRef}@1.0.0`];
      if (!pkg || !Object.hasOwn(pkg.files, rel)) {
        stats.status404++;
        if (isFileFetch) stats.file404s.push(u);
        return {
          ok: false,
          status: 404,
          headers: { get: () => 'text/plain' },
          text: async () => 'not found'
        };
      }
      return {
        ok: true,
        status: 200,
        headers: {
          get: () => (rel.endsWith('.json') ? 'application/json' : 'application/javascript')
        },
        text: async () => pkg.files[rel]
      };
    } finally {
      if (isFileFetch) stats.inFlightFiles--;
    }
  }

  return { fetchImpl, stats };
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
  console.log('   CDN File Manifest Resolution & Bounded Fetch Pool');
  console.log('════════════════════════════════════════════════════════════════════════════\n');

  await test('jsDelivr manifest mode: 100 extensionless relative imports send 0 HTTP 404s', async () => {
    const pkg = buildMultiModulePkg('hundred-mod', '1.0.0', 100);
    const { fetchImpl, stats } = createMockCdn({
      packages: { 'hundred-mod@1.0.0': pkg },
      cdn: 'jsdelivr',
      manifestMode: 'ok',
      rttMs: 2
    });
    const { vfs, shell } = makeShell(fetchImpl);

    const res = await shell.execute('npm install hundred-mod');
    assert.equal(res.exitCode, 0, res.stderr);
    assert.equal(stats.manifestRequests, 1, 'manifest must be fetched once');
    assert.equal(stats.file404s.length, 0, `expected 0 file 404s, got ${stats.file404s.length}`);
    assert.equal(stats.status404, 0, `expected 0 total 404s, got ${stats.status404}`);
    assert.equal(
      stats.totalRequests,
      103,
      `expected 103 requests (package.json + manifest + index.js + 100 mods), got ${stats.totalRequests}`
    );
    assert.ok(
      stats.peakInFlightFiles <= 6,
      `expected peak in-flight file fetches <= 6, got ${stats.peakInFlightFiles}`
    );

    const files = listFilesRecursive(vfs, '/');
    files['/workspace/run.js'] = 'console.log(require("hundred-mod"));';
    const run = await executeInVirtualRuntime({
      files,
      entry: '/workspace/run.js',
      mode: 'run',
      timeoutMs: 20000
    });
    assert.equal(run.stdout.trim(), '5050', 'sum of 1..100 must evaluate to 5050');
  });

  await test('unpkg nested ?meta manifest mode: resolves nested files with 0 HTTP 404s', async () => {
    const packages = {
      'unpkg-pkg@2.3.4': {
        name: 'unpkg-pkg',
        version: '2.3.4',
        files: {
          'package.json': JSON.stringify({
            name: 'unpkg-pkg',
            version: '2.3.4',
            main: 'lib',
            exports: { '.': './lib/index.js', './extra': './sub/extra.cjs' }
          }),
          'lib/index.js':
            'const a = require("./a"); const b = require("./nested"); module.exports = a + ":" + b;\n',
          'lib/a.js': 'module.exports = "alpha";\n',
          'lib/nested/index.json': '{"ok":true}\n',
          'sub/extra.cjs': 'module.exports = "extra";\n'
        }
      }
    };
    const { fetchImpl, stats } = createMockCdn({
      packages,
      cdn: 'unpkg',
      manifestMode: 'ok',
      rttMs: 2
    });
    const { vfs, shell } = makeShell(fetchImpl);

    const res = await shell.execute('npm install unpkg-pkg@2.3.4');
    assert.equal(res.exitCode, 0, res.stderr);
    assert.equal(stats.manifestRequests, 1, 'unpkg ?meta manifest must be fetched once');
    assert.equal(
      stats.file404s.length,
      0,
      `expected 0 file 404s, got ${stats.file404s.join(', ')}`
    );
    assert.ok(vfs.existsSync('/workspace/node_modules/unpkg-pkg/lib/index.js'));
    assert.ok(vfs.existsSync('/workspace/node_modules/unpkg-pkg/lib/a.js'));
    assert.ok(vfs.existsSync('/workspace/node_modules/unpkg-pkg/lib/nested/index.json'));
    assert.ok(vfs.existsSync('/workspace/node_modules/unpkg-pkg/sub/extra.cjs'));
  });

  await test('bounded global semaphore: 8 concurrent 20-import packages cap peak in-flight <= 6', async () => {
    const packages = {};
    const names = [];
    for (let i = 1; i <= 8; i++) {
      const name = `conc-pkg-${i}`;
      names.push(name);
      packages[`${name}@1.0.0`] = buildMultiModulePkg(name, '1.0.0', 20);
    }
    const { fetchImpl, stats } = createMockCdn({
      packages,
      cdn: 'jsdelivr',
      manifestMode: 'ok',
      rttMs: 8
    });
    const { vfs, shell } = makeShell(fetchImpl);

    const res = await shell.execute(`npm install ${names.join(' ')}`);
    assert.equal(res.exitCode, 0, res.stderr);
    assert.equal(stats.file404s.length, 0, 'manifest mode must send 0 file 404s');
    assert.ok(
      stats.peakInFlightFiles >= 2 && stats.peakInFlightFiles <= 6,
      `expected peak in-flight file fetches in [2, 6], got ${stats.peakInFlightFiles}`
    );
    for (const name of names) {
      assert.ok(vfs.existsSync(`/workspace/node_modules/${name}/index.js`), `${name}/index.js`);
      assert.ok(vfs.existsSync(`/workspace/node_modules/${name}/mod20.js`), `${name}/mod20.js`);
    }
  });

  await test('manifest 404 fallback: ordered probing installs identical file set with no manifest retries and bounded concurrency', async () => {
    const pkg = buildMultiModulePkg('fallback-pkg', '1.0.0', 12);

    const okCdn = createMockCdn({
      packages: { 'fallback-pkg@1.0.0': pkg },
      cdn: 'jsdelivr',
      manifestMode: 'ok',
      rttMs: 2
    });
    const okEnv = makeShell(okCdn.fetchImpl);
    const okRes = await okEnv.shell.execute('npm install fallback-pkg');
    assert.equal(okRes.exitCode, 0, okRes.stderr);

    const fallbackCdn = createMockCdn({
      packages: { 'fallback-pkg@1.0.0': pkg },
      cdn: 'jsdelivr',
      manifestMode: '404',
      rttMs: 5
    });
    const fallbackEnv = makeShell(fallbackCdn.fetchImpl);
    const fallbackRes = await fallbackEnv.shell.execute('npm install fallback-pkg');
    assert.equal(fallbackRes.exitCode, 0, fallbackRes.stderr);

    assert.equal(fallbackCdn.stats.manifestRequests, 1, 'manifest 404 must not be retried');
    assert.ok(
      fallbackCdn.stats.peakInFlightFiles <= 6,
      `fallback mode peak in-flight must stay <= 6, got ${fallbackCdn.stats.peakInFlightFiles}`
    );
    // Explicit entry index.js must not probe index.js.js / index.js/index.js
    assert.ok(
      !fallbackCdn.stats.file404s.some((u) => u.includes('index.js.') || u.includes('index.js/')),
      'explicit extension entry must not probe speculative extensions'
    );
    // Sequential extensionless probing stops at .js, never probing .json/.mjs/.cjs/index.js
    assert.ok(
      !fallbackCdn.stats.file404s.some((u) => /\.json$|\.mjs$|\.cjs$|\/index\.js$/.test(u)),
      `sequential probing should stop on first .js hit, saw: ${fallbackCdn.stats.file404s.join(', ')}`
    );

    const okTree = listFilesRecursive(okEnv.vfs, '/workspace/node_modules/fallback-pkg');
    const fbTree = listFilesRecursive(fallbackEnv.vfs, '/workspace/node_modules/fallback-pkg');
    assert.deepEqual(
      fbTree,
      okTree,
      'fallback mode must install exact same file set as manifest mode'
    );
  });

  await test('invalid JSON and empty manifests fall back cleanly without errors', async () => {
    const pkg = buildMultiModulePkg('bad-manifest-pkg', '1.0.0', 3);
    for (const mode of ['invalid-json', 'empty']) {
      const { fetchImpl, stats } = createMockCdn({
        packages: { 'bad-manifest-pkg@1.0.0': pkg },
        cdn: 'jsdelivr',
        manifestMode: mode,
        rttMs: 1
      });
      const { vfs, shell } = makeShell(fetchImpl);
      const res = await shell.execute('npm install bad-manifest-pkg');
      assert.equal(res.exitCode, 0, `${mode} fallback failed: ${res.stderr}`);
      assert.equal(stats.manifestRequests, 1, `${mode} must attempt manifest once`);
      assert.ok(vfs.existsSync('/workspace/node_modules/bad-manifest-pkg/mod3.js'));
    }
  });

  await test('scoped package + exports + index.js fallback work under manifest mode with 0 404s', async () => {
    const packages = {
      '@acme/tools@1.2.3': {
        name: '@acme/tools',
        version: '1.2.3',
        files: {
          'package.json': JSON.stringify({
            name: '@acme/tools',
            version: '1.2.3',
            main: './dist/missing.js',
            exports: { './util': './util' }
          }),
          'index.js': 'module.exports = "fallback-index";\n',
          'util.mjs': 'export const ok = true;\n'
        }
      }
    };
    const { fetchImpl, stats } = createMockCdn({
      packages,
      cdn: 'jsdelivr',
      manifestMode: 'ok',
      rttMs: 1
    });
    const { vfs, shell } = makeShell(fetchImpl);

    const res = await shell.execute('npm install @acme/tools@1.2.3');
    assert.equal(res.exitCode, 0, res.stderr);
    assert.equal(stats.manifestRequests, 1);
    assert.ok(
      stats.urls.includes(
        'https://data.jsdelivr.com/v1/packages/npm/@acme/tools@1.2.3?structure=flat'
      ),
      'scoped manifest URL must be constructed accurately'
    );
    assert.equal(
      stats.file404s.length,
      0,
      `expected 0 file 404s, got ${stats.file404s.join(', ')}`
    );
    assert.ok(vfs.existsSync('/workspace/node_modules/@acme/tools/index.js'));
    assert.ok(vfs.existsSync('/workspace/node_modules/@acme/tools/util.mjs'));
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
