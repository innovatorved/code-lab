'use strict';

const assert = require('node:assert/strict');
const vm = require('node:vm');
const { performance } = require('node:perf_hooks');
const runtime = require('../dist/runtime.js');
const shellMod = require('../dist/shell.js');

let passed = 0;
let failed = 0;

async function test(name, fn) {
  try {
    await fn();
    passed++;
    console.log(`  \x1b[32m✓\x1b[0m ${name}`);
  } catch (err) {
    failed++;
    console.error(`  \x1b[31m✗\x1b[0m ${name}`);
    console.error('   ', err && err.stack ? err.stack : err);
  }
}

function defineGlobal(key, value) {
  const hadOwn = Object.prototype.hasOwnProperty.call(globalThis, key);
  const prev = globalThis[key];
  globalThis[key] = value;
  return () => {
    if (hadOwn) globalThis[key] = prev;
    else delete globalThis[key];
  };
}

/**
 * In-process Worker simulator that executes the REAL serialized
 * `runtime.createWorkerRuntimeSource()` inside an isolated VM context and uses
 * real `structuredClone` across `postMessage` boundaries.
 * Works identically in both Bun and Node without requiring real Blob Workers.
 */
function createSimulatedWorkerHarness() {
  const postedMessages = [];
  const createdWorkers = [];

  class SimulatedWorker {
    constructor() {
      this.onmessage = null;
      this.onerror = null;
      this._terminated = false;
      this._workerSelf = null;
      createdWorkers.push(this);

      const workerSelf = {
        console,
        setTimeout,
        clearTimeout,
        setInterval,
        clearInterval,
        queueMicrotask,
        performance,
        TextEncoder,
        TextDecoder,
        Uint8Array,
        ArrayBuffer,
        DataView,
        Map,
        Set,
        Promise,
        URL,
        URLSearchParams,
        Blob,
        AbortController,
        AbortSignal,
        Request: globalThis.Request,
        Response: globalThis.Response,
        Headers: globalThis.Headers,
        fetch: globalThis.fetch,
        crypto: globalThis.crypto,
        structuredClone: globalThis.structuredClone,
        atob: globalThis.atob,
        btoa: globalThis.btoa,
        EventTarget: globalThis.EventTarget,
        Event: globalThis.Event,
        ReadableStream: globalThis.ReadableStream,
        WritableStream: globalThis.WritableStream,
        TransformStream: globalThis.TransformStream,
        onmessage: null,
        postMessage: (data) => {
          if (this._terminated) return;
          const cloned = structuredClone(data);
          queueMicrotask(() => {
            if (!this._terminated && typeof this.onmessage === 'function') {
              this.onmessage({ data: cloned });
            }
          });
        }
      };
      workerSelf.self = workerSelf;
      workerSelf.globalThis = workerSelf;
      this._workerSelf = workerSelf;

      const src = runtime.createWorkerRuntimeSource();
      vm.runInNewContext(src, workerSelf, { filename: 'codelab-worker-sim.js' });
    }

    postMessage(data) {
      if (this._terminated) return;
      const cloned = structuredClone(data);
      postedMessages.push(cloned);
      queueMicrotask(() => {
        if (
          !this._terminated &&
          this._workerSelf &&
          typeof this._workerSelf.onmessage === 'function'
        ) {
          this._workerSelf.onmessage({ data: cloned });
        }
      });
    }

    terminate() {
      this._terminated = true;
    }
  }

  return { SimulatedWorker, postedMessages, createdWorkers };
}

(async () => {
  console.log('\n════════════════════════════════════════════════════════════════════════════');
  console.log('   Persistent Worker VFS Incremental Delta & Lazy Snapshot Test Suite');
  console.log('════════════════════════════════════════════════════════════════════════════\n');

  // ── 1. VFS Mutation Methods, Revision Log & Dirty Tracker ────────────────
  await test('1. All 11 VFS mutation methods update revision counter, delta log, and dirty tracker', () => {
    const vfs = runtime.createVirtualFs({
      'base.txt': 'hello',
      'to-rename.txt': 'move-me',
      'to-delete.txt': 'bye',
      'to-truncate.txt': 'abcdef',
      'dir-move/nested.txt': 'inside'
    });

    assert.equal(typeof vfs._getVfsId(), 'string');
    assert.ok(vfs._getVfsId().length > 0);
    const vfs2 = runtime.createVirtualFs({});
    assert.notEqual(vfs._getVfsId(), vfs2._getVfsId(), 'vfsId must be unique per VFS');
    assert.equal(vfs._getRevision(), 0);

    // Failed syscalls must NOT advance revision
    assert.throws(() => vfs.unlinkSync('/workspace/nonexistent.txt'));
    assert.throws(() => vfs.mkdirSync('/workspace/base.txt'));
    assert.equal(vfs._getRevision(), 0, 'failed syscalls must not bump revision');

    const startRev = vfs._getRevision();
    vfs._beginDirtyTracking();

    // 1. mkdirSync
    vfs.mkdirSync('/workspace/sub/deep', { recursive: true });
    // 2. mkdtempSync
    const tmpDir = vfs.mkdtempSync('/tmp/delta-');
    // 3. openSync + 4. writeSync
    const fd = vfs.openSync('/workspace/fd-file.txt', 'w');
    vfs.writeSync(fd, 'fd-content');
    vfs.closeSync(fd);
    // 5. writeFileSync
    vfs.writeFileSync('/workspace/written.bin', new Uint8Array([1, 2, 3, 255]));
    // 6. appendFileSync
    vfs.appendFileSync('/workspace/base.txt', ' world');
    // 7. truncateSync
    vfs.truncateSync('/workspace/to-truncate.txt', 3);
    // 8. renameSync (file + dir)
    vfs.renameSync('/workspace/to-rename.txt', '/workspace/renamed.txt');
    vfs.renameSync('/workspace/dir-move', '/workspace/dir-moved');
    // 9. unlinkSync
    vfs.unlinkSync('/workspace/to-delete.txt');
    // 10. rmSync (recursive dir)
    vfs.mkdirSync('/workspace/rm-dir', { recursive: true });
    vfs.writeFileSync('/workspace/rm-dir/ephemeral.txt', 'temp');
    vfs.rmSync('/workspace/rm-dir', { recursive: true });
    // 11. copyFileSync
    vfs.copyFileSync('/workspace/base.txt', '/workspace/copied.txt');

    // Create-then-delete in same run must NOT show up in deletedFiles or modifiedFiles
    vfs.writeFileSync('/tmp/transient.txt', 'gone');
    vfs.unlinkSync('/tmp/transient.txt');

    // node_modules writes must be excluded from dirty tracker vfsChanges
    vfs.mkdirSync('/workspace/node_modules/fake-pkg', { recursive: true });
    vfs.writeFileSync('/workspace/node_modules/fake-pkg/index.js', 'module.exports = 1;');

    const changes = vfs._endDirtyTracking();
    const endRev = vfs._getRevision();
    assert.ok(endRev > startRev, 'revision must advance on mutations');

    // Check dirty tracker output
    assert.ok(changes.createdDirs.includes('/workspace/sub'));
    assert.ok(changes.createdDirs.includes('/workspace/sub/deep'));
    assert.ok(
      !changes.createdDirs.includes(tmpDir),
      'non-workspace /tmp dirs must be excluded from dirty tracker'
    );
    assert.ok(changes.createdDirs.includes('/workspace/dir-moved'));
    assert.ok(
      !changes.createdDirs.includes('/workspace/rm-dir'),
      'created-then-removed dir should not be in createdDirs'
    );
    assert.ok(
      !changes.createdDirs.some((d) => d.startsWith('/workspace/node_modules')),
      'node_modules dirs must be excluded'
    );

    assert.equal(
      new TextDecoder().decode(changes.modifiedFiles['/workspace/fd-file.txt']),
      'fd-content'
    );
    assert.deepEqual(Array.from(changes.modifiedFiles['/workspace/written.bin']), [1, 2, 3, 255]);
    assert.equal(
      new TextDecoder().decode(changes.modifiedFiles['/workspace/base.txt']),
      'hello world'
    );
    assert.equal(
      new TextDecoder().decode(changes.modifiedFiles['/workspace/to-truncate.txt']),
      'abc'
    );
    assert.equal(
      new TextDecoder().decode(changes.modifiedFiles['/workspace/renamed.txt']),
      'move-me'
    );
    assert.equal(
      new TextDecoder().decode(changes.modifiedFiles['/workspace/dir-moved/nested.txt']),
      'inside'
    );
    assert.equal(
      new TextDecoder().decode(changes.modifiedFiles['/workspace/copied.txt']),
      'hello world'
    );
    assert.equal(changes.modifiedFiles['/tmp/transient.txt'], undefined);
    assert.equal(changes.modifiedFiles['/workspace/node_modules/fake-pkg/index.js'], undefined);

    assert.ok(changes.deletedFiles.includes('/workspace/to-rename.txt'));
    assert.ok(changes.deletedFiles.includes('/workspace/dir-move/nested.txt'));
    assert.ok(changes.deletedFiles.includes('/workspace/to-delete.txt'));
    assert.ok(
      !changes.deletedFiles.includes('/tmp/transient.txt'),
      'created-then-deleted file must not be in deletedFiles'
    );
    assert.ok(!changes.deletedFiles.includes('/workspace/rm-dir/ephemeral.txt'));

    // Check delta replay onto a mirror VFS produces identical state
    const mirror = runtime.createVirtualFs({
      'base.txt': 'hello',
      'to-rename.txt': 'move-me',
      'to-delete.txt': 'bye',
      'to-truncate.txt': 'abcdef',
      'dir-move/nested.txt': 'inside'
    });
    const delta = vfs._getDeltaSince(startRev);
    assert.ok(delta && delta.fromRevision === startRev && delta.toRevision === endRev);
    mirror._applyDelta(delta);

    assert.equal(mirror.readFileSync('/workspace/fd-file.txt', 'utf8'), 'fd-content');
    assert.deepEqual(Array.from(mirror.readFileSync('/workspace/written.bin')), [1, 2, 3, 255]);
    assert.equal(mirror.readFileSync('/workspace/base.txt', 'utf8'), 'hello world');
    assert.equal(mirror.readFileSync('/workspace/to-truncate.txt', 'utf8'), 'abc');
    assert.equal(mirror.readFileSync('/workspace/renamed.txt', 'utf8'), 'move-me');
    assert.equal(mirror.readFileSync('/workspace/dir-moved/nested.txt', 'utf8'), 'inside');
    assert.equal(mirror.readFileSync('/workspace/copied.txt', 'utf8'), 'hello world');
    assert.equal(mirror.existsSync('/workspace/to-rename.txt'), false);
    assert.equal(mirror.existsSync('/workspace/to-delete.txt'), false);
    assert.equal(mirror.existsSync('/workspace/dir-move/nested.txt'), false);
    assert.equal(mirror.existsSync(tmpDir), true);
  });

  await test('2. Bounded mutation log evicts old entries and returns null to force full bootstrap', () => {
    const vfs = runtime.createVirtualFs({ 'counter.txt': '0' });
    for (let i = 1; i <= 4200; i++) {
      vfs.writeFileSync('/workspace/counter.txt', String(i));
    }
    assert.equal(vfs._getDeltaSince(0), null, 'evicted revision must return null');
    const latestDelta = vfs._getDeltaSince(vfs._getRevision() - 1);
    assert.ok(latestDelta !== null, 'recent revision must still produce a delta');
    assert.equal(
      new TextDecoder().decode(latestDelta.modifiedFiles['/workspace/counter.txt']),
      '4200'
    );
  });

  await test('3. includeFsSnapshot defaults to true and fsFileCount is accurate when includeFsSnapshot is false', async () => {
    const vfs = runtime.createVirtualFs({
      'a.js': 'console.log("hi");',
      'b.txt': 'hello'
    });
    let snapshotCalls = 0;
    const origGetSnapshot = vfs.getSnapshot;
    vfs.getSnapshot = () => {
      snapshotCalls++;
      return origGetSnapshot();
    };

    // Default: includeFsSnapshot omitted -> backward compatible (true)
    const rDefault = await runtime.executeInVirtualRuntime({ vfs, entry: 'a.js' });
    assert.equal(rDefault.exitCode, 0);
    assert.equal(snapshotCalls, 1);
    assert.equal(rDefault.fsSnapshot.length, 2);
    assert.equal(rDefault.fsFileCount, 2);

    // Explicit opt-out: includeFsSnapshot: false -> getSnapshot not called, fsFileCount still accurate
    const rOptOut = await runtime.executeInVirtualRuntime({
      vfs,
      entry: 'a.js',
      includeFsSnapshot: false
    });
    assert.equal(rOptOut.exitCode, 0);
    assert.equal(
      snapshotCalls,
      1,
      'getSnapshot must not be called when includeFsSnapshot is false'
    );
    assert.deepEqual(rOptOut.fsSnapshot, []);
    assert.equal(rOptOut.fsFileCount, 2);
  });

  await test('4. Persistent warm worker VFS syncs incremental deltas, advances revisions, resets per-run state, and recovers on resync/destroy/concurrency', async () => {
    const { SimulatedWorker, postedMessages, createdWorkers } = createSimulatedWorkerHarness();
    const restoreWorker = defineGlobal('Worker', SimulatedWorker);
    const restoreBlob = defineGlobal(
      'Blob',
      class MockBlob {
        constructor(parts) {
          this.parts = parts;
        }
      }
    );
    const origCreateUrl = URL.createObjectURL;
    const origRevokeUrl = URL.revokeObjectURL;
    URL.createObjectURL = () => 'blob:codelab-test-delta';
    URL.revokeObjectURL = () => {};

    try {
      const initialFiles = {};
      for (let i = 0; i < 200; i++) {
        initialFiles[`pkg/f${i}.txt`] = `content-${i}`;
      }
      initialFiles['app.js'] =
        'const fs = require("fs"); console.log(fs.readFileSync("/workspace/pkg/f0.txt", "utf8"));';

      const vfs = runtime.createVirtualFs(initialFiles);
      let exportCalls = 0;
      const origExport = vfs._exportRawState;
      vfs._exportRawState = () => {
        exportCalls++;
        return origExport();
      };
      let snapshotCalls = 0;
      const origSnap = vfs.getSnapshot;
      vfs.getSnapshot = () => {
        snapshotCalls++;
        return origSnap();
      };

      // Run 1: Initial bootstrap on warm worker
      const r1 = await runtime.executeInWorker({ vfs, entry: 'app.js', includeFsSnapshot: false });
      assert.equal(r1.exitCode, 0);
      assert.equal(r1.stdout.trim(), 'content-0');
      assert.equal(r1.fsFileCount, 201);
      assert.deepEqual(r1.fsSnapshot, []);
      assert.equal(exportCalls, 1, 'Run 1 should bootstrap once');
      assert.equal(snapshotCalls, 0);
      assert.equal(postedMessages[0].payload.vfsSync.mode, 'bootstrap');

      // Run 2: Warm run with 0 changes -> empty delta, ZERO _exportRawState() calls
      const r2 = await runtime.executeInWorker({ vfs, entry: 'app.js', includeFsSnapshot: false });
      assert.equal(r2.exitCode, 0);
      assert.equal(r2.stdout.trim(), 'content-0');
      assert.equal(exportCalls, 1, 'Warm run with 0 changes must NOT call _exportRawState()');
      assert.equal(postedMessages[1].payload.vfsSync.mode, 'delta');
      assert.equal(Object.keys(postedMessages[1].payload.vfsSync.delta.modifiedFiles).length, 0);
      assert.equal(postedMessages[1].payload.vfsSync.delta.deletedFiles.length, 0);

      // Run 3: Edit 1 file & delete 1 file on host -> delta contains ONLY those 2 paths
      vfs.writeFileSync('/workspace/pkg/f0.txt', 'edited-0');
      vfs.unlinkSync('/workspace/pkg/f1.txt');
      const r3 = await runtime.executeInWorker({
        vfs,
        entry: 'app.js',
        includeFsSnapshot: false
      });
      assert.equal(r3.exitCode, 0);
      assert.equal(r3.stdout.trim(), 'edited-0');
      assert.equal(exportCalls, 1, 'Host edit delta run must NOT call _exportRawState()');
      assert.equal(postedMessages[2].payload.vfsSync.mode, 'delta');
      assert.deepEqual(Object.keys(postedMessages[2].payload.vfsSync.delta.modifiedFiles), [
        '/workspace/pkg/f0.txt'
      ]);
      assert.deepEqual(postedMessages[2].payload.vfsSync.delta.deletedFiles, [
        '/workspace/pkg/f1.txt'
      ]);

      // Run 4: Script mutates worker VFS (text + binary + delete) -> syncs back & advances both revisions
      vfs.writeFileSync(
        '/workspace/mutate.js',
        `
        const fs = require('fs');
        fs.mkdirSync('/workspace/out', { recursive: true });
        fs.writeFileSync('/workspace/out/bin.dat', new Uint8Array([9, 8, 7, 250]));
        fs.writeFileSync('/workspace/pkg/f2.txt', 'from-worker');
        fs.unlinkSync('/workspace/pkg/f3.txt');
        // Leak an open FD to verify per-run cleanup
        fs.openSync('/workspace/pkg/f2.txt', 'r');
        console.log('mutated');
      `
      );
      const r4 = await runtime.executeInWorker({
        vfs,
        entry: 'mutate.js',
        includeFsSnapshot: false
      });
      assert.equal(r4.exitCode, 0);
      assert.equal(r4.stdout.trim(), 'mutated');
      assert.equal(vfs.readFileSync('/workspace/pkg/f2.txt', 'utf8'), 'from-worker');
      assert.deepEqual(Array.from(vfs.readFileSync('/workspace/out/bin.dat')), [9, 8, 7, 250]);
      assert.equal(vfs.existsSync('/workspace/pkg/f3.txt'), false);

      // Run 5: Immediately after worker mutation -> STILL delta mode (no resync!), and leaked FD was cleaned up
      const msgCountBeforeR5 = postedMessages.length;
      const r5 = await runtime.executeInWorker({
        vfs,
        files: {
          'overlay-check.js':
            'const fs = require("fs"); console.log(fs.readFileSync("/workspace/pkg/f2.txt", "utf8"), fs.existsSync("/workspace/pkg/f3.txt"));'
        },
        entry: 'overlay-check.js',
        includeFsSnapshot: false
      });
      assert.equal(r5.exitCode, 0);
      assert.equal(r5.stdout.trim(), 'from-worker false');
      assert.equal(
        exportCalls,
        1,
        'Run after worker mutation must stay in delta mode without _exportRawState()'
      );
      assert.equal(postedMessages[msgCountBeforeR5].payload.vfsSync.mode, 'delta');
      assert.equal(
        Object.keys(postedMessages[msgCountBeforeR5].payload.vfsSync.delta.modifiedFiles).length,
        0
      );

      // Run 6: Verify transient `options.files` overlay from Run 5 did NOT leak into persistent worker VFS
      vfs.writeFileSync(
        '/workspace/check-overlay.js',
        'const fs = require("fs"); console.log(fs.existsSync("/workspace/overlay-check.js"));'
      );
      const r6 = await runtime.executeInWorker({
        vfs,
        entry: 'check-overlay.js',
        includeFsSnapshot: false
      });
      assert.equal(r6.exitCode, 0);
      assert.equal(
        r6.stdout.trim(),
        'false',
        'transient options.files overlay must be restored between runs'
      );

      // Run 7: Destroy warm worker -> next run falls back to clean full bootstrap
      runtime.destroyWorkerPool();
      const msgCountBeforeR7 = postedMessages.length;
      const r7 = await runtime.executeInWorker({ vfs, entry: 'app.js', includeFsSnapshot: false });
      assert.equal(r7.exitCode, 0);
      assert.equal(r7.stdout.trim(), 'edited-0');
      assert.equal(exportCalls, 2, 'Run after destroyWorkerPool must fall back to full bootstrap');
      assert.equal(postedMessages[msgCountBeforeR7].payload.vfsSync.mode, 'bootstrap');

      // Run 8: Concurrent ephemeral worker gets full bootstrap and isolated VFS
      const pA = runtime.executeInWorker({
        vfs,
        entry: 'app.js',
        concurrent: true,
        includeFsSnapshot: false
      });
      const pB = runtime.executeInWorker({
        vfs,
        entry: 'app.js',
        concurrent: true,
        includeFsSnapshot: false
      });
      const [rA, rB] = await Promise.all([pA, pB]);
      assert.equal(rA.exitCode, 0);
      assert.equal(rB.exitCode, 0);
      assert.ok(createdWorkers.length >= 3, 'concurrent run must spawn an ephemeral worker');

      // Run 9: Revision mismatch forces transparent vfs-resync-required -> full bootstrap recovery
      const warmWorker = createdWorkers[1]; // created after destroyWorkerPool in Run 7
      const origOnMsg = warmWorker._workerSelf.onmessage;
      let injectedMismatch = false;
      warmWorker._workerSelf.onmessage = function (ev) {
        if (
          !injectedMismatch &&
          ev.data &&
          ev.data.payload &&
          ev.data.payload.vfsSync &&
          ev.data.payload.vfsSync.mode === 'delta'
        ) {
          injectedMismatch = true;
          ev.data.payload.vfsSync.fromRevision = 999999;
        }
        return origOnMsg.call(this, ev);
      };
      const exportBeforeMismatch = exportCalls;
      const rMismatch = await runtime.executeInWorker({
        vfs,
        entry: 'app.js',
        includeFsSnapshot: false
      });
      assert.equal(injectedMismatch, true, 'mismatch must have been injected on delta run');
      assert.equal(rMismatch.exitCode, 0, 'mismatch must recover transparently via full bootstrap');
      assert.equal(rMismatch.stdout.trim(), 'edited-0');
      assert.equal(
        exportCalls,
        exportBeforeMismatch + 1,
        'resync recovery must perform a full bootstrap'
      );
    } finally {
      runtime.destroyWorkerPool();
      restoreWorker();
      restoreBlob();
      URL.createObjectURL = origCreateUrl;
      URL.revokeObjectURL = origRevokeUrl;
    }
  });

  await test('5. Shell fallback VFS provides getSnapshot() and _getFileCount() for lazy Workbench Inspector', () => {
    const sh = shellMod.createPosixShell({
      files: {
        'hello.js': 'console.log("hi");\n',
        'data.bin': 'abc'
      }
    });
    sh.vfs.writeFileSync('/workspace/raw.bin', new Uint8Array([0, 1, 2, 255, 254, 0, 0, 0]));
    assert.equal(typeof sh.vfs._getFileCount, 'function');
    assert.equal(typeof sh.vfs.getSnapshot, 'function');
    const snap = sh.vfs.getSnapshot();
    assert.equal(snap.length, sh.vfs._getFileCount());
    const jsItem = snap.find((it) => it.path === '/workspace/hello.js');
    assert.ok(jsItem && jsItem.isBinary === false && jsItem.preview.includes('console.log'));
    const binItem = snap.find((it) => it.path === '/workspace/raw.bin');
    assert.ok(binItem && binItem.isBinary === true && binItem.hexPreview.startsWith('00 01 02 ff'));
  });

  await test('6. 3,000-file VFS benchmark: warm delta run achieves >=10x reduction vs full clone/diff/snapshot baseline', async () => {
    const FILE_COUNT = 3000;
    const files3k = {};
    const filler = 'x'.repeat(512);
    for (let i = 0; i < FILE_COUNT; i++) {
      files3k[`node_modules/pkg-${Math.floor(i / 20)}/file-${i}.js`] =
        `// file ${i}\nmodule.exports = "${filler}";\n`;
    }
    files3k['index.js'] = 'console.log("ok");';

    const vfs = runtime.createVirtualFs(files3k);

    // Measure legacy baseline: _exportRawState + structuredClone + 2x _exportRawState + bytesEqual + getSnapshot
    const BASELINE_ITERS = 3;
    let baselineTotalMs = 0;
    for (let iter = 0; iter < BASELINE_ITERS; iter++) {
      const t0 = performance.now();
      const exported = vfs._exportRawState();
      const plainMap = {};
      for (const [k, v] of exported.files.entries()) plainMap[k] = v;
      const cloned = structuredClone(plainMap);
      const before = vfs._exportRawState();
      const after = vfs._exportRawState();
      let diffCount = 0;
      for (const [k, b] of after.files.entries()) {
        const a = before.files.get(k);
        if (!a || a.byteLength !== b.byteLength) diffCount++;
        else {
          for (let j = 0; j < b.byteLength; j++) {
            if (a[j] !== b[j]) {
              diffCount++;
              break;
            }
          }
        }
      }
      const snap = vfs.getSnapshot();
      assert.ok(
        Object.keys(cloned).length >= FILE_COUNT && snap.length >= FILE_COUNT && diffCount === 0
      );
      baselineTotalMs += performance.now() - t0;
    }
    const baselineAvgMs = baselineTotalMs / BASELINE_ITERS;

    // Measure warm delta run through SimulatedWorker (including structuredClone over postMessage!)
    const { SimulatedWorker } = createSimulatedWorkerHarness();
    const restoreWorker = defineGlobal('Worker', SimulatedWorker);
    const restoreBlob = defineGlobal(
      'Blob',
      class MockBlob {
        constructor(parts) {
          this.parts = parts;
        }
      }
    );
    const origCreateUrl = URL.createObjectURL;
    const origRevokeUrl = URL.revokeObjectURL;
    URL.createObjectURL = () => 'blob:codelab-bench-3k';
    URL.revokeObjectURL = () => {};

    try {
      let exportCallsAfterWarm = 0;
      let snapshotCallsAfterWarm = 0;

      // Bootstrap run
      const bootRes = await runtime.executeInWorker({
        vfs,
        entry: 'index.js',
        includeFsSnapshot: false
      });
      assert.equal(bootRes.exitCode, 0);
      assert.equal(bootRes.fsFileCount, FILE_COUNT + 1);

      const origExport = vfs._exportRawState;
      vfs._exportRawState = () => {
        exportCallsAfterWarm++;
        return origExport();
      };
      const origSnap = vfs.getSnapshot;
      vfs.getSnapshot = () => {
        snapshotCallsAfterWarm++;
        return origSnap();
      };

      // Warm runs with 0 changed files
      const WARM_ITERS = 5;
      let warm0TotalMs = 0;
      for (let i = 0; i < WARM_ITERS; i++) {
        const t0 = performance.now();
        const res = await runtime.executeInWorker({
          vfs,
          entry: 'index.js',
          includeFsSnapshot: false
        });
        warm0TotalMs += performance.now() - t0;
        assert.equal(res.exitCode, 0);
        assert.equal(res.stdout.trim(), 'ok');
      }
      const warm0AvgMs = warm0TotalMs / WARM_ITERS;

      // Warm runs with 5 changed files
      let warm5TotalMs = 0;
      for (let i = 0; i < WARM_ITERS; i++) {
        for (let f = 0; f < 5; f++) {
          vfs.writeFileSync(`/workspace/edit-${f}.txt`, `iter-${i}-file-${f}`);
        }
        const t0 = performance.now();
        const res = await runtime.executeInWorker({
          vfs,
          entry: 'index.js',
          includeFsSnapshot: false
        });
        warm5TotalMs += performance.now() - t0;
        assert.equal(res.exitCode, 0);
      }
      const warm5AvgMs = warm5TotalMs / WARM_ITERS;

      assert.equal(
        exportCallsAfterWarm,
        0,
        'Regression: _exportRawState() was called during warm runs!'
      );
      assert.equal(
        snapshotCallsAfterWarm,
        0,
        'Regression: getSnapshot() was called during warm runs with includeFsSnapshot: false!'
      );

      const speedup0 = baselineAvgMs / Math.max(0.01, warm0AvgMs);
      const speedup5 = baselineAvgMs / Math.max(0.01, warm5AvgMs);
      console.log(
        `    [3,000-file VFS benchmark] baseline=${baselineAvgMs.toFixed(2)}ms | warm(0 changed)=${warm0AvgMs.toFixed(2)}ms (${speedup0.toFixed(1)}x) | warm(5 changed)=${warm5AvgMs.toFixed(2)}ms (${speedup5.toFixed(1)}x)`
      );
      assert.ok(
        speedup0 >= 10,
        `Expected >=10x reduction on warm 0-change run at 3,000 files, got ${speedup0.toFixed(2)}x (baseline=${baselineAvgMs.toFixed(2)}ms, warm=${warm0AvgMs.toFixed(2)}ms)`
      );
      assert.ok(
        speedup5 >= 10,
        `Expected >=10x reduction on warm 5-change run at 3,000 files, got ${speedup5.toFixed(2)}x (baseline=${baselineAvgMs.toFixed(2)}ms, warm=${warm5AvgMs.toFixed(2)}ms)`
      );
    } finally {
      runtime.destroyWorkerPool();
      restoreWorker();
      restoreBlob();
      URL.createObjectURL = origCreateUrl;
      URL.revokeObjectURL = origRevokeUrl;
    }
  });

  // ── 7. Host-Realm Canary Isolation (Shell, REPL & activePortTable) ──────
  await test('7. Host-realm canary is never exposed via // localhost, activePortTable, or interactive node REPL', async () => {
    const { SimulatedWorker, postedMessages } = createSimulatedWorkerHarness();
    const restoreBlob = defineGlobal(
      'Blob',
      class MockBlob {
        constructor(parts) {
          this.parts = parts;
        }
      }
    );
    const origCreateUrl = URL.createObjectURL;
    const origRevokeUrl = URL.revokeObjectURL;
    URL.createObjectURL = () => 'blob:codelab-canary-test';
    URL.revokeObjectURL = () => {};
    const restoreWorker = defineGlobal('Worker', SimulatedWorker);
    const restoreCanary = defineGlobal('__CODELAB_HOST_CANARY__', 'CODELAB_HOST_REALM_CANARY_9421');

    try {
      const payloadCode =
        '// localhost http://127.0.0.1:3000 createServer().listen(3000) Bun.serve\n' +
        'console.log("HOST_CANARY=" + String(globalThis.__CODELAB_HOST_CANARY__));\n';

      // 7a. Shell `node main.js`
      const sh = shellMod.createPosixShell({
        files: { 'main.js': payloadCode }
      });
      const beforeShellDispatches = postedMessages.filter((m) => m.type === 'execute').length;
      const shellRes = await sh.execute('node main.js');
      const afterShellDispatches = postedMessages.filter((m) => m.type === 'execute').length;
      assert.equal(shellRes.code, 0, shellRes.stderr);
      assert.ok(
        afterShellDispatches > beforeShellDispatches,
        'shell node main.js with // localhost must dispatch to Worker'
      );
      assert.ok(
        !shellRes.stdout.includes('CODELAB_HOST_REALM_CANARY_9421'),
        `shell stdout leaked host canary: ${shellRes.stdout}`
      );
      assert.match(shellRes.stdout, /HOST_CANARY=undefined/);

      // 7b. Direct executeInWorker with activePortTable
      const beforeWorkerDispatches = postedMessages.filter((m) => m.type === 'execute').length;
      const workerRes = await runtime.executeInWorker({
        mode: 'run',
        entry: 'main.js',
        files: { 'main.js': payloadCode },
        activePortTable: runtime.createVirtualPortTable()
      });
      const afterWorkerDispatches = postedMessages.filter((m) => m.type === 'execute').length;
      assert.equal(workerRes.ok, true, workerRes.stderr);
      assert.ok(
        afterWorkerDispatches > beforeWorkerDispatches,
        'executeInWorker with activePortTable must dispatch to Worker'
      );
      assert.ok(
        !workerRes.stdout.includes('CODELAB_HOST_REALM_CANARY_9421'),
        `worker stdout leaked host canary: ${workerRes.stdout}`
      );
      assert.match(workerRes.stdout, /HOST_CANARY=undefined/);

      // 7c. Interactive `node` REPL via shell
      const replLines = ['String(globalThis.__CODELAB_HOST_CANARY__)', '.exit'];
      let replIdx = 0;
      const beforeReplDispatches = postedMessages.filter((m) => m.type === 'execute').length;
      const replRes = await sh.execute('node', {
        onRequestStdin: async () => replLines[replIdx++] ?? null
      });
      const afterReplDispatches = postedMessages.filter((m) => m.type === 'execute').length;
      assert.equal(replRes.code, 0, replRes.stderr);
      assert.ok(
        afterReplDispatches > beforeReplDispatches,
        'interactive node REPL must dispatch to Worker'
      );
      assert.ok(
        !replRes.stdout.includes('CODELAB_HOST_REALM_CANARY_9421'),
        `REPL stdout leaked host canary: ${replRes.stdout}`
      );
    } finally {
      runtime.destroyWorkerPool();
      restoreCanary();
      restoreWorker();
      restoreBlob();
      URL.createObjectURL = origCreateUrl;
      URL.revokeObjectURL = origRevokeUrl;
    }
  });

  // ── 8. VirtualPortTable RPC Proxy (http.createServer, Bun.serve, fetch, killProcess) ──
  await test('8. VirtualPortTable RPC proxies http.createServer, Bun.serve, localhost fetch, and killProcess across Worker boundary', async () => {
    const { SimulatedWorker } = createSimulatedWorkerHarness();
    const restoreBlob = defineGlobal(
      'Blob',
      class MockBlob {
        constructor(parts) {
          this.parts = parts;
        }
      }
    );
    const origCreateUrl = URL.createObjectURL;
    const origRevokeUrl = URL.revokeObjectURL;
    URL.createObjectURL = () => 'blob:codelab-port-rpc-test';
    URL.revokeObjectURL = () => {};
    const restoreWorker = defineGlobal('Worker', SimulatedWorker);

    try {
      const portTable = runtime.createVirtualPortTable();

      // 8a. Register a host-side server and fetch it from inside a Worker
      portTable.registerServer(7101, {
        name: 'host-api',
        pid: 1,
        fetch: async (req) => {
          const body = await req.text();
          return new Response(JSON.stringify({ from: 'host', echo: body }), {
            status: 201,
            headers: { 'content-type': 'application/json', 'x-host': 'yes' }
          });
        }
      });

      // 8b. Run http.createServer + loopback fetch inside Worker (both Worker->Worker and Worker->Host)
      const loopbackRes = await runtime.executeInWorker({
        mode: 'run',
        entry: 'app.js',
        activePortTable: portTable,
        files: {
          'app.js': `
            const http = require('node:http');
            const server = http.createServer((req, res) => {
              let body = '';
              req.on('data', (c) => { body += c.toString(); });
              req.on('end', () => {
                res.writeHead(200, { 'content-type': 'application/json', 'x-worker': 'ok' });
                res.end(JSON.stringify({ method: req.method, url: req.url, body }));
              });
            });
            server.listen(7102, async () => {
              const r1 = await fetch('http://localhost:7102/hello', { method: 'POST', body: 'ping' });
              const d1 = await r1.json();
              const r2 = await fetch('http://localhost:7101/host', { method: 'POST', body: 'from-worker' });
              const d2 = await r2.json();
              console.log(JSON.stringify({ d1, d2, xWorker: r1.headers.get('x-worker'), xHost: r2.headers.get('x-host'), s2: r2.status }));
              server.close();
            });
          `
        }
      });
      assert.equal(loopbackRes.ok, true, loopbackRes.stderr);
      const parsed = JSON.parse(loopbackRes.stdout.trim());
      assert.deepEqual(parsed.d1, { method: 'POST', url: '/hello', body: 'ping' });
      assert.deepEqual(parsed.d2, { from: 'host', echo: 'from-worker' });
      assert.equal(parsed.xWorker, 'ok');
      assert.equal(parsed.xHost, 'yes');
      assert.equal(parsed.s2, 201);
      assert.equal(portTable.getServer(7102), null, 'closed worker server must be unregistered');

      // 8c. Background Bun.serve inside Worker queried from Host portTable.dispatchRequest and stopped via killProcess
      const bgAbort = new AbortController();
      const bgPromise = runtime.executeInWorker({
        mode: 'run',
        entry: 'bun-server.js',
        isBackground: true,
        concurrent: true,
        pid: 4242,
        timeoutMs: 200,
        signal: bgAbort.signal,
        activePortTable: portTable,
        files: {
          'bun-server.js': `
            Bun.serve({
              port: 7103,
              fetch(req) {
                const u = new URL(req.url);
                if (u.pathname === '/empty') return new Response(null, { status: 204 });
                return new Response('bun-worker:' + u.pathname, { status: 200, headers: { 'x-served-by': 'bun-worker' } });
              }
            });
          `
        }
      });

      // Wait for port 7103 to register via RPC
      await new Promise((resolve, reject) => {
        if (portTable.getServer(7103)) return resolve();
        const t = setTimeout(() => reject(new Error('Timed out waiting for port 7103')), 2000);
        const unsub = portTable.on('listen', (entry) => {
          if (entry && entry.port === 7103) {
            clearTimeout(t);
            unsub();
            resolve();
          }
        });
      });

      const resp = await portTable.dispatchRequest('http://localhost:7103/items');
      assert.equal(resp.status, 200);
      assert.equal(resp.headers.get('x-served-by'), 'bun-worker');
      assert.equal(await resp.text(), 'bun-worker:/items');

      const resp204 = await portTable.dispatchRequest('http://localhost:7103/empty');
      assert.equal(resp204.status, 204);

      // Kill by PID cleans up the worker server
      assert.equal(portTable.killProcess(4242), true);
      assert.equal(portTable.getServer(7103), null);
      bgAbort.abort();
      await bgPromise;
    } finally {
      runtime.destroyWorkerPool();
      restoreWorker();
      restoreBlob();
      URL.createObjectURL = origCreateUrl;
      URL.revokeObjectURL = origRevokeUrl;
    }
  });

  // ── 9. Port RPC Guardrails (Size Limits & Timeout) ───────────────────────
  await test('9. Port RPC enforces body size limits and timeouts so untrusted workers cannot stall host', async () => {
    const restoreBlob = defineGlobal(
      'Blob',
      class MockBlob {
        constructor(parts) {
          this.parts = parts;
        }
      }
    );
    const origCreateUrl = URL.createObjectURL;
    const origRevokeUrl = URL.revokeObjectURL;
    URL.createObjectURL = () => 'blob:codelab-rpc-guardrails';
    URL.revokeObjectURL = () => {};

    // Worker that registers port 7201 but never replies to port-dispatch-request (stalled worker)
    class StallingPortWorker {
      constructor() {
        this.onmessage = null;
        this.onerror = null;
      }
      postMessage(msg) {
        if (msg.type === 'execute') {
          queueMicrotask(() => {
            if (this.onmessage) {
              this.onmessage({ data: { requestId: msg.requestId, type: 'started' } });
              this.onmessage({
                data: {
                  requestId: msg.requestId,
                  type: 'port-register',
                  port: 7201,
                  name: 'stalling',
                  pid: 99
                }
              });
            }
          });
        }
        // Intentionally ignore port-dispatch-request to simulate a stalled worker
      }
      terminate() {}
    }

    const restoreWorker = defineGlobal('Worker', StallingPortWorker);
    try {
      const portTable = runtime.createVirtualPortTable();
      const abortCtrl = new AbortController();
      const runPromise = runtime.executeInWorker({
        mode: 'run',
        entry: 'stall.js',
        isBackground: true,
        concurrent: true,
        signal: abortCtrl.signal,
        activePortTable: portTable,
        portRpcMaxBodyBytes: 64,
        portRpcTimeoutMs: 50,
        files: { 'stall.js': '' }
      });

      await new Promise((resolve) => {
        if (portTable.getServer(7201)) return resolve();
        const unsub = portTable.on('listen', () => {
          unsub();
          resolve();
        });
      });

      // 9a. Oversized request body is rejected before stalling
      await assert.rejects(
        () =>
          portTable.dispatchRequest('http://localhost:7201/upload', {
            method: 'POST',
            body: 'x'.repeat(256)
          }),
        /exceeds limit/
      );

      // 9b. Stalled worker times out promptly with ETIMEDOUT
      await assert.rejects(
        () => portTable.dispatchRequest('http://localhost:7201/hang'),
        (err) => err && err.code === 'ETIMEDOUT'
      );

      abortCtrl.abort();
      await runPromise;
      assert.equal(portTable.getServer(7201), null, 'aborted worker port must be unregistered');
    } finally {
      runtime.destroyWorkerPool();
      restoreWorker();
      restoreBlob();
      URL.createObjectURL = origCreateUrl;
      URL.revokeObjectURL = origRevokeUrl;
    }
  });

  // ── 10. Fail-Closed Worker Startup & Availability Defaults ───────────────
  await test('10. executeInWorker fails closed on Worker constructor throw, pre-start onerror, and missing Worker unless allowMainThreadFallback: true', async () => {
    const restoreBlob = defineGlobal(
      'Blob',
      class MockBlob {
        constructor(parts) {
          this.parts = parts;
        }
      }
    );
    const origCreateUrl = URL.createObjectURL;
    const origRevokeUrl = URL.revokeObjectURL;
    URL.createObjectURL = () => 'blob:codelab-fail-closed';
    URL.revokeObjectURL = () => {};

    let hostExecuted = 0;
    const restoreSpy = defineGlobal('__CODELAB_FAIL_CLOSED_SPY__', () => {
      hostExecuted++;
    });

    try {
      // 10a. Throwing during `new Worker(...)` fails closed by default
      let restoreWorker = defineGlobal(
        'Worker',
        class ThrowingWorker {
          constructor() {
            throw new Error('CSP blocked Blob Worker');
          }
        }
      );
      try {
        const res = await runtime.executeInWorker({
          mode: 'run',
          entry: 'main.js',
          files: { 'main.js': 'globalThis.__CODELAB_FAIL_CLOSED_SPY__();' }
        });
        assert.equal(res.ok, false);
        assert.equal(res.exitCode, 1);
        assert.equal(hostExecuted, 0, 'throwing new Worker must NOT execute on main thread');
        assert.match(res.stderr, /CSP blocked Blob Worker/);

        // Explicit opt-in still works
        const optInRes = await runtime.executeInWorker({
          mode: 'run',
          entry: 'main.js',
          allowMainThreadFallback: true,
          files: { 'main.js': 'globalThis.__CODELAB_FAIL_CLOSED_SPY__(); console.log("opt-in");' }
        });
        assert.equal(optInRes.ok, true);
        assert.equal(hostExecuted, 1);
      } finally {
        runtime.destroyWorkerPool();
        restoreWorker();
      }

      // 10b. Pre-start worker.onerror fails closed by default
      restoreWorker = defineGlobal(
        'Worker',
        class PreStartErrorWorker {
          postMessage() {
            queueMicrotask(() => {
              if (this.onerror) this.onerror({ message: 'Failed to load worker script' });
            });
          }
          terminate() {}
        }
      );
      try {
        const res = await runtime.executeInWorker({
          mode: 'run',
          entry: 'main.js',
          files: { 'main.js': 'globalThis.__CODELAB_FAIL_CLOSED_SPY__();' }
        });
        assert.equal(res.ok, false);
        assert.equal(res.exitCode, 1);
        assert.equal(hostExecuted, 1, 'pre-start worker.onerror must NOT execute on main thread');
        assert.match(res.stderr, /Failed to load worker script/);
      } finally {
        runtime.destroyWorkerPool();
        restoreWorker();
      }

      // 10c. Missing Worker global fails closed by default
      restoreWorker = defineGlobal('Worker', undefined);
      try {
        const res = await runtime.executeInWorker({
          mode: 'run',
          entry: 'main.js',
          files: { 'main.js': 'globalThis.__CODELAB_FAIL_CLOSED_SPY__();' }
        });
        assert.equal(res.ok, false);
        assert.equal(res.exitCode, 1);
        assert.equal(res.error && res.error.code, 'WORKER_ISOLATION_UNAVAILABLE');
        assert.equal(hostExecuted, 1, 'missing Worker must NOT execute on main thread');
      } finally {
        runtime.destroyWorkerPool();
        restoreWorker();
      }
    } finally {
      restoreSpy();
      restoreBlob();
      URL.createObjectURL = origCreateUrl;
      URL.revokeObjectURL = origRevokeUrl;
    }
  });

  await test('11. _applyDelta coerces payloads, updates inodes, removes non-protected deletedDirs, and suppresses revision/dirty tracking', () => {
    const vfs = runtime.createVirtualFs({
      'existing.txt': 'v1',
      'remove-me.txt': 'gone'
    });
    vfs.mkdirSync('/workspace/removable-dir', { recursive: true });
    // Populate deletedInspectorCache via unlinkSync so we can verify _applyDelta clears it
    vfs.writeFileSync('/tmp/cached-del.txt', 'inspector-kept');
    vfs.unlinkSync('/tmp/cached-del.txt');
    assert.ok(
      vfs.getSnapshot().some((item) => item.path === '/tmp/cached-del.txt' && item.deleted),
      'precondition: deleted file should be in deletedInspectorCache'
    );

    const existingStatBefore = vfs.statSync('/workspace/existing.txt');
    const revBefore = vfs._getRevision();

    const uint8Payload = new Uint8Array([10, 20, 30, 40]);
    const backing = new ArrayBuffer(8);
    new Uint8Array(backing).set([99, 99, 65, 66, 67, 68, 99, 99]);
    const viewPayload = new DataView(backing, 2, 4); // bytes [65, 66, 67, 68] ("ABCD")

    vfs._beginDirtyTracking();
    const ret = vfs._applyDelta({
      createdDirs: ['/workspace/new-dir/sub', '', null],
      modifiedFiles: {
        '/workspace/existing.txt': 'v2-string',
        '/workspace/u8.bin': uint8Payload,
        '/workspace/view.bin': viewPayload,
        '/workspace/arr.bin': [7, 8, 9],
        '/tmp/cached-del.txt': 'recreated'
      },
      deletedFiles: ['/workspace/remove-me.txt'],
      deletedDirs: ['/workspace/removable-dir', '/', '/tmp', '/workspace']
    });
    const dirty = vfs._endDirtyTracking();

    assert.equal(ret, undefined, '_applyDelta must return undefined');
    assert.equal(vfs._getRevision(), revBefore, '_applyDelta must not increment revision');
    assert.deepEqual(dirty.createdDirs, [], '_applyDelta must suppress dir dirty tracking');
    assert.deepEqual(dirty.deletedFiles, [], '_applyDelta must suppress deleted file tracking');
    assert.deepEqual(
      { ...dirty.modifiedFiles },
      {},
      '_applyDelta must suppress modified file tracking'
    );

    // Mutate caller buffers to verify defensive copies
    uint8Payload[0] = 255;
    new Uint8Array(backing)[2] = 0;

    assert.equal(vfs.readFileSync('/workspace/existing.txt', 'utf8'), 'v2-string');
    const existingStatAfter = vfs.statSync('/workspace/existing.txt');
    assert.equal(
      existingStatAfter.ino,
      existingStatBefore.ino,
      'updating existing file must preserve inode number'
    );
    assert.deepEqual(Array.from(vfs.readFileSync('/workspace/u8.bin')), [10, 20, 30, 40]);
    assert.equal(vfs.readFileSync('/workspace/view.bin', 'utf8'), 'ABCD');
    assert.deepEqual(Array.from(vfs.readFileSync('/workspace/arr.bin')), [7, 8, 9]);
    assert.equal(vfs.readFileSync('/tmp/cached-del.txt', 'utf8'), 'recreated');

    // Deleted file must not be recorded into deletedInspectorCache by _applyDelta
    assert.equal(vfs.existsSync('/workspace/remove-me.txt'), false);
    assert.equal(
      vfs.getSnapshot().some((item) => item.path === '/workspace/remove-me.txt' && item.deleted),
      false,
      '_applyDelta must not record deleted files in deletedInspectorCache'
    );
    // Recreated file must not appear as deleted in inspector snapshot
    assert.equal(
      vfs.getSnapshot().some((item) => item.path === '/tmp/cached-del.txt' && item.deleted),
      false
    );

    // Non-protected deletedDir removed; protected dirs preserved
    assert.equal(vfs.existsSync('/workspace/new-dir/sub'), true);
    assert.equal(vfs.existsSync('/workspace/removable-dir'), false);
    assert.equal(vfs.existsSync('/'), true);
    assert.equal(vfs.existsSync('/tmp'), true);
    assert.equal(vfs.existsSync('/workspace'), true);

    // Non-array / null fields handled safely without throwing
    assert.doesNotThrow(() =>
      vfs._applyDelta({
        createdDirs: null,
        modifiedFiles: null,
        deletedFiles: 'not-an-array',
        deletedDirs: 123
      })
    );
  });

  await test('12. _applySyncedChanges coerces payloads, tracks dirty pre-upsert state, records deletedInspectorCache, ignores deletedDirs, and increments revision once', () => {
    const vfs = runtime.createVirtualFs({
      'existing.txt': 'before',
      'to-delete.txt': 'deleted-body'
    });
    vfs.mkdirSync('/workspace/keep-dir', { recursive: true });
    vfs.writeFileSync('/workspace/revived.txt', 'old-deleted');
    vfs.unlinkSync('/workspace/revived.txt');
    assert.ok(
      vfs.getSnapshot().some((item) => item.path === '/workspace/revived.txt' && item.deleted)
    );

    const rev0 = vfs._getRevision();
    // Empty / non-object / deletedDirs-only batches must return current revision unchanged
    assert.equal(vfs._applySyncedChanges(null), rev0);
    assert.equal(vfs._applySyncedChanges({}), rev0);
    assert.equal(
      vfs._applySyncedChanges({
        createdDirs: [],
        modifiedFiles: {},
        deletedFiles: [],
        deletedDirs: ['/workspace/keep-dir']
      }),
      rev0
    );
    assert.equal(vfs.existsSync('/workspace/keep-dir'), true);

    const existingInoBefore = vfs.statSync('/workspace/existing.txt').ino;
    const u8 = new Uint8Array([1, 2, 3]);
    const buf = new ArrayBuffer(6);
    new Uint8Array(buf).set([0, 72, 105, 33, 0, 0]);
    const view = new Int8Array(buf, 1, 3); // "Hi!"

    vfs._beginDirtyTracking();
    const rev1 = vfs._applySyncedChanges({
      createdDirs: ['/workspace/synced-dir', '/workspace/keep-dir'],
      modifiedFiles: {
        '/workspace/existing.txt': 'after',
        '/workspace/brand-new.txt': 'fresh',
        '/workspace/u8.bin': u8,
        '/workspace/view.txt': view,
        '/workspace/revived.txt': 'back-again'
      },
      deletedFiles: ['/workspace/to-delete.txt', '/workspace/missing-file.txt'],
      deletedDirs: ['/workspace/keep-dir']
    });

    assert.equal(rev1, rev0 + 1, '_applySyncedChanges must increment revision exactly once');
    assert.equal(vfs._getRevision(), rev1);

    // Deleting a file created in this same dirty-tracking window must NOT appear in deletedFiles
    // (proves markFileDirty ran BEFORE upsertFileInode so existedBefore was false)
    vfs.unlinkSync('/workspace/brand-new.txt');
    const dirty = vfs._endDirtyTracking();

    // Verify caller buffer mutation does not affect stored bytes
    u8[0] = 99;
    view[0] = 0;
    assert.deepEqual(Array.from(vfs.readFileSync('/workspace/u8.bin')), [1, 2, 3]);
    assert.equal(vfs.readFileSync('/workspace/view.txt', 'utf8'), 'Hi!');
    assert.equal(vfs.readFileSync('/workspace/existing.txt', 'utf8'), 'after');
    assert.equal(
      vfs.statSync('/workspace/existing.txt').ino,
      existingInoBefore,
      'in-place update must preserve inode number'
    );

    // Verify dirty tracking results
    assert.ok(dirty.createdDirs.includes('/workspace/synced-dir'));
    assert.ok(
      !dirty.createdDirs.includes('/workspace/keep-dir'),
      'pre-existing dir must not be marked as newly created'
    );
    assert.equal(dirty.modifiedFiles['/workspace/brand-new.txt'], undefined);
    assert.ok(
      !dirty.deletedFiles.includes('/workspace/brand-new.txt'),
      'new file created via _applySyncedChanges then unlinked must have existedBefore=false'
    );
    assert.ok(dirty.deletedFiles.includes('/workspace/to-delete.txt'));
    assert.ok(!dirty.deletedFiles.includes('/workspace/missing-file.txt'));

    // Verify deletedInspectorCache behavior
    const snap = vfs.getSnapshot();
    const deletedEntry = snap.find(
      (item) => item.path === '/workspace/to-delete.txt' && item.deleted
    );
    assert.ok(
      deletedEntry,
      '_applySyncedChanges must record deleted file in deletedInspectorCache'
    );
    assert.equal(deletedEntry.size, 'deleted-body'.length);
    assert.equal(
      snap.some((item) => item.path === '/workspace/revived.txt' && item.deleted),
      false,
      're-upserted file must be cleared from deletedInspectorCache'
    );

    // Verify deletedDirs was ignored by _applySyncedChanges
    assert.equal(vfs.existsSync('/workspace/keep-dir'), true);

    // Verify delta log recorded batch under single revision
    const delta = vfs._getDeltaSince(rev0);
    assert.ok(delta && delta.fromRevision === rev0 && delta.toRevision === vfs._getRevision());
    assert.ok(delta.createdDirs.includes('/workspace/synced-dir'));
    assert.ok(delta.deletedFiles.includes('/workspace/to-delete.txt'));
    assert.equal(new TextDecoder().decode(delta.modifiedFiles['/workspace/existing.txt']), 'after');
  });

  await test('11. Worker VFS sync-back enforces canonical /workspace containment against JS payload and crafted postMessage', async () => {
    const harness = createSimulatedWorkerHarness();
    const restoreWorker = defineGlobal('Worker', harness.SimulatedWorker);
    const restoreBlob = defineGlobal(
      'Blob',
      class MockBlob {
        constructor(parts) {
          this.parts = parts;
        }
      }
    );
    const origCreateUrl = URL.createObjectURL;
    const origRevokeUrl = URL.revokeObjectURL;
    URL.createObjectURL = () => 'blob:mock-containment-worker';
    URL.revokeObjectURL = () => {};

    try {
      const vfs = runtime.createVirtualFs({
        'app.js': `
          const fs = require('fs');
          fs.mkdirSync('/etc/canary-dir', { recursive: true });
          fs.writeFileSync('/etc/canary.txt', 'outside-workspace-marker');
          fs.writeFileSync('/workspace/../home/codelab/canary.txt', 'traversal-marker');
          fs.unlinkSync('/usr/lib/python/codelab_test.py');
          fs.mkdirSync('/workspace/safe-dir', { recursive: true });
          fs.writeFileSync('/workspace/safe-dir/ok.txt', 'allowed-workspace-write');
          fs.unlinkSync('/workspace/to-remove.txt');
        `,
        'to-remove.txt': 'delete-me'
      });
      vfs.mkdirSync('/usr/lib/python', { recursive: true });
      vfs.writeFileSync('/usr/lib/python/codelab_test.py', '# seeded python test lib\n');

      const res = await runtime.executeInWorker({
        vfs,
        entry: 'app.js',
        mode: 'run'
      });
      assert.equal(res.ok, true, `expected ok execution, got stderr: ${res.stderr}`);
      assert.equal(
        vfs.existsSync('/etc/canary-dir'),
        false,
        '/etc/canary-dir must not exist on host'
      );
      assert.equal(
        vfs.existsSync('/etc/canary.txt'),
        false,
        '/etc/canary.txt must not exist on host'
      );
      assert.equal(
        vfs.existsSync('/home/codelab/canary.txt'),
        false,
        '/home/codelab/canary.txt must not exist on host'
      );
      assert.equal(
        vfs.existsSync('/usr/lib/python/codelab_test.py'),
        true,
        'seeded /usr/lib/python/codelab_test.py must survive worker unlink'
      );
      assert.equal(vfs.existsSync('/workspace/safe-dir'), true, 'valid workspace dir must sync');
      assert.equal(
        vfs.readFileSync('/workspace/safe-dir/ok.txt', 'utf8'),
        'allowed-workspace-write',
        'valid workspace file must sync'
      );
      assert.equal(
        vfs.existsSync('/workspace/to-remove.txt'),
        false,
        'valid workspace deletion must sync'
      );

      // Direct host _applySyncedChanges defense-in-depth (simulating crafted postMessage bypassing worker)
      const revBeforeInvalid = vfs._getRevision();
      const craftedModified = Object.create(null);
      craftedModified['/etc/spoofed.txt'] = new TextEncoder().encode('spoofed');
      craftedModified['/workspace/../home/codelab/spoofed.txt'] = new TextEncoder().encode('trav');
      craftedModified['/workspace/__proto__'] = new TextEncoder().encode('pollute');
      craftedModified['/workspace/sub/constructor/a.txt'] = new TextEncoder().encode('pollute');
      craftedModified['/workspace/prototype/b.txt'] = new TextEncoder().encode('pollute');
      craftedModified['/workspace/nul\0file.txt'] = new TextEncoder().encode('nul');
      craftedModified['/workspace2/evil.txt'] = new TextEncoder().encode('prefix-bypass');

      vfs._applySyncedChanges({
        createdDirs: [
          '/etc/spoofed-dir',
          '/workspace/../etc/trav-dir',
          '/workspace/__proto__',
          '/workspace',
          123
        ],
        modifiedFiles: craftedModified,
        deletedFiles: ['/usr/lib/python/codelab_test.py', '/workspace/../etc/hosts']
      });
      assert.equal(
        vfs._getRevision(),
        revBeforeInvalid,
        'all-invalid _applySyncedChanges batch must not advance host VFS revision'
      );
      assert.equal(vfs.existsSync('/etc/spoofed-dir'), false);
      assert.equal(vfs.existsSync('/etc/spoofed.txt'), false);
      assert.equal(vfs.existsSync('/home/codelab/spoofed.txt'), false);
      assert.equal(vfs.existsSync('/workspace/__proto__'), false);
      assert.equal(vfs.existsSync('/workspace2/evil.txt'), false);
      assert.equal(vfs.existsSync('/usr/lib/python/codelab_test.py'), true);

      // Crafted postMessage directly from a malicious Worker instance
      runtime.destroyWorkerPool();
      const restoreCraftedWorker = defineGlobal(
        'Worker',
        class CraftedPostMessageWorker {
          postMessage(msg) {
            if (msg && msg.type === 'execute') {
              const modFiles = Object.create(null);
              modFiles['/etc/direct-post.txt'] = new TextEncoder().encode('pwn');
              modFiles['/workspace/../home/codelab/direct-post.txt'] = new TextEncoder().encode(
                'pwn'
              );
              modFiles['/workspace/__proto__'] = new TextEncoder().encode('pwn');
              modFiles['/workspace/from-crafted-ok.txt'] = new TextEncoder().encode('safe');
              queueMicrotask(() => {
                if (typeof this.onmessage === 'function') {
                  this.onmessage({
                    data: {
                      requestId: msg.requestId,
                      type: 'complete',
                      result: {
                        ok: true,
                        exitCode: 0,
                        stdout: '',
                        stderr: '',
                        vfsChanges: {
                          createdDirs: ['/etc/direct-post-dir', '/workspace/from-crafted-dir'],
                          modifiedFiles: modFiles,
                          deletedFiles: ['/usr/lib/python/codelab_test.py']
                        }
                      }
                    }
                  });
                }
              });
            }
          }
          terminate() {}
        }
      );
      try {
        await runtime.executeInWorker({ vfs, entry: 'app.js', mode: 'run' });
        assert.equal(vfs.existsSync('/etc/direct-post-dir'), false);
        assert.equal(vfs.existsSync('/etc/direct-post.txt'), false);
        assert.equal(vfs.existsSync('/home/codelab/direct-post.txt'), false);
        assert.equal(vfs.existsSync('/workspace/__proto__'), false);
        assert.equal(vfs.existsSync('/usr/lib/python/codelab_test.py'), true);
        assert.equal(vfs.existsSync('/workspace/from-crafted-dir'), true);
        assert.equal(vfs.readFileSync('/workspace/from-crafted-ok.txt', 'utf8'), 'safe');
      } finally {
        runtime.destroyWorkerPool();
        restoreCraftedWorker();
      }
    } finally {
      runtime.destroyWorkerPool();
      restoreWorker();
      restoreBlob();
      URL.createObjectURL = origCreateUrl;
      URL.revokeObjectURL = origRevokeUrl;
    }
  });

  console.log(`\nWorker VFS Delta Suite Complete: ${passed} passed, ${failed} failed`);
  if (failed > 0) process.exit(1);
})();
