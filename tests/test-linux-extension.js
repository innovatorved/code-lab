#!/usr/bin/env node
'use strict';

/**
 * Real Linux Terminal Extension Suite (`@innovatorved/code-lab/extensions/linux`)
 *
 * Runs headless against a stubbed unkernel SDK (no wasm, no JSPI needed):
 * 1. Option validation (`parseLinuxOptions`) and the Zod mirror in `schemas`
 * 2. LinuxController: boot, unsupported/error fallback, file sync path safety,
 *    setup/check/timeout, snapshot + reset, pty sessions, dispose
 * 3. Workbench integration: `language: 'sh'` steps verified by `check`
 * 4. XtermTerminalEngine raw mode (bundled on the fly from src/)
 *
 * The real-kernel path is covered by tests/browser/linux.spec.ts.
 */

const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { execFileSync } = require('node:child_process');
const { loadCodeLab, DIST, ROOT } = require('./helpers/load');

const CodeLab = loadCodeLab();
const linuxMod = require(path.join(DIST, 'extensions', 'linux.js'));
const schemas = require(path.join(DIST, 'schemas.js'));

let passed = 0;
const failures = [];

async function test(name, fn) {
  try {
    await fn();
    passed++;
    console.log(`  \x1b[32m✓\x1b[0m ${name}`);
  } catch (err) {
    failures.push({ name, err });
    console.log(`  \x1b[31m✗\x1b[0m ${name}`);
    console.log(`    ${err && err.message ? err.message : err}`);
  }
}

const tick = () => new Promise((r) => setTimeout(r, 0));

/**
 * Minimal in-memory stand-in for an unkernel VM. Files written with the extension's
 * batched base64 write idiom land in `fsMap` with tracked stat metadata; `check`
 * scripts are resolved by `checks`.
 */
function createFakeSdk({ supported = true, failBoot = false } = {}) {
  const state = {
    kernels: [],
    createOpts: [],
    snapshots: 0,
    checks: new Map(),
    hangScripts: new Set()
  };

  let nextInode = 1000;
  let metaSeq = 1;

  function makeTrackedFs(initialFiles, initialMeta) {
    const metaMap = new Map(
      initialMeta ? Array.from(initialMeta.entries(), ([k, v]) => [k, { ...v }]) : []
    );
    const fsMap = new Map();
    const rawSet = Map.prototype.set.bind(fsMap);
    const rawDelete = Map.prototype.delete.bind(fsMap);
    if (initialFiles) {
      for (const [k, v] of initialFiles.entries()) {
        rawSet(k, v);
        if (!metaMap.has(k)) {
          metaSeq++;
          metaMap.set(k, {
            size: Buffer.byteLength(String(v ?? ''), 'utf8'),
            inode: nextInode++,
            mtime: 1700000000 + metaSeq,
            ctime: 1700000000 + metaSeq,
            mtimeNs: `2026-12-25 00:00:00.${String(metaSeq).padStart(9, '0')} +0000`
          });
        }
      }
    }
    fsMap.set = (key, value) => {
      const str = String(value ?? '');
      const prev = metaMap.get(key);
      metaSeq++;
      metaMap.set(key, {
        size: Buffer.byteLength(str, 'utf8'),
        inode: prev ? prev.inode : nextInode++,
        mtime: 1700000000 + metaSeq,
        ctime: 1700000000 + metaSeq,
        mtimeNs: `2026-12-25 00:00:00.${String(metaSeq).padStart(9, '0')} +0000`
      });
      return rawSet(key, str);
    };
    fsMap.delete = (key) => {
      metaMap.delete(key);
      return rawDelete(key);
    };
    return { fsMap, metaMap };
  }

  function makeVm(initialFiles, initialMeta) {
    const { fsMap, metaMap } = makeTrackedFs(initialFiles, initialMeta);
    const vm = {
      fsMap,
      metaMap,
      extraDirs: new Set(),
      corruptManifestFor: new Set(),
      chmodded: new Set(),
      fetchedBatches: [],
      calls: [],
      stopped: false,
      ptys: [],
      setFileMeta(filePath, patch) {
        const cur = metaMap.get(filePath);
        if (cur) metaMap.set(filePath, { ...cur, ...patch });
      },
      async exec(file, args = [], opts = {}) {
        vm.calls.push({ file, args, opts });
        if (file === 'sh' && args[0] === '-c' && /base64 -d > "\$p"/.test(args[1])) {
          const input =
            opts.input instanceof Uint8Array
              ? Buffer.from(opts.input).toString('utf8')
              : String(opts.input ?? '');
          const lines = input.split('\n');
          const doChmod = /chmod a\+r "\$p"/.test(args[1]);
          let idx = 0;
          while (idx < lines.length) {
            const p = lines[idx++];
            if (!p) continue;
            const b64Parts = [];
            while (idx < lines.length && lines[idx] !== '.') {
              b64Parts.push(lines[idx++]);
            }
            if (idx < lines.length && lines[idx] === '.') idx++;
            const decoded = Buffer.from(b64Parts.join(''), 'base64').toString('utf8');
            fsMap.set(p, decoded);
            if (doChmod) vm.chmodded.add(p);
          }
          return { stdout: '', stderr: '', exitCode: 0, signal: null };
        }
        if (file === 'sh' && args[0] === '-c' && /cat > "\$1"/.test(args[1])) {
          const input =
            opts.input instanceof Uint8Array
              ? Buffer.from(opts.input).toString('utf8')
              : String(opts.input ?? '');
          fsMap.set(args[3], input);
          return { stdout: '', stderr: '', exitCode: 0, signal: null };
        }
        if (file === 'sh' && args[0] === '-c' && /find \. /.test(args[1])) {
          const wsDir = String(args[3] || '/workspace').replace(/\/+$/, '');
          const prefix = wsDir + '/';
          const lines = [];
          const seenDirs = new Set();
          for (const dir of vm.extraDirs) {
            if (
              !dir ||
              dir.startsWith('.git/') ||
              dir.startsWith('node_modules/') ||
              dir.startsWith('.codelab/')
            )
              continue;
            if (!seenDirs.has(dir)) {
              seenDirs.add(dir);
              lines.push(`D\t./${dir}`);
            }
          }
          for (const key of fsMap.keys()) {
            if (!key.startsWith(prefix)) continue;
            const rel = key.slice(prefix.length);
            if (
              !rel ||
              rel.startsWith('.git/') ||
              rel.startsWith('node_modules/') ||
              rel.startsWith('.codelab/')
            )
              continue;
            const parts = rel.split('/');
            for (let i = 1; i < parts.length; i++) {
              const d = parts.slice(0, i).join('/');
              if (!seenDirs.has(d)) {
                seenDirs.add(d);
                lines.push(`D\t./${d}`);
              }
            }
            if (vm.corruptManifestFor.has(rel)) {
              lines.push(`F\t./${rel}`);
            } else {
              const m = metaMap.get(key);
              const fp = `${m.inode}|${m.mtime}|${m.ctime}|${m.mtimeNs}`;
              lines.push(`F\t${m.size}\t${fp}\t./${rel}`);
            }
          }
          return {
            stdout: lines.join('\n') + (lines.length ? '\n' : ''),
            stderr: '',
            exitCode: 0,
            signal: null
          };
        }
        if (file === 'sh' && args[0] === '-c' && /base64 < "\$rel"/.test(args[1])) {
          const wsDir = String(args[3] || '/workspace').replace(/\/+$/, '');
          const prefix = wsDir + '/';
          const input =
            opts.input instanceof Uint8Array
              ? Buffer.from(opts.input).toString('utf8')
              : String(opts.input ?? '');
          const requested = input.split('\n').filter(Boolean);
          vm.fetchedBatches.push(requested);
          const out = [];
          for (const rel of requested) {
            const full = prefix + rel;
            if (!fsMap.has(full)) continue;
            const b64 = Buffer.from(fsMap.get(full), 'utf8').toString('base64');
            out.push(`OK\t${rel}\n${b64}\n.\n`);
          }
          return { stdout: out.join(''), stderr: '', exitCode: 0, signal: null };
        }
        if (file === 'sh' && args[0] === '-c' && /mkdir -p "\$1"/.test(args[1])) {
          return { stdout: '', stderr: '', exitCode: 0, signal: null };
        }
        if (file === 'cat') {
          return fsMap.has(args[0])
            ? { stdout: fsMap.get(args[0]), stderr: '', exitCode: 0, signal: null }
            : {
                stdout: '',
                stderr: `cat: ${args[0]}: No such file or directory\n`,
                exitCode: 1,
                signal: null
              };
        }
        if (file === 'poweroff') return { stdout: '', stderr: '', exitCode: 0, signal: null };
        if (file === 'sh' && args[0] === '-c') {
          const script = args[1];
          if (state.hangScripts.has(script)) {
            return new Promise((_resolve, reject) => {
              opts.signal.addEventListener('abort', () => {
                const e = new Error('aborted');
                e.name = 'AbortError';
                reject(e);
              });
            });
          }
          const fn = state.checks.get(script);
          const r = fn ? fn(fsMap) : { exitCode: 0, stdout: '' };
          return {
            stdout: r.stdout || '',
            stderr: r.stderr || '',
            exitCode: r.exitCode,
            signal: null
          };
        }
        return { stdout: '', stderr: `${file}: not found\n`, exitCode: 127, signal: null };
      },
      async spawn(_file, _args, opts = {}) {
        let controller;
        const output = new ReadableStream({
          start(c) {
            controller = c;
          }
        });
        let endResolve;
        let closed = false;
        const pty = {
          output,
          cols: opts.cols,
          rows: opts.rows,
          written: [],
          ended: new Promise((r) => {
            endResolve = r;
          }),
          async write(d) {
            pty.written.push(String(d));
            if (d === 'echo hi\r') pty.emit('hi\r\n$ ');
          },
          resize(c, r) {
            pty.cols = c;
            pty.rows = r;
          },
          kill() {},
          async close() {
            if (closed) return;
            closed = true;
            controller.close();
            endResolve();
          },
          emit(text) {
            if (!closed) controller.enqueue(new TextEncoder().encode(text));
          }
        };
        vm.ptys.push(pty);
        setTimeout(() => pty.emit('$ '), 0);
        return pty;
      },
      async snapshot() {
        state.snapshots++;
        return {
          id: state.snapshots,
          files: new Map(fsMap),
          meta: new Map(Array.from(metaMap.entries(), ([k, v]) => [k, { ...v }]))
        };
      },
      stop() {
        vm.stopped = true;
      }
    };
    return vm;
  }

  const sdk = {
    async checkSupport() {
      return supported
        ? { ok: true }
        : { ok: false, problems: ['WebAssembly JSPI is not available'] };
    },
    async createKernel(opts) {
      state.createOpts.push(opts);
      if (failBoot) throw new Error('distro fetch failed: 404');
      const vm = makeVm(opts.restore && opts.restore.files, opts.restore && opts.restore.meta);
      state.kernels.push(vm);
      return vm;
    }
  };
  return { sdk, state };
}

function fakeTerminal() {
  return {
    out: '',
    onData: null,
    xterm: { cols: 100, rows: 30 },
    writeRaw(d) {
      this.out += typeof d === 'string' ? d : new TextDecoder().decode(d);
    }
  };
}

function makeContainer() {
  return {
    appendChild: () => {},
    removeChild: () => {},
    querySelector: () => null,
    querySelectorAll: () => [],
    addEventListener: () => {},
    removeEventListener: () => {},
    style: {},
    innerHTML: ''
  };
}

const DISTRO = '/linux/alpine.erofs';

(async () => {
  console.log('\n════════════════════════════════════════════════════════════════════════════');
  console.log('   Real Linux Terminal Extension (unkernel) Suite');
  console.log('════════════════════════════════════════════════════════════════════════════\n');

  console.log('--- Suite 1: Module Surface, Options & Schemas ---');

  await test('extension exports the canonical symbols and stays Zod-free', () => {
    assert.equal(typeof linuxMod.linuxExtension, 'function');
    assert.equal(typeof linuxMod.createLinuxExtension, 'function');
    assert.equal(typeof linuxMod.LinuxController, 'function');
    assert.equal(typeof linuxMod.isSafeWorkspacePath, 'function');
    assert.match(
      linuxMod.DEFAULT_UNKERNEL_SDK_URL,
      /^https:\/\/cdn\.jsdelivr\.net\/npm\/unkernel@0\.3\.0-261202-b033dc7\/dist\/web\.mjs$/
    );
    const src = fs.readFileSync(path.join(DIST, 'extensions', 'linux.js'), 'utf8');
    assert.ok(!/ZodError|\$ZodType/.test(src), 'dist/extensions/linux.js must not bundle zod');
    assert.ok(!/unkernel\.wasm/.test(src), 'the unkernel SDK must be loaded lazily, not bundled');
  });

  await test('plugin form validates options eagerly and carries metadata', () => {
    const plugin = linuxMod.linuxExtension({ distroUrl: DISTRO });
    assert.equal(typeof plugin, 'function');
    assert.equal(plugin.extensionName, 'linux');
    assert.equal(plugin.languageId, 'sh');
    assert.throws(
      () => linuxMod.linuxExtension({ distroUrl: 'http://evil.example/a.erofs' }),
      /distroUrl/
    );
  });

  await test('unsafe asset URLs are rejected (http, javascript, data, protocol-relative, whitespace)', () => {
    for (const bad of [
      'http://x/a',
      'javascript:alert(1)',
      'data:text/plain,x',
      '//evil.example/x',
      'https://x/a b',
      '/a\\b',
      ''
    ]) {
      assert.throws(
        () => new linuxMod.LinuxController({ distroUrl: bad, sdk: {} }),
        /distroUrl/,
        bad
      );
      assert.throws(
        () => new linuxMod.LinuxController({ distroUrl: DISTRO, sdkUrl: bad, sdk: {} }),
        /sdkUrl/,
        bad
      );
    }
    for (const good of [
      '/linux/alpine.erofs',
      './a.erofs',
      '../a.erofs',
      'https://cdn.example.com/a.erofs'
    ]) {
      assert.doesNotThrow(() => new linuxMod.LinuxController({ distroUrl: good, sdk: {} }), good);
    }
  });

  await test('option defaults and range/shape checks', () => {
    const c = new linuxMod.LinuxController({ distroUrl: DISTRO, sdk: {} });
    assert.equal(c.options.memoryMiB, 256);
    assert.equal(c.options.workspaceDir, '/workspace');
    assert.equal(c.options.persist, 'none');
    assert.equal(c.options.network, false);
    assert.equal(c.options.defaultTimeoutMs, 15000);
    assert.equal(c.status, 'idle');
    assert.throws(
      () => new linuxMod.LinuxController({ distroUrl: DISTRO, memoryMiB: 8 }),
      /memoryMiB/
    );
    assert.throws(
      () => new linuxMod.LinuxController({ distroUrl: DISTRO, network: true }),
      /network/
    );
    assert.throws(
      () => new linuxMod.LinuxController({ distroUrl: DISTRO, workspaceDir: '/a/../etc' }),
      /workspaceDir/
    );
    assert.throws(
      () => new linuxMod.LinuxController({ distroUrl: DISTRO, workspaceDir: 'rel' }),
      /workspaceDir/
    );
    assert.throws(
      () =>
        new linuxMod.LinuxController({
          distroUrl: DISTRO,
          lessonMounts: { '/lab': { '../x': 'a' } }
        }),
      /lesson file name/
    );
    assert.throws(
      () => new linuxMod.LinuxController({ distroUrl: DISTRO, lessonMounts: { lab: { a: 'a' } } }),
      /absolute guest path/
    );
    assert.throws(
      () => new linuxMod.LinuxController({ distroUrl: DISTRO, persist: 'disk' }),
      /persist/
    );
  });

  await test('isSafeWorkspacePath blocks traversal, absolute paths, NUL and backslashes', () => {
    const ok = linuxMod.isSafeWorkspacePath;
    assert.equal(ok('script.sh'), true);
    assert.equal(ok('dir/sub/file.txt'), true);
    for (const bad of [
      '',
      '/etc/passwd',
      '../x',
      'a/../../x',
      'a/./b',
      'a//b',
      'a\\b',
      'a\u0000b'
    ]) {
      assert.equal(ok(bad), false, JSON.stringify(bad));
    }
  });

  await test('schemas: sh language, step setup/check/timeoutMs, Linux options mirror', () => {
    assert.equal(schemas.LanguageIdSchema.safeParse('sh').success, true);
    const step = schemas.GuidedStepSchema.safeParse({
      id: 's',
      title: 't',
      instructions: 'x',
      setup: 'touch /a',
      check: 'test -f /a',
      timeoutMs: 5000
    });
    assert.equal(step.success, true);
    assert.equal(
      schemas.GuidedStepSchema.safeParse({
        id: 's',
        title: 't',
        instructions: 'x',
        timeoutMs: 999999
      }).success,
      false
    );
    assert.equal(
      schemas.LinuxExtensionOptionsSchema.safeParse({ distroUrl: DISTRO }).success,
      true
    );
    assert.equal(
      schemas.LinuxExtensionOptionsSchema.safeParse({ distroUrl: 'http://x/a' }).success,
      false
    );
    assert.equal(
      schemas.LinuxExtensionOptionsSchema.safeParse({ distroUrl: DISTRO, network: true }).success,
      false
    );
    assert.equal(typeof schemas.parseLinuxOptions, 'function');
    assert.equal(schemas.UNKERNEL_VERSION, linuxMod.UNKERNEL_VERSION);
  });

  console.log('\n--- Suite 2: LinuxController against a stubbed kernel ---');

  await test('boot reaches ready, prepares the workspace as root and takes a base snapshot', async () => {
    const { sdk, state } = createFakeSdk();
    const statuses = [];
    const c = linuxMod.linuxExtension(null, {
      distroUrl: DISTRO,
      sdk,
      autoBoot: false,
      onStatus: (e) => statuses.push(e.status)
    });
    assert.equal(c.status, 'idle');
    assert.equal(await c.boot(), true);
    assert.equal(await c.ready, true);
    assert.equal(c.status, 'ready');
    assert.deepEqual(statuses, ['booting', 'ready']);
    assert.equal(state.createOpts[0].distro, DISTRO);
    assert.equal(state.createOpts[0].worker, true);
    assert.equal(state.createOpts[0].memoryMiB, 256);
    const prep = state.kernels[0].calls[0];
    assert.equal(prep.opts.user, 'root');
    assert.deepEqual(prep.args.slice(2), ['sh', '/workspace']);
    assert.equal(state.snapshots, 1);
    assert.equal(c.boot(), c.boot(), 'boot() is idempotent');
    assert.match(c.label, /Alpine · ready/);
  });

  await test('browsers without JSPI get status "unsupported" and exec refuses', async () => {
    const { sdk, state } = createFakeSdk({ supported: false });
    const c = new linuxMod.LinuxController({ distroUrl: DISTRO, sdk });
    assert.equal(await c.boot(), false);
    assert.equal(c.status, 'unsupported');
    assert.deepEqual(c.problems, ['WebAssembly JSPI is not available']);
    assert.equal(state.kernels.length, 0, 'no kernel must be created');
    assert.match(c.label, /Simulated shell/);
    await assert.rejects(() => c.exec('ls'), /unavailable \(unsupported\)/);
  });

  await test('boot failures surface as status "error" with the message', async () => {
    const { sdk } = createFakeSdk({ failBoot: true });
    const c = new linuxMod.LinuxController({ distroUrl: DISTRO, sdk });
    assert.equal(await c.boot(), false);
    assert.equal(c.status, 'error');
    assert.match(c.lastError, /404/);
  });

  await test('sdk loader functions are awaited (lazy SDK seam)', async () => {
    const { sdk } = createFakeSdk();
    let loads = 0;
    const c = new linuxMod.LinuxController({
      distroUrl: DISTRO,
      sdk: async () => {
        loads++;
        return sdk;
      }
    });
    assert.equal(await c.boot(), true);
    await c.reset();
    assert.equal(loads, 1);
  });

  await test('syncFiles writes changed files only, skips .git/.codelab and rejects traversal', async () => {
    const { sdk, state } = createFakeSdk();
    const c = new linuxMod.LinuxController({ distroUrl: DISTRO, sdk });
    await c.boot();
    const fsMap = state.kernels[0].fsMap;
    assert.equal(
      await c.syncFiles({
        'run.sh': 'echo 1',
        'docs/a.md': '# a',
        '.git/HEAD': 'ref',
        '.codelab/settings.json': '{}'
      }),
      2
    );
    assert.equal(fsMap.get('/workspace/run.sh'), 'echo 1');
    assert.equal(fsMap.get('/workspace/docs/a.md'), '# a');
    assert.ok(!fsMap.has('/workspace/.git/HEAD'));
    assert.equal(await c.syncFiles({ 'run.sh': 'echo 1' }), 0, 'unchanged files are skipped');
    assert.equal(await c.syncFiles({ 'run.sh': 'echo 2' }), 1);
    const writeCalls = state.kernels[0].calls.filter((x) => /base64 -d > "\$p"/.test(x.args[1]));
    assert.equal(writeCalls.length, 2, 'each multi-file syncFiles runs in 1 batched vm.exec call');
    const writeCall = writeCalls.pop();
    assert.ok(
      String(writeCall.opts.input).includes('/workspace/run.sh\n'),
      'path is passed over stdin, never interpolated into shell'
    );
    assert.ok(
      !String(writeCall.args[1]).includes('/workspace/run.sh'),
      'path is never interpolated into shell command'
    );
    assert.equal(writeCall.opts.user, undefined, 'workspace files are written as the default user');
    const callsBeforeReject = state.kernels[0].calls.length;
    await assert.rejects(
      () => c.syncFiles({ 'valid.sh': 'echo ok', '../etc/passwd': 'x' }),
      /unsafe workspace path/
    );
    assert.equal(
      state.kernels[0].calls.length,
      callsBeforeReject,
      'unsafe paths are rejected before invoking the VM'
    );
    assert.ok(
      !fsMap.has('/workspace/valid.sh'),
      'no files are written when batch contains an unsafe path'
    );
    await assert.rejects(() => c.syncFiles({ '/etc/passwd': 'x' }), /unsafe workspace path/);
    assert.equal(await c.readFile('run.sh'), 'echo 2');
    assert.equal(await c.readFile('missing.sh'), null);
    await assert.rejects(() => c.readFile('../x'), /unsafe/);
  });

  await test('pullWorkspaceFiles reads guest-created files and onWorkspaceActivity fires on fast & delayed PTY output', async () => {
    const { sdk, state } = createFakeSdk();
    const c = new linuxMod.LinuxController({ distroUrl: DISTRO, sdk });
    await c.boot();
    const vm = state.kernels[0];
    vm.fsMap.set('/workspace/echo.txt', '');
    vm.fsMap.set('/workspace/sub/note.md', 'hi');
    vm.fsMap.set('/workspace/.git/HEAD', 'ref: refs/heads/main');

    const pulled = await c.pullWorkspaceFiles();
    assert.deepEqual(pulled.folders, ['sub']);
    assert.deepEqual(pulled.files, { 'echo.txt': '', 'sub/note.md': 'hi' });

    let hits = 0;
    const unsub = c.onWorkspaceActivity(() => {
      hits++;
    });
    const term = fakeTerminal();
    const id = c.attachTerminal(term);
    await new Promise((r) => setTimeout(r, 20));

    // Ordinary keystrokes without Enter must not trigger workspace pulls
    term.onData('t');
    term.onData('o');
    await new Promise((r) => setTimeout(r, 360));
    assert.equal(hits, 0, 'typing without Enter must not fire workspace activity');

    // Submitting a command triggers a pull, and delayed output (slow command finishing) triggers another
    await c.sendInput(id, 'sleep 1 && touch slow.txt\r');
    await new Promise((r) => setTimeout(r, 380));
    assert.equal(hits, 1, 'submitting a command fires initial debounced pull');

    vm.ptys[0].emit('$ ');
    await new Promise((r) => setTimeout(r, 380));
    assert.equal(hits, 2, 'delayed PTY output after command completion fires follow-up pull');

    unsub();
    await c.dispose();
  });

  await test('lessonMounts are written into the guest as root in 1 batched call after boot', async () => {
    const { sdk, state } = createFakeSdk();
    const c = new linuxMod.LinuxController({
      distroUrl: DISTRO,
      sdk,
      lessonMounts: {
        '/lab': { 'notes.txt': 'hello', data: { 'a.csv': '1,2' } },
        '/opt/lab': { 'cfg.json': '{"a":1}' }
      }
    });
    await c.boot();
    const vm = state.kernels[0];
    assert.equal(vm.fsMap.get('/lab/notes.txt'), 'hello');
    assert.equal(vm.fsMap.get('/lab/data/a.csv'), '1,2');
    assert.equal(vm.fsMap.get('/opt/lab/cfg.json'), '{"a":1}');
    assert.ok(
      vm.chmodded.has('/lab/notes.txt') &&
        vm.chmodded.has('/lab/data/a.csv') &&
        vm.chmodded.has('/opt/lab/cfg.json'),
      'lesson mounts preserve chmod a+r'
    );
    const mountCalls = vm.calls.filter((x) => /base64 -d > "\$p"/.test(x.args[1]));
    assert.equal(mountCalls.length, 1, 'all lessonMounts are written in 1 batched vm.exec call');
    assert.equal(mountCalls[0].opts.user, 'root');
  });

  await test('O(1) regression: 50-file workspace pull uses 1 vm.exec steady-state and 2 vm.exec on 10 modified files', async () => {
    const { sdk, state } = createFakeSdk();
    const c = new linuxMod.LinuxController({ distroUrl: DISTRO, sdk });
    await c.boot();
    const vm = state.kernels[0];

    // Seed 50 workspace files + excluded/oversized files
    const expectedFiles = {};
    for (let i = 0; i < 50; i++) {
      const rel = `dir${i % 5}/file-${i}.txt`;
      const body =
        i % 7 === 0 ? `line1\n.\nOK\tfake\nutf8 € 🚀 ${i}\n` : i === 0 ? '' : `content-${i}\n`;
      vm.fsMap.set(`/workspace/${rel}`, body);
      expectedFiles[rel] = body;
    }
    vm.fsMap.set('/workspace/oversized.bin', 'x'.repeat(524289));
    vm.fsMap.set('/workspace/.git/HEAD', 'ref: refs/heads/main');
    vm.fsMap.set('/workspace/node_modules/pkg/index.js', 'module.exports = 1;');
    vm.fsMap.set('/workspace/.codelab/state.json', '{}');

    // 1) Initial pull: 1 manifest + 1 batched fetch = 2 vm.exec calls
    const callsBeforeInit = vm.calls.length;
    const initPull = await c.pullWorkspaceFiles();
    const initExecs = vm.calls.length - callsBeforeInit;
    assert.equal(initExecs, 2, `initial 50-file pull must take 2 vm.exec calls, got ${initExecs}`);
    assert.ok(
      !vm.calls[callsBeforeInit].args[1].includes('wc -c'),
      'manifest must not fork wc -c per file'
    );
    assert.deepEqual(initPull.files, expectedFiles);
    assert.equal(initPull.folders.length, 5);
    assert.equal(vm.fetchedBatches.length, 1);
    assert.equal(vm.fetchedBatches[0].length, 50);

    // 2) Steady-state pull (no changes): exactly 1 vm.exec call, 0 file body transfers
    const callsBeforeSteady = vm.calls.length;
    const batchesBeforeSteady = vm.fetchedBatches.length;
    const steadyPull = await c.pullWorkspaceFiles();
    assert.equal(
      vm.calls.length - callsBeforeSteady,
      1,
      'steady-state 50-file pull must execute in exactly 1 vm.exec call'
    );
    assert.equal(
      vm.fetchedBatches.length,
      batchesBeforeSteady,
      'steady-state pull must transfer zero file bodies'
    );
    assert.deepEqual(steadyPull, initPull);

    // 3) Modify 10 of 50 files: exactly 2 vm.exec calls, transferring ONLY the 10 changed files
    for (let i = 0; i < 10; i++) {
      const rel = `dir${i % 5}/file-${i}.txt`;
      const updated = `updated-body-${i}\n.\n`;
      vm.fsMap.set(`/workspace/${rel}`, updated);
      expectedFiles[rel] = updated;
    }
    const callsBeforeDelta = vm.calls.length;
    const deltaPull = await c.pullWorkspaceFiles();
    assert.equal(
      vm.calls.length - callsBeforeDelta,
      2,
      '10-file delta pull must execute in exactly 2 vm.exec calls'
    );
    assert.equal(
      vm.fetchedBatches[vm.fetchedBatches.length - 1].length,
      10,
      'delta pull must transfer only the 10 changed files'
    );
    assert.deepEqual(deltaPull.files, expectedFiles);

    // 4) Same-second mtime collision with inode/ctime change still triggers re-fetch
    const sameSecRel = 'dir0/file-0.txt';
    const prevMeta = vm.metaMap.get(`/workspace/${sameSecRel}`);
    const sameLenBody = 'UPDATED-BODY-0\n.\n'; // identical byte length
    vm.fsMap.set(`/workspace/${sameSecRel}`, sameLenBody);
    vm.setFileMeta(`/workspace/${sameSecRel}`, {
      mtime: prevMeta.mtime,
      mtimeNs: prevMeta.mtimeNs,
      inode: prevMeta.inode + 1
    });
    expectedFiles[sameSecRel] = sameLenBody;
    const sameSecPull = await c.pullWorkspaceFiles();
    assert.equal(sameSecPull.files[sameSecRel], sameLenBody);
    assert.deepEqual(vm.fetchedBatches[vm.fetchedBatches.length - 1], [sameSecRel]);

    // 5) Missing/unparseable metadata falls back to fetching the file
    vm.corruptManifestFor.add(sameSecRel);
    const corruptPull = await c.pullWorkspaceFiles();
    assert.equal(corruptPull.files[sameSecRel], sameLenBody);
    assert.deepEqual(vm.fetchedBatches[vm.fetchedBatches.length - 1], [sameSecRel]);
    vm.corruptManifestFor.delete(sameSecRel);

    // 6) Multi-file syncFiles writes 20 files in 1 vm.exec call and invalidates pull cache for affected files
    const syncPayload = {};
    for (let i = 0; i < 20; i++) {
      syncPayload[`batch/f${i}.sh`] = `echo ${i}\n`;
    }
    const callsBeforeSync = vm.calls.length;
    const syncedCount = await c.syncFiles(syncPayload);
    assert.equal(syncedCount, 20);
    assert.equal(
      vm.calls.length - callsBeforeSync,
      1,
      '20-file syncFiles must execute in 1 vm.exec call'
    );
    // Re-syncing one existing cached file invalidates its pull cache entry
    await c.syncFiles({ [sameSecRel]: 'from-host-sync\n' });
    const postSyncPull = await c.pullWorkspaceFiles();
    assert.equal(postSyncPull.files[sameSecRel], 'from-host-sync\n');
    assert.ok(
      vm.fetchedBatches[vm.fetchedBatches.length - 1].includes(sameSecRel),
      'syncFiles must invalidate pull cache for written files'
    );

    // 7) Reset clears pull metadata cache so post-reset pull reflects restored VM state
    await c.reset();
    const restoredVm = state.kernels[state.kernels.length - 1];
    restoredVm.fsMap.set(`/workspace/${sameSecRel}`, 'restored-content');
    const postResetPull = await c.pullWorkspaceFiles();
    assert.deepEqual(postResetPull.files, { [sameSecRel]: 'restored-content' });
    assert.equal(
      restoredVm.fetchedBatches.length,
      1,
      'pull after reset must fetch from restored VM without stale cache'
    );
  });

  await test('workbench _linuxPullWorkspace reconciles additions, edits, deletions and removed empty folders', async () => {
    const { sdk, state } = createFakeSdk();
    const wb = new CodeLab.CodeLabWorkbench(makeContainer(), {
      labId: 'linux-test-reconcile',
      lang: 'sh',
      mode: 'sandbox',
      files: { 'keep.sh': 'echo keep\n', 'old/remove.sh': 'echo old\n' }
    });
    wb.use(linuxMod.linuxExtension({ distroUrl: DISTRO, sdk }));
    assert.equal(await wb.linux.ready, true);
    for (let i = 0; i < 10; i++) await tick();

    const vm = state.kernels[state.kernels.length - 1];
    vm.extraDirs.add('empty-dir');
    await wb._linuxPullWorkspace();
    assert.equal(wb.files['keep.sh'], 'echo keep\n');
    assert.equal(wb.files['old/remove.sh'], 'echo old\n');
    assert.equal(wb.folders.has('old'), true);
    assert.equal(wb.folders.has('empty-dir'), true);

    // Delete file and remove empty folder in guest
    vm.fsMap.delete('/workspace/old/remove.sh');
    vm.extraDirs.delete('empty-dir');
    vm.fsMap.set('/workspace/keep.sh', 'echo updated\n');
    await wb._linuxPullWorkspace();

    assert.equal(wb.files['keep.sh'], 'echo updated\n');
    assert.equal('old/remove.sh' in wb.files, false, 'deleted file is pruned from wb.files');
    assert.equal(wb.models.has('old/remove.sh'), false, 'deleted file model is disposed');
    assert.equal(wb.folders.has('old'), false, 'removed parent folder is pruned from wb.folders');
    assert.equal(
      wb.folders.has('empty-dir'),
      false,
      'removed empty folder is pruned from wb.folders'
    );
    wb.destroy();
    for (let i = 0; i < 5; i++) await tick();
  });

  if (process.platform !== 'win32') {
    await test('real POSIX sh execution: manifest, batched delta pull, and batched writes work end-to-end', async () => {
      const { spawnSync } = require('node:child_process');
      const tmpRoot = fs.mkdtempSync(path.join(os.tmpdir(), 'codelab-linux-realsh-'));
      const wsDir = path.join(tmpRoot, 'workspace');
      const lessonDir = path.join(tmpRoot, 'lab');
      const calls = [];
      const realShSdk = {
        async checkSupport() {
          return { ok: true };
        },
        async createKernel() {
          return {
            async exec(file, args = [], opts = {}) {
              calls.push({ file, args, opts });
              if (file === 'poweroff') return { stdout: '', stderr: '', exitCode: 0, signal: null };
              const res = spawnSync(file, args, {
                input: opts.input !== undefined ? opts.input : undefined,
                encoding: 'utf8',
                maxBuffer: 16 * 1024 * 1024
              });
              return {
                stdout: res.stdout || '',
                stderr: res.stderr || '',
                exitCode: typeof res.status === 'number' ? res.status : 1,
                signal: null
              };
            },
            async spawn() {
              throw new Error('unused');
            },
            async snapshot() {
              return { id: 1 };
            },
            stop() {}
          };
        }
      };
      try {
        const c = new linuxMod.LinuxController({
          distroUrl: DISTRO,
          workspaceDir: wsDir,
          lessonMounts: {
            [lessonDir]: { 'README.txt': 'lesson\n.\n€\n', sub: { 'data.csv': '1,2\n' } }
          },
          sdk: realShSdk
        });
        assert.equal(await c.boot(), true);
        assert.equal(fs.readFileSync(path.join(lessonDir, 'README.txt'), 'utf8'), 'lesson\n.\n€\n');
        assert.equal(fs.readFileSync(path.join(lessonDir, 'sub', 'data.csv'), 'utf8'), '1,2\n');

        // Seed ignored dirs, empty dir, oversized file, and normal/tricky files
        fs.mkdirSync(path.join(wsDir, '.git'), { recursive: true });
        fs.writeFileSync(path.join(wsDir, '.git', 'HEAD'), 'ref: refs/heads/main\n');
        fs.mkdirSync(path.join(wsDir, 'node_modules', 'pkg'), { recursive: true });
        fs.writeFileSync(path.join(wsDir, 'node_modules', 'pkg', 'index.js'), 'x');
        fs.mkdirSync(path.join(wsDir, '.codelab'), { recursive: true });
        fs.writeFileSync(path.join(wsDir, '.codelab', 'meta.json'), '{}');
        fs.mkdirSync(path.join(wsDir, 'empty-folder'), { recursive: true });
        fs.writeFileSync(path.join(wsDir, 'too-big.bin'), Buffer.alloc(524289, 65));

        // Sync multiple files in 1 batched call
        const callsBeforeSync = calls.length;
        const written = await c.syncFiles({
          'a.txt': 'hello\n.\nOK\tfake\n🚀\n',
          'empty.txt': '',
          'nested/b.sh': '#!/bin/sh\necho "$HOME"\n'
        });
        assert.equal(written, 3);
        assert.equal(calls.length - callsBeforeSync, 1);

        // Initial pull: 2 calls (manifest + batch fetch)
        const callsBeforePull1 = calls.length;
        const p1 = await c.pullWorkspaceFiles();
        assert.equal(calls.length - callsBeforePull1, 2);
        assert.deepEqual(p1.files, {
          'a.txt': 'hello\n.\nOK\tfake\n🚀\n',
          'empty.txt': '',
          'nested/b.sh': '#!/bin/sh\necho "$HOME"\n'
        });
        assert.ok(p1.folders.includes('empty-folder'));
        assert.ok(p1.folders.includes('nested'));

        // Steady-state pull: 1 call
        const callsBeforePull2 = calls.length;
        const p2 = await c.pullWorkspaceFiles();
        assert.equal(calls.length - callsBeforePull2, 1);
        assert.deepEqual(p2, p1);

        // Edit 1 file on disk: 2 calls
        fs.writeFileSync(path.join(wsDir, 'nested', 'b.sh'), '#!/bin/sh\necho changed\n');
        const callsBeforePull3 = calls.length;
        const p3 = await c.pullWorkspaceFiles();
        assert.equal(calls.length - callsBeforePull3, 2);
        assert.equal(p3.files['nested/b.sh'], '#!/bin/sh\necho changed\n');
        await c.dispose();
      } finally {
        fs.rmSync(tmpRoot, { recursive: true, force: true });
      }
    });
  }

  await test('check passes on exit 0, fails otherwise, and runs as root with the step timeout', async () => {
    const { sdk, state } = createFakeSdk();
    state.checks.set('test -x /workspace/run.sh', (fsMap) => ({
      exitCode: fsMap.get('/workspace/.x') === '1' ? 0 : 1,
      stdout: 'run.sh is not executable\n'
    }));
    const c = new linuxMod.LinuxController({ distroUrl: DISTRO, sdk });
    await c.boot();
    const fail = await c.check('test -x /workspace/run.sh', { files: { 'run.sh': 'echo' } });
    assert.equal(fail.pass, false);
    assert.equal(fail.exitCode, 1);
    assert.match(fail.stdout, /not executable/);
    state.kernels[0].fsMap.set('/workspace/.x', '1');
    const ok = await c.check('test -x /workspace/run.sh');
    assert.equal(ok.pass, true);
    assert.equal(ok.timedOut, false);
    const call = state.kernels[0].calls
      .filter((x) => x.args[1] === 'test -x /workspace/run.sh')
      .pop();
    assert.equal(call.opts.user, 'root');
    assert.equal(call.opts.cwd, '/workspace');
    assert.ok(call.opts.signal, 'an AbortSignal enforces the timeout');
  });

  await test('a hanging check is aborted and reported as timed out', async () => {
    const { sdk, state } = createFakeSdk();
    state.hangScripts.add('sleep 999');
    const c = new linuxMod.LinuxController({ distroUrl: DISTRO, sdk });
    await c.boot();
    const r = await c.check('sleep 999', { timeoutMs: 30 });
    assert.equal(r.pass, false);
    assert.equal(r.timedOut, true);
    assert.match(r.stderr, /Timed out after 30 ms/);
  });

  await test('setup snapshots the machine; reset restores that snapshot, else the fresh boot', async () => {
    const { sdk, state } = createFakeSdk();
    state.checks.set('echo seeded > /lab-state', (fsMap) => {
      fsMap.set('/lab-state', 'seeded');
      return { exitCode: 0 };
    });
    const c = new linuxMod.LinuxController({ distroUrl: DISTRO, sdk });
    await c.boot();
    const r = await c.setup('echo seeded > /lab-state');
    assert.equal(r.pass, true);
    assert.equal(state.snapshots, 2, 'base snapshot + step snapshot');
    state.kernels[0].fsMap.set('/workspace/junk', 'x');
    assert.equal(await c.reset(), true);
    assert.equal(state.kernels[0].stopped, true, 'the old VM is stopped');
    const restored = state.kernels[1];
    assert.equal(state.createOpts[1].restore.id, 2);
    assert.equal(restored.fsMap.get('/lab-state'), 'seeded');
    assert.ok(!restored.fsMap.has('/workspace/junk'));
    c.clearStepSnapshot();
    await c.reset();
    assert.equal(state.createOpts[2].restore.id, 1, 'falls back to the fresh-boot snapshot');
    assert.equal(c.status, 'ready');
  });

  await test('terminal sessions get their own pty with two-way data, resize and reconnect on reset', async () => {
    const { sdk, state } = createFakeSdk();
    const c = new linuxMod.LinuxController({ distroUrl: DISTRO, sdk });
    const term = fakeTerminal();
    const id = c.attachTerminal(term);
    assert.match(term.out, /Booting Linux/);
    await c.ready;
    await tick();
    await tick();
    const pty = state.kernels[0].ptys[0];
    assert.ok(pty, 'pty spawned once the kernel is ready');
    assert.equal(pty.cols, 100);
    assert.equal(pty.rows, 30);
    term.onData('echo hi\r');
    await tick();
    await tick();
    assert.match(term.out, /hi\r\n\$ /);
    c.resizeTerminal(id, 120, 40);
    assert.equal(pty.cols, 120);
    assert.equal(await c.sendInput(id, '\x03'), true);
    assert.equal(pty.written.pop(), '\x03');
    await c.reset();
    await tick();
    await tick();
    assert.match(term.out, /\[machine reset\]/);
    assert.ok(state.kernels[1].ptys[0], 'a new pty is opened on the restored VM');
    assert.equal(c.terminalCount, 1);
    await c.detachTerminal(id);
    assert.equal(c.terminalCount, 0);
    assert.equal(term.onData, null);
  });

  await test('dispose detaches terminals, powers off and stops the VM', async () => {
    const { sdk, state } = createFakeSdk();
    const c = new linuxMod.LinuxController({ distroUrl: DISTRO, sdk });
    await c.boot();
    c.attachTerminal(fakeTerminal());
    await c.dispose();
    const vm = state.kernels[0];
    assert.ok(vm.calls.some((x) => x.file === 'poweroff' && x.opts.user === 'root'));
    assert.equal(vm.stopped, true);
    assert.equal(c.status, 'disposed');
    assert.equal(c.terminalCount, 0);
    await c.dispose();
  });

  console.log('\n--- Suite 3: Workbench integration (language: sh) ---');

  const steps = [
    {
      id: 'make-exec',
      title: 'Make run.sh executable',
      instructions: 'chmod +x run.sh',
      setup: 'echo setup-ran > /tmp/setup',
      check: 'test -x /workspace/run.sh'
    },
    { id: 'second', title: 'Second step', instructions: 'next', check: 'true' }
  ];

  await test('workbench.use(linuxExtension) enables sh, verifies steps via check and auto-advances', async () => {
    const { sdk, state } = createFakeSdk();
    state.checks.set('test -x /workspace/run.sh', (fsMap) => ({
      exitCode: fsMap.get('/workspace/.x') === '1' ? 0 : 1,
      stdout: 'run.sh: not executable\n'
    }));
    state.checks.set('echo setup-ran > /tmp/setup', (fsMap) => {
      fsMap.set('/tmp/setup', 'setup-ran');
      return { exitCode: 0 };
    });
    const wb = new CodeLab.CodeLabWorkbench(makeContainer(), {
      labId: 'linux-test-wb',
      lang: 'sh',
      mode: 'guided',
      steps,
      shStarterFiles: { 'run.sh': '#!/bin/sh\necho hi\n' }
    });
    assert.equal(wb.enabledLanguages.has('sh'), true);
    assert.equal(wb.lang, 'sh');
    wb.use(linuxMod.linuxExtension({ distroUrl: DISTRO, sdk }));
    assert.ok(wb.linux instanceof linuxMod.LinuxController);
    assert.equal(await wb.linux.ready, true);
    for (let i = 0; i < 10; i++) await tick();
    const vm = () => state.kernels[state.kernels.length - 1];
    assert.equal(vm().fsMap.get('/tmp/setup'), 'setup-ran', 'the first step setup runs after boot');
    assert.equal(
      vm().fsMap.get('/workspace/run.sh'),
      '#!/bin/sh\necho hi\n',
      'workspace files are pushed to the guest'
    );

    await wb.verifyCurrentStep();
    assert.equal(wb.lastTestResults.length, 1);
    assert.equal(wb.lastTestResults[0].status, 'fail');
    assert.match(wb.lastTestResults[0].error, /not executable/);
    assert.equal(wb.completedSteps.has('make-exec'), false);
    assert.equal(wb.activeStepIndex, 0);

    vm().fsMap.set('/workspace/.x', '1');
    await wb.verifyCurrentStep();
    assert.equal(wb.lastTestResults[0].status, 'pass');
    assert.equal(wb.completedSteps.has('make-exec'), true);
    assert.equal(wb.activeStepIndex, 1, 'auto-advances to the next step');
    wb.destroy();
    for (let i = 0; i < 5; i++) await tick();
    assert.equal(vm().stopped, true, 'destroy() disposes the machine');
  });

  await test('without JSPI the workbench keeps the simulated shell and explains why verify cannot run', async () => {
    const { sdk } = createFakeSdk({ supported: false });
    const wb = new CodeLab.CodeLabWorkbench(makeContainer(), {
      labId: 'linux-test-unsupported',
      lang: 'sh',
      mode: 'guided',
      steps
    });
    wb.use(linuxMod.linuxExtension({ distroUrl: DISTRO, sdk }));
    assert.equal(await wb.linux.ready, false);
    assert.equal(wb.linux.status, 'unsupported');
    assert.equal(wb._isLinuxTerminalActive(), false);
    await wb.verifyCurrentStep();
    assert.equal(wb.lastTestResults[0].status, 'fail');
    assert.match(wb.lastTestResults[0].error, /Linux is unavailable/);
    wb.destroy();
  });

  await test('sh is accepted by setLanguage/configure and offered next to other languages', () => {
    const wb = new CodeLab.CodeLabWorkbench(makeContainer(), {
      labId: 'linux-test-lang',
      files: { 'index.js': '1', 'a.sh': 'echo' }
    });
    wb.use(
      linuxMod.linuxExtension({
        distroUrl: DISTRO,
        sdk: createFakeSdk().sdk,
        autoBoot: false,
        activate: false
      })
    );
    assert.equal(wb.lang, 'js');
    assert.equal(wb.enabledLanguages.has('sh'), true);
    wb.setLanguage('sh');
    assert.equal(wb.lang, 'sh');
    assert.ok(wb.files['a.sh'], 'shell files carry over');
    wb.destroy();
  });

  await test('transient Linux boot failure clears _bootPromise and recovers via resetLinuxMachine() without jargon', async () => {
    let shouldFail = true;
    const { sdk: baseSdk } = createFakeSdk();
    const flakySdk = {
      async checkSupport() {
        return { ok: true };
      },
      async createKernel(opts) {
        if (shouldFail) throw new Error('transient network timeout');
        return baseSdk.createKernel(opts);
      }
    };

    const attrs = new Map();
    const linuxBtn = {
      style: { display: 'none' },
      textContent: '',
      setAttribute(k, v) {
        attrs.set(k, String(v));
      },
      getAttribute(k) {
        return attrs.get(k) || '';
      }
    };
    const statusTextEl = { textContent: '' };
    const container = {
      ...makeContainer(),
      querySelector(sel) {
        if (sel === '#cl-status-linux') return linuxBtn;
        if (sel === '#cl-status-text') return statusTextEl;
        return null;
      }
    };

    const wb = new CodeLab.CodeLabWorkbench(container, {
      labId: 'linux-recovery-test',
      files: { 'run.sh': 'echo ok\n' }
    });
    wb.use(linuxMod.linuxExtension({ distroUrl: DISTRO, sdk: flakySdk, autoBoot: false }));

    // 1. Initial boot fails transiently
    assert.equal(await wb.linux.boot(), false);
    assert.equal(wb.linux.status, 'error');
    assert.match(wb.linux.lastError, /transient network timeout/);
    wb._updateLinuxStatusItem();
    assert.ok(
      !/JSPI|unkernel/i.test(wb.linux.label),
      `label must not contain jargon: ${wb.linux.label}`
    );
    assert.ok(
      !/JSPI|unkernel/i.test(attrs.get('title') || ''),
      `tooltip must not contain jargon: ${attrs.get('title')}`
    );

    // 2. Retry while still failing surfaces actionable error
    assert.equal(await wb.resetLinuxMachine(), false);
    assert.match(statusTextEl.textContent, /transient network timeout/);
    assert.match(statusTextEl.textContent, /retry/i);

    // 3. Network recovers; one-click resetLinuxMachine() boots cleanly to ready
    shouldFail = false;
    assert.equal(await wb.resetLinuxMachine(), true);
    assert.equal(wb.linux.status, 'ready');
    assert.equal(wb.linux.isReady, true);
    assert.equal(await wb.linux.ready, true);
    wb._updateLinuxStatusItem();
    assert.ok(
      !/JSPI|unkernel/i.test(wb.linux.label),
      `ready label must not contain jargon: ${wb.linux.label}`
    );
    assert.ok(
      !/JSPI|unkernel/i.test(attrs.get('title') || ''),
      `ready tooltip must not contain jargon: ${attrs.get('title')}`
    );

    wb.destroy();
  });

  await test('unsupported browser stays cached on repeated boot/reset and exposes plain-language label/tooltip', async () => {
    let supportChecks = 0;
    const unsupportedSdk = {
      async checkSupport() {
        supportChecks++;
        return { ok: false, problems: ['WebAssembly JSPI is not available'] };
      },
      async createKernel() {
        throw new Error('should not create kernel when unsupported');
      }
    };
    const attrs = new Map();
    const linuxBtn = {
      style: { display: 'none' },
      textContent: '',
      setAttribute(k, v) {
        attrs.set(k, String(v));
      },
      getAttribute(k) {
        return attrs.get(k) || '';
      }
    };
    const container = {
      ...makeContainer(),
      querySelector(sel) {
        if (sel === '#cl-status-linux') return linuxBtn;
        return null;
      }
    };
    const wb = new CodeLab.CodeLabWorkbench(container, {
      labId: 'linux-unsupported-jargon-test',
      files: { 'run.sh': 'echo ok\n' }
    });
    wb.use(linuxMod.linuxExtension({ distroUrl: DISTRO, sdk: unsupportedSdk, autoBoot: false }));

    assert.equal(await wb.linux.boot(), false);
    assert.equal(await wb.linux.boot(), false);
    assert.equal(await wb.resetLinuxMachine(), false);
    assert.equal(supportChecks, 1, 'unsupported browser check must remain cached');
    wb._updateLinuxStatusItem();
    assert.match(wb.linux.label, /Simulated shell/);
    assert.ok(
      !/JSPI|unkernel/i.test(wb.linux.label),
      `unsupported label must not contain jargon: ${wb.linux.label}`
    );
    assert.ok(
      !/JSPI|unkernel/i.test(attrs.get('title') || ''),
      `unsupported tooltip must not contain jargon: ${attrs.get('title')}`
    );
    wb.destroy();
  });

  console.log('\n--- Suite 4: XtermTerminalEngine raw mode ---');

  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'codelab-xterm-'));
  const adapterOut = path.join(tmp, 'xterm-adapter.cjs');
  execFileSync(
    path.join(ROOT, 'node_modules', '.bin', 'esbuild'),
    [
      'src/workbench/xterm-adapter.ts',
      '--bundle',
      '--format=cjs',
      '--platform=node',
      `--outfile=${adapterOut}`,
      '--log-level=warning'
    ],
    { cwd: ROOT, stdio: 'inherit' }
  );
  const { XtermTerminalEngine } = require(adapterOut);

  await test('raw mode decodes split UTF-8, keeps a capped replay buffer and forwards paste as CR', async () => {
    const eng = new XtermTerminalEngine(null, { mode: 'raw' });
    assert.equal(eng.isRaw(), true);
    eng.writeRaw(new Uint8Array([0xe2, 0x82]));
    eng.writeRaw(new Uint8Array([0xac]));
    eng.writeRaw('A');
    assert.equal(eng.getRawReplay(), '€A');
    const sent = [];
    eng.onData = (d) => sent.push(d);
    await eng.pasteText('ls\npwd');
    assert.deepEqual(sent, ['ls\rpwd']);
    eng.writeRaw('x'.repeat(XtermTerminalEngine.RAW_REPLAY_MAX + 10));
    assert.equal(eng.getRawReplay().length, XtermTerminalEngine.RAW_REPLAY_MAX);
    assert.equal(eng.isCommandRunning(), false);
  });

  await test('setMode switches between line and raw without leaking line state', () => {
    const eng = new XtermTerminalEngine(null, {});
    assert.equal(eng.isRaw(), false);
    eng.buffer = 'half typed';
    eng.cursor = 4;
    eng.setMode('raw');
    assert.equal(eng.isRaw(), true);
    assert.equal(eng.buffer, '');
    assert.equal(eng.cursor, 0);
    eng.setMode('line');
    assert.equal(eng.isRaw(), false);
  });

  fs.rmSync(tmp, { recursive: true, force: true });

  console.log('\n════════════════════════════════════════════════════════════════════════════');
  console.log(`Linux Extension Suite Complete: ${passed} passed, ${failures.length} failed`);
  console.log('════════════════════════════════════════════════════════════════════════════\n');

  if (failures.length > 0) {
    for (const f of failures) {
      console.error(`\n[${f.name}]`);
      console.error(f.err.stack || f.err.message);
    }
    process.exit(1);
  }
  process.exit(0);
})();
