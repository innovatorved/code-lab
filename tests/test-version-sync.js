#!/usr/bin/env node
'use strict';

/**
 * Version-sync regression suite (P0-4).
 *
 * `package.json.version` is the single source of truth. The build injects it
 * into the browser bundle, the banner, and the TypeScript definitions. This
 * suite fails if any shipped surface drifts or if a stale major version
 * (`v2.0.0` / `v1.3.2`) survives in prose or headers.
 */

const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');

const ROOT = path.resolve(__dirname, '..');
const pkg = JSON.parse(fs.readFileSync(path.join(ROOT, 'package.json'), 'utf8'));
const version = pkg.version;
const tag = `v${version}`;

let passed = 0;
const failures = [];

function test(name, fn) {
  try {
    fn();
    passed++;
    console.log(`  ✓ ${name}`);
  } catch (err) {
    failures.push({ name, err });
    console.log(`  ✗ ${name}`);
    console.log(`    ${err.message}`);
  }
}

function read(rel) {
  return fs.readFileSync(path.join(ROOT, rel), 'utf8');
}

console.log('\n════════════════════════════════════════════════════════════════════════════');
console.log('   P0-4: Version Single Source of Truth');
console.log('════════════════════════════════════════════════════════════════════════════\n');

test('package.json uses the locked 0.x line', () => {
  assert.match(version, /^0\.\d+\.\d+(?:[-+].+)?$/, `unexpected version ${version}`);
});

test('source SDK version matches package.json', () => {
  // Read the declaration rather than importing raw TypeScript: the suite must
  // not depend on a Bun-only loader, and the source literal is what the build
  // replaces with package.json.version.
  const match = read('src/workbench.ts').match(/const CODELAB_VERSION = '([^']+)';/);
  assert.ok(match, 'src/workbench.ts must declare `const CODELAB_VERSION = ...`');
  assert.equal(match[1], version);
});

test('built CJS bundle version matches package.json', () => {
  const { version: builtVersion } = require(path.join(ROOT, 'dist', 'code-lab.js'));
  assert.equal(builtVersion, version);
});

test('built bundle contains the injected version literal', () => {
  const built = read('dist/code-lab.js');
  assert.ok(
    built.includes(`const CODELAB_VERSION = '${version}';`),
    'expected the build to inject package.json.version into CODELAB_VERSION'
  );
});

test('bundle banner carries the package version', () => {
  const built = read('dist/code-lab.js');
  assert.ok(built.includes(`@innovatorved/code-lab ${tag}`), `banner is missing ${tag}`);
});

test('ESM bundle fallback and header carry the package version', () => {
  const esm = read('dist/code-lab.esm.js');
  assert.ok(esm.includes(`CodeLab ? CodeLab.version : '${version}'`), 'ESM fallback is stale');
  assert.ok(esm.includes(`@innovatorved/code-lab ${tag}`), 'ESM banner is stale');
});

test('TypeScript definitions carry the package version', () => {
  const dts = read('dist/code-lab.d.ts');
  assert.ok(dts.includes(`@innovatorved/code-lab ${tag}`), 'd.ts header is stale');
});

test('README and ARCHITECTURE document the package version', () => {
  assert.ok(read('README.md').includes(`\`${tag}\``), `README is missing ${tag}`);
  assert.ok(read('ARCHITECTURE.md').includes(`(${tag})`), `ARCHITECTURE is missing ${tag}`);
});

test('Cloud IDE and standalone examples match package.json version', () => {
  const cloudPkg = JSON.parse(read('examples/cloud-ide/package.json'));
  assert.equal(cloudPkg.version, version, 'examples/cloud-ide/package.json version drifted');
  assert.ok(
    read('examples/cloud-ide/src/pages/index.astro').includes(tag),
    `examples/cloud-ide/src/pages/index.astro is missing ${tag}`
  );
  assert.ok(read('examples/index.html').includes(tag), `examples/index.html is missing ${tag}`);
});

test('no stale library versions remain in shipped source or docs', () => {
  const files = [
    'README.md',
    'ARCHITECTURE.md',
    'src/index.ts',
    'src/schemas.ts',
    'src/workbench.ts',
    'tools/bundle.js'
  ];
  for (const rel of files) {
    const text = read(rel);
    assert.ok(!text.includes('v2.0.0'), `${rel} still mentions v2.0.0`);
    assert.ok(!text.includes('v1.3.2'), `${rel} still mentions v1.3.2`);
  }
});

test('build fails loudly if the injection sentinel disappears', () => {
  const src = read('src/workbench.ts');
  assert.match(src, /const CODELAB_VERSION = '[^']*';/);
  const bundle = read('tools/bundle.js');
  assert.ok(bundle.includes('VERSION_SENTINEL'), 'build must validate the sentinel');
  assert.ok(bundle.includes('PKG_VERSION'), 'build must read package.json.version');
});

test('README and ARCHITECTURE capability counts match code', () => {
  const { COREUTILS } = require(path.join(ROOT, 'dist', 'shell.js'));
  const coreutilsCount = Object.keys(COREUTILS).length;

  const runtimeSrc = read('src/runtime.ts');
  const builtinBlock = runtimeSrc.match(/const builtinModules\s*=\s*\{([\s\S]*?)\n\s{4}\};/);
  assert.ok(builtinBlock, 'src/runtime.ts must declare const builtinModules = { ... }');
  const rawKeys = [
    ...builtinBlock[1].matchAll(/^\s{6}(?:['"]([^'"]+)['"]|([a-zA-Z0-9_]+))\s*:/gm)
  ].map((m) => m[1] || m[2]);
  const canonicalAll = new Set([
    ...rawKeys.map((k) => (k.startsWith('node:') ? k.slice(5) : k)),
    'module'
  ]);
  const nodeBuiltinCount = [...canonicalAll].filter((k) => !k.startsWith('bun')).length;

  const runAllSrc = read('tests/run-all.js');
  const suiteCount = [...runAllSrc.matchAll(/'(tests\/[^']+\.js)'/g)].length;

  const readme = read('README.md');
  const arch = read('ARCHITECTURE.md');

  assert.ok(
    readme.includes(`${coreutilsCount} UNIX coreutils`) &&
      readme.includes(`${coreutilsCount} Coreutils`) &&
      readme.includes(`${coreutilsCount} UNIX commands`),
    `README must document ${coreutilsCount} coreutils`
  );
  assert.ok(
    arch.includes(`${coreutilsCount} POSIX coreutils`) &&
      arch.includes(`${coreutilsCount} Built-in Coreutils`),
    `ARCHITECTURE must document ${coreutilsCount} coreutils`
  );
  assert.ok(
    readme.includes(`${nodeBuiltinCount} Node.js built-in modules`),
    `README must document ${nodeBuiltinCount} Node.js built-in modules`
  );
  assert.ok(
    arch.includes(`${nodeBuiltinCount} built-in mods`) &&
      arch.includes(`${nodeBuiltinCount} Built-in Node.js Modules`),
    `ARCHITECTURE must document ${nodeBuiltinCount} Node.js built-in modules`
  );
  assert.ok(
    readme.includes(`${suiteCount} suites`),
    `README must document ${suiteCount} test suites`
  );
  assert.ok(
    arch.includes('6-Tab Bottom Drawer') && !arch.includes('5-Tab Bottom Drawer'),
    'ARCHITECTURE must document the 6-Tab Bottom Drawer consistently'
  );
});

test('src/index.ts banner carries the package version', () => {
  const indexLines = read('src/index.ts').split(/\r?\n/);
  const bannerLine = indexLines[1] || '';
  assert.ok(
    bannerLine.includes(`@innovatorved/code-lab ${tag}`),
    `src/index.ts:2 banner drifted (expected "@innovatorved/code-lab ${tag}", got "${bannerLine.trim()}")`
  );
});

test('all workspace packages/*/package.json match package.json version', () => {
  const workspacePackages = [
    { rel: 'packages/commands/package.json', name: '@code-lab/commands' },
    { rel: 'packages/core/package.json', name: '@code-lab/core' },
    { rel: 'packages/fs/package.json', name: '@code-lab/fs' },
    { rel: 'packages/settings/package.json', name: '@code-lab/settings' },
    { rel: 'packages/sql/package.json', name: '@code-lab/sql' },
    { rel: 'packages/ui/package.json', name: '@code-lab/ui' }
  ];
  for (const { rel, name } of workspacePackages) {
    const wsPkg = JSON.parse(read(rel));
    assert.equal(
      wsPkg.name,
      name,
      `${rel} package name drifted (expected ${name}, got ${wsPkg.name})`
    );
    assert.equal(
      wsPkg.version,
      version,
      `${rel} version drifted (expected ${version}, got ${wsPkg.version})`
    );
  }
});

test('repository governance files exist and are non-empty', () => {
  for (const rel of [
    'SECURITY.md',
    'CHANGELOG.md',
    'CONTRIBUTING.md',
    '.github/dependabot.yml',
    '.github/workflows/release.yml'
  ]) {
    const full = path.join(ROOT, rel);
    assert.ok(fs.existsSync(full), `missing ${rel}`);
    assert.ok(fs.statSync(full).size > 50, `${rel} is unexpectedly empty`);
  }
});

test('release workflow enforces least-privilege permissions and npm OIDC provenance', () => {
  const releaseYml = read('.github/workflows/release.yml');

  assert.match(
    releaseYml,
    /^permissions:\r?\n  contents: read\r?$/m,
    '.github/workflows/release.yml must set top-level permissions to `contents: read`'
  );
  assert.match(
    releaseYml,
    /^\s+CURRENT_REF:\s*\$\{\{\s*github\.ref\s*\}\}\r?$/m,
    '.github/workflows/release.yml must pass github.ref via CURRENT_REF env variable in verify'
  );
  assert.match(
    releaseYml,
    /^\s+if \[ "\$DRY_RUN" != "true" \] && \[ "\$CURRENT_REF" != "refs\/heads\/main" \]; then\r?$/m,
    '.github/workflows/release.yml verify job must block non-dry-run releases outside refs/heads/main'
  );
  assert.match(
    releaseYml,
    /^\s+if:\s*\$\{\{\s*!inputs\.dry_run\s*&&\s*github\.ref\s*==\s*'refs\/heads\/main'\s*\}\}\r?$/m,
    ".github/workflows/release.yml publish job must gate execution on !inputs.dry_run && github.ref == 'refs/heads/main'"
  );
  assert.match(
    releaseYml,
    /^\s+environment:\s*npm-release\r?$/m,
    '.github/workflows/release.yml must gate publishing behind the `npm-release` environment'
  );
  assert.match(
    releaseYml,
    /^\s+contents:\s*write\r?$/m,
    '.github/workflows/release.yml must grant `contents: write` on the publish job'
  );
  assert.match(
    releaseYml,
    /^\s+id-token:\s*write\r?$/m,
    '.github/workflows/release.yml must grant `id-token: write` on the publish job for OIDC provenance'
  );
  assert.ok(
    releaseYml.includes('npm publish --provenance --access public'),
    '.github/workflows/release.yml must publish with `npm publish --provenance --access public`'
  );
  assert.ok(
    !releaseYml.includes('NPM_TOKEN'),
    '.github/workflows/release.yml must not reference long-lived NPM_TOKEN secrets'
  );
  assert.ok(
    !releaseYml.match(/^\s+run:.*?\$\{\{\s*inputs\./m),
    '.github/workflows/release.yml must pass workflow_dispatch inputs through env variables, not direct interpolation in run scripts'
  );

  const usesRefs = [...releaseYml.matchAll(/^\s+(?:-\s+)?uses:\s*([^\s#]+)/gm)].map((m) => m[1]);
  assert.ok(
    usesRefs.length > 0,
    '.github/workflows/release.yml must declare at least one action `uses:` reference'
  );
  for (const ref of usesRefs) {
    assert.match(
      ref,
      /^[^@\s]+@[0-9a-f]{40}$/,
      `.github/workflows/release.yml must pin every action to a 40-character commit SHA (got "${ref}")`
    );
  }
});

test('release workflow promotes verified tarball and checksums without rebuilding in publish', () => {
  const releaseYml = read('.github/workflows/release.yml');
  const publishSplit = releaseYml.split(/^  publish:\r?$/m);
  assert.equal(
    publishSplit.length,
    2,
    '.github/workflows/release.yml must define separate `verify` and `publish` jobs'
  );
  const [verifyJob, publishJob] = publishSplit;

  assert.match(
    verifyJob,
    /^\s+node-version:\s*24\r?$/m,
    'verify job must run on Node 24 to match publish'
  );
  assert.ok(
    !/^\s+node-version:\s*22\r?$/m.test(releaseYml),
    '.github/workflows/release.yml must not pin Node 22'
  );
  assert.match(
    verifyJob,
    /^\s+tarball_name:\s*\$\{\{\s*steps\.pack\.outputs\.tarball_name\s*\}\}\r?$/m,
    'verify job must export tarball_name output'
  );
  assert.match(
    verifyJob,
    /^\s+tarball_sha256:\s*\$\{\{\s*steps\.pack\.outputs\.tarball_sha256\s*\}\}\r?$/m,
    'verify job must export tarball_sha256 output'
  );

  assert.match(
    publishJob,
    /^\s+uses:\s*actions\/download-artifact@/m,
    'publish job must download the verified release artifact via actions/download-artifact'
  );
  assert.match(
    publishJob,
    /^\s+name:\s*release-artifacts-\$\{\{\s*needs\.verify\.outputs\.tag\s*\}\}\r?$/m,
    'publish job must download release-artifacts-${{ needs.verify.outputs.tag }}'
  );
  assert.ok(
    publishJob.includes('sha256sum -c SHA256SUMS.txt'),
    'publish job must validate SHA256SUMS.txt with `sha256sum -c SHA256SUMS.txt`'
  );
  assert.ok(
    publishJob.includes('needs.verify.outputs.tarball_name') &&
      publishJob.includes('needs.verify.outputs.tarball_sha256'),
    'publish job must verify downloaded tarball name and digest against verify job outputs'
  );
  assert.ok(
    publishJob.includes('npm publish --provenance --access public "$TARBALL"'),
    'publish job must publish the verified tarball path directly with `npm publish --provenance --access public "$TARBALL"`'
  );

  assert.ok(!publishJob.includes('setup-bun'), 'publish job must not install Bun');
  assert.ok(!publishJob.includes('bun install'), 'publish job must not re-run `bun install`');
  assert.ok(!publishJob.includes('bun run build'), 'publish job must not re-run `bun run build`');
  assert.ok(!publishJob.includes('npm pack'), 'publish job must not re-run `npm pack`');
  const lines = releaseYml.split(/\r?\n/);
  const runLines = [];
  for (let i = 0; i < lines.length; i++) {
    const runMatch = lines[i].match(/^(\s+)run:\s*(.*)$/);
    if (!runMatch) continue;
    const indent = runMatch[1].length;
    const inlineBody = runMatch[2].trim();
    if (inlineBody === '|' || inlineBody === '>' || inlineBody === '|-' || inlineBody === '>-') {
      while (i + 1 < lines.length) {
        const next = lines[i + 1];
        if (next.trim() === '' || next.search(/\S/) > indent) {
          runLines.push(next);
          i++;
        } else {
          break;
        }
      }
    } else {
      runLines.push(inlineBody);
    }
  }
  assert.ok(
    !runLines.some((line) => /\$\{\{\s*(?:inputs|needs|steps)\./.test(line)),
    '.github/workflows/release.yml must pass workflow inputs and job/step outputs through env variables, not direct interpolation in run scripts'
  );

  const verifySection = releaseYml.split(/^\s{2}publish:/m)[0] || '';
  assert.match(
    verifySection,
    /^\s+run:\s*bun run format:check\r?$/m,
    '.github/workflows/release.yml verify job must run `bun run format:check`'
  );
  assert.ok(
    verifySection.includes(
      'cd examples/cloud-ide && bun install --frozen-lockfile && bun run build'
    ),
    '.github/workflows/release.yml verify job must build `examples/cloud-ide`'
  );
  const rebuildIdx = verifySection.indexOf('find dist examples/cloud-ide/public/dist');
  const packIdx = verifySection.indexOf('npm pack --pack-destination');
  assert.ok(
    rebuildIdx !== -1 &&
      verifySection.includes('sha256sum > /tmp/build-first.sha') &&
      verifySection.includes('sha256sum > /tmp/build-second.sha') &&
      verifySection.includes('diff -u /tmp/build-first.sha /tmp/build-second.sha'),
    '.github/workflows/release.yml verify job must verify clean-rebuild reproducibility across `dist` and `examples/cloud-ide/public/dist`'
  );
  assert.ok(
    packIdx !== -1 && rebuildIdx < packIdx,
    '.github/workflows/release.yml must verify clean-rebuild reproducibility before packing the release tarball'
  );
});

console.log('\n════════════════════════════════════════════════════════════════════════════');
console.log(`P0-4 Version Sync Suite Complete: ${passed} passed, ${failures.length} failed`);
console.log('════════════════════════════════════════════════════════════════════════════\n');

if (failures.length > 0) {
  for (const failure of failures) {
    console.error(`\n[${failure.name}]`);
    console.error(failure.err.stack || failure.err.message);
  }
  process.exit(1);
}
