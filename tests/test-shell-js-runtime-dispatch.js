#!/usr/bin/env node
'use strict';

/**
 * Unit & regression tests for shared JS runtime and package-manager dispatch
 * (`src/shell/js-runtime-dispatch.ts` bundled via `dist/code-lab.js`).
 */

const assert = require('node:assert/strict');
const load = require('./helpers/load');

const { createVirtualFs } = load.runtime;
const { createPosixShell } = load.shell;

let passed = 0;
const failures = [];

async function test(name, fn) {
  try {
    await fn();
    passed++;
    console.log(`  ✓ ${name}`);
  } catch (err) {
    failures.push({ name, err });
    console.log(`  ✗ ${name}`);
    console.log(`    ${err && err.stack ? err.stack : err}`);
  }
}

function createVfs(files = {}) {
  const normalized = {};
  for (const [p, content] of Object.entries(files)) {
    const abs = p.startsWith('/') ? p : '/workspace/' + p;
    normalized[abs] = content;
  }
  const vfs = createVirtualFs(normalized);
  if (!vfs.existsSync('/workspace')) {
    vfs.mkdirSync('/workspace', { recursive: true });
  }
  return vfs;
}

function cannedFetch(packages = {}) {
  return async (url) => {
    const str = String(url);
    for (const [key, body] of Object.entries(packages)) {
      if (str.includes(key)) {
        return {
          ok: true,
          status: 200,
          text: async () => (typeof body === 'string' ? body : JSON.stringify(body)),
          json: async () => (typeof body === 'string' ? JSON.parse(body) : body)
        };
      }
    }
    return {
      ok: false,
      status: 404,
      text: async () => 'Not Found',
      json: async () => ({})
    };
  };
}

async function main() {
  console.log('\n════════════════════════════════════════════════════════════════════════════');
  console.log('   Shell JS Runtime & Package-Manager Dispatch Tests');
  console.log('════════════════════════════════════════════════════════════════════════════\n');

  // -------------------------------------------------------------------------
  // 1. Recursive Test Discovery & Filter Parity (node --test vs bun test)
  // -------------------------------------------------------------------------
  await test('node --test discovers test.js, *.test.js, *.test.ts and skips node_modules and .git', async () => {
    const vfs = createVfs({
      '/workspace/test.js': 'console.log("RAN:root-test-js");\n',
      '/workspace/src/alpha.test.js': 'console.log("RAN:alpha-test-js");\n',
      '/workspace/src/beta.test.ts': 'const n: number = 2; console.log("RAN:beta-test-ts:" + n);\n',
      '/workspace/src/helper.js': 'console.log("RAN:helper-should-not-run");\n',
      '/workspace/node_modules/pkg/ignored.test.js': 'console.log("RAN:node-modules-ignored");\n',
      '/workspace/.git/ignored.test.js': 'console.log("RAN:git-ignored");\n'
    });
    const shell = createPosixShell({ vfs });

    const res = await shell.execute('node --test');
    assert.strictEqual(res.code, 0, res.stderr);
    assert.ok(res.stdout.includes('RAN:root-test-js'), 'node --test must match test.js');
    assert.ok(res.stdout.includes('RAN:alpha-test-js'), 'node --test must match *.test.js');
    assert.ok(res.stdout.includes('RAN:beta-test-ts:2'), 'node --test must match *.test.ts');
    assert.ok(!res.stdout.includes('RAN:helper-should-not-run'), 'must skip non-test files');
    assert.ok(!res.stdout.includes('RAN:node-modules-ignored'), 'must skip node_modules');
    assert.ok(!res.stdout.includes('RAN:git-ignored'), 'must skip .git');
  });

  await test('bun test discovers *.test.js and *.test.ts, skips test.js, node_modules, and .git', async () => {
    const vfs = createVfs({
      '/workspace/test.js': 'console.log("RAN:root-test-js-should-skip");\n',
      '/workspace/src/alpha.test.js': 'console.log("RAN:alpha-test-js");\n',
      '/workspace/src/beta.test.ts': 'const n: number = 7; console.log("RAN:beta-test-ts:" + n);\n',
      '/workspace/node_modules/pkg/ignored.test.js': 'console.log("RAN:node-modules-ignored");\n',
      '/workspace/.git/ignored.test.ts': 'console.log("RAN:git-ignored");\n'
    });
    const shell = createPosixShell({ vfs });

    const res = await shell.execute('bun test');
    assert.strictEqual(res.code, 0, res.stderr);
    assert.ok(!res.stdout.includes('RAN:root-test-js-should-skip'), 'bun test must skip test.js');
    assert.ok(res.stdout.includes('RAN:alpha-test-js'), 'bun test must match *.test.js');
    assert.ok(res.stdout.includes('RAN:beta-test-ts:7'), 'bun test must match *.test.ts');
    assert.ok(!res.stdout.includes('RAN:node-modules-ignored'), 'must skip node_modules');
    assert.ok(!res.stdout.includes('RAN:git-ignored'), 'must skip .git');
  });

  await test('shared test runner aggregates output and returns exit code 1 when any test fails', async () => {
    const vfs = createVfs({
      '/workspace/a.test.js': 'console.log("PASS_A");\n',
      '/workspace/b.test.js': 'console.log("FAIL_B"); process.exit(1);\n'
    });
    const shell = createPosixShell({ vfs });

    const nodeRes = await shell.execute('node --test');
    assert.strictEqual(nodeRes.code, 1);
    assert.ok(nodeRes.stdout.includes('PASS_A'));
    assert.ok(nodeRes.stdout.includes('FAIL_B'));

    const bunRes = await shell.execute('bun test');
    assert.strictEqual(bunRes.code, 1);
    assert.ok(bunRes.stdout.includes('PASS_A'));
    assert.ok(bunRes.stdout.includes('FAIL_B'));
  });

  // -------------------------------------------------------------------------
  // 2. Shared Runtime Invocation (stdin REPL, -e, -p, file execution)
  // -------------------------------------------------------------------------
  await test('node piped stdin REPL evaluates code with stdin reset to empty string', async () => {
    const vfs = createVfs();
    const shell = createPosixShell({ vfs });

    const res = await shell.execute('echo "20 + 22" | node');
    assert.strictEqual(res.code, 0, res.stderr);
    assert.ok(res.stdout.includes('42'), `expected 42 in stdout, got: ${res.stdout}`);
  });

  await test('bun direct file execution and bun run <file> forward argv', async () => {
    const vfs = createVfs({
      '/workspace/echo-args.js': 'console.log(process.argv.slice(2).join("|"));\n'
    });
    const shell = createPosixShell({ vfs });

    const direct = await shell.execute('bun /workspace/echo-args.js one two');
    assert.strictEqual(direct.code, 0, direct.stderr);
    assert.strictEqual(direct.stdout.trim(), 'one|two');

    const viaRun = await shell.execute('bun run /workspace/echo-args.js three four');
    assert.strictEqual(viaRun.code, 0, viaRun.stderr);
    assert.strictEqual(viaRun.stdout.trim(), 'three|four');
  });

  // -------------------------------------------------------------------------
  // 3. Package-Manager Edge Cases (bun, npm, pnpm)
  // -------------------------------------------------------------------------
  await test('bun add with no args falls back only to dependencies (ignoring devDependencies)', async () => {
    const vfs = createVfs({
      '/workspace/package.json': JSON.stringify({
        name: 'dev-only-app',
        dependencies: {},
        devDependencies: { typescript: '^5.0.0' }
      })
    });
    const shell = createPosixShell({ vfs, fetchImpl: cannedFetch({}) });

    // bun add with no args should ONLY inspect dependencies -> up to date
    const addRes = await shell.execute('bun add');
    assert.strictEqual(addRes.code, 0, addRes.stderr);
    assert.strictEqual(addRes.stdout, 'up to date\n');

    // bun install with no args inspects dependencies + devDependencies -> runs install transcript
    const instRes = await shell.execute('bun install');
    assert.strictEqual(instRes.code, 0, instRes.stderr);
    assert.ok(
      instRes.stdout.includes('bun install v1.1.20 (1.1.20)'),
      `expected bun install header, got: ${instRes.stdout}`
    );
  });

  await test('pnpm install/add up-to-date output and unknown command error parity', async () => {
    const vfs = createVfs({
      '/workspace/package.json': JSON.stringify({
        name: 'empty-pnpm',
        dependencies: {},
        devDependencies: {}
      })
    });
    const shell = createPosixShell({ vfs, fetchImpl: cannedFetch({}) });

    const instRes = await shell.execute('pnpm install');
    assert.strictEqual(instRes.code, 0, instRes.stderr);
    assert.strictEqual(instRes.stdout, 'Already up to date\n');

    const addRes = await shell.execute('pnpm add');
    assert.strictEqual(addRes.code, 0, addRes.stderr);
    assert.strictEqual(addRes.stdout, 'Already up to date\n');

    const unknownRes = await shell.execute('pnpm bogus-subcmd');
    assert.strictEqual(unknownRes.code, 1);
    assert.strictEqual(
      unknownRes.stderr,
      'ERR_PNPM_RECURSIVE_EXEC_FIRST_FAIL  Unknown command: "bogus-subcmd"\n'
    );
  });

  await test('npm removal timing text vs bun/pnpm removal summary', async () => {
    const makePkgVfs = () =>
      createVfs({
        '/workspace/package.json': JSON.stringify({
          name: 'rm-test',
          dependencies: { alpha: '1.0.0', beta: '1.0.0' }
        })
      });

    const npmShell = createPosixShell({ vfs: makePkgVfs() });
    const npmRes = await npmShell.execute('npm uninstall alpha beta');
    assert.strictEqual(npmRes.code, 0, npmRes.stderr);
    assert.strictEqual(npmRes.stdout, 'removed 2 package(s) in 0.1s\n');

    const bunShell = createPosixShell({ vfs: makePkgVfs() });
    const bunRes = await bunShell.execute('bun remove alpha');
    assert.strictEqual(bunRes.code, 0, bunRes.stderr);
    assert.strictEqual(bunRes.stdout, 'removed 1 package(s)\n');

    const pnpmShell = createPosixShell({ vfs: makePkgVfs() });
    const pnpmRes = await pnpmShell.execute('pnpm rm alpha');
    assert.strictEqual(pnpmRes.code, 0, pnpmRes.stderr);
    assert.strictEqual(pnpmRes.stdout, 'removed 1 package(s)\n');
  });

  await test('npm, pnpm, and bun run/missing-script/script-fallback/init parity', async () => {
    const vfs = createVfs({
      '/workspace/package.json': JSON.stringify({
        name: 'scripts-app',
        scripts: {
          hello: 'echo hi-world',
          start: 'echo started-ok'
        }
      })
    });
    const shell = createPosixShell({ vfs });

    // Missing script name errors
    const npmMissing = await shell.execute('npm run');
    assert.strictEqual(npmMissing.code, 1);
    assert.strictEqual(npmMissing.stderr, 'npm ERR! missing script name\n');

    const pnpmMissing = await shell.execute('pnpm run');
    assert.strictEqual(pnpmMissing.code, 1);
    assert.strictEqual(pnpmMissing.stderr, 'pnpm: missing script name\n');

    // bun run with no args lists dependencies (code 0)
    const bunRunEmpty = await shell.execute('bun run');
    assert.strictEqual(bunRunEmpty.code, 0);
    assert.ok(bunRunEmpty.stdout.includes('scripts-app@1.0.0'));

    // bun run with missing script/file
    const bunRunMissing = await shell.execute('bun run nope');
    assert.strictEqual(bunRunMissing.code, 1);
    assert.strictEqual(bunRunMissing.stderr, 'error: Script or file not found "nope"\n');

    // Direct script & fallback script dispatch
    const npmStart = await shell.execute('npm start');
    assert.strictEqual(npmStart.code, 0);
    assert.strictEqual(npmStart.stdout.trim(), 'started-ok');

    const npmFallback = await shell.execute('npm hello');
    assert.strictEqual(npmFallback.code, 0);
    assert.strictEqual(npmFallback.stdout.trim(), 'hi-world');

    const pnpmFallback = await shell.execute('pnpm hello');
    assert.strictEqual(pnpmFallback.code, 0);
    assert.strictEqual(pnpmFallback.stdout.trim(), 'hi-world');

    const bunFallback = await shell.execute('bun hello');
    assert.strictEqual(bunFallback.code, 0);
    assert.strictEqual(bunFallback.stdout.trim(), 'hi-world');

    // Manager-specific unknown command errors
    const npmUnknown = await shell.execute('npm nope');
    assert.strictEqual(npmUnknown.code, 1);
    assert.strictEqual(npmUnknown.stderr, 'npm ERR! Unknown command: "nope"\n');

    const bunUnknown = await shell.execute('bun nope');
    assert.strictEqual(bunUnknown.code, 1);
    assert.strictEqual(bunUnknown.stderr, 'bun: file or command not found: nope\n');
  });

  await test('npm init, pnpm init, and bun init produce exact templates and stdout', async () => {
    const vfs = createVfs();
    vfs.mkdirSync('/workspace/npm-dir', { recursive: true });
    vfs.mkdirSync('/workspace/pnpm-dir', { recursive: true });
    vfs.mkdirSync('/workspace/bun-dir', { recursive: true });
    const shell = createPosixShell({ vfs });

    const npmInit = await shell.execute('cd /workspace/npm-dir && npm init');
    assert.strictEqual(npmInit.code, 0);
    assert.strictEqual(npmInit.stdout, 'Wrote to /workspace/npm-dir/package.json\n');
    const npmPkg = JSON.parse(vfs.readFileSync('/workspace/npm-dir/package.json', 'utf8'));
    assert.strictEqual(npmPkg.name, 'npm-dir');
    assert.strictEqual(npmPkg.license, 'ISC');

    const pnpmInit = await shell.execute('cd /workspace/pnpm-dir && pnpm init');
    assert.strictEqual(pnpmInit.code, 0);
    assert.strictEqual(pnpmInit.stdout, 'Wrote to /workspace/pnpm-dir/package.json\n');
    const pnpmPkg = JSON.parse(vfs.readFileSync('/workspace/pnpm-dir/package.json', 'utf8'));
    assert.strictEqual(pnpmPkg.name, 'pnpm-dir');
    assert.strictEqual(pnpmPkg.license, undefined);

    const bunInit = await shell.execute('cd /workspace/bun-dir && bun init');
    assert.strictEqual(bunInit.code, 0);
    assert.strictEqual(
      bunInit.stdout,
      'Done! A package.json file was created in /workspace/bun-dir\n'
    );
    assert.ok(vfs.existsSync('/workspace/bun-dir/package.json'));
    assert.ok(vfs.existsSync('/workspace/bun-dir/index.ts'));
    assert.ok(vfs.existsSync('/workspace/bun-dir/tsconfig.json'));
  });

  await test('bun pm ls and pnpm exec/dlx wrapper delegation remain intact', async () => {
    const vfs = createVfs({
      '/workspace/package.json': JSON.stringify({
        name: 'wrap-app',
        dependencies: { demo: '1.2.3' }
      })
    });
    const shell = createPosixShell({ vfs });

    const pmLs = await shell.execute('bun pm ls');
    assert.strictEqual(pmLs.code, 0);
    assert.ok(pmLs.stdout.includes('demo@1.2.3'));

    const execMissing = await shell.execute('pnpm exec');
    assert.strictEqual(execMissing.code, 1);
    assert.strictEqual(execMissing.stderr, 'pnpm: exec requires a command\n');

    const execOk = await shell.execute('pnpm exec echo from-exec');
    assert.strictEqual(execOk.code, 0);
    assert.strictEqual(execOk.stdout.trim(), 'from-exec');

    const dlxOk = await shell.execute('pnpm dlx echo from-dlx');
    assert.strictEqual(dlxOk.code, 0);
    assert.strictEqual(dlxOk.stdout.trim(), 'from-dlx');
  });

  console.log('\n' + '─'.repeat(78));
  if (failures.length === 0) {
    console.log(`Shell JS Runtime Dispatch Tests Complete: ${passed} passed, 0 failed`);
    process.exit(0);
  }
  console.log(
    `Shell JS Runtime Dispatch Tests Complete: ${passed} passed, ${failures.length} failed`
  );
  for (const f of failures) {
    console.log(`  ✗ ${f.name}: ${f.err && f.err.message ? f.err.message : f.err}`);
  }
  process.exit(1);
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});
