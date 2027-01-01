#!/usr/bin/env node
'use strict';

/**
 * ═══════════════════════════════════════════════════════════════════════════════
 * Local Folder File System Access API Suite
 *
 * Covers:
 *   1. LocalDirectoryBackend (IFsBackend): recursive scan, ignored dirs, file limit,
 *      serialized write queue, native & fallback rename, folder rename, conflict detection.
 *   2. WorkspaceStorage IndexedDB v3 `directory_handles` store (save/load/delete).
 *   3. Workbench live mount, save/autoSave write-through, create/rename/delete mirroring,
 *      VFS + kernel.fs sync, reload reconnect banner, external conflict modal, disk error
 *      recovery, and unsupported-browser fallback.
 * ═══════════════════════════════════════════════════════════════════════════════
 */

const assert = require('node:assert/strict');
const { doc, localStorageMock } = require('./helpers/mock-dom.js');
const loader = require('./helpers/load.js');
const { getStorageEngine } = require('./helpers/modules.js');

const CodeLab = loader.loadCodeLab();
const Modular = loader.modular;
const StorageMod = getStorageEngine();

let passed = 0;
let failed = 0;

async function runTest(name, fn) {
  try {
    await fn();
    passed++;
    console.log(`  \x1b[32m✓\x1b[0m ${name}`);
  } catch (err) {
    failed++;
    console.error(`  \x1b[31m✗\x1b[0m ${name}`);
    console.error(`    ${err && err.stack ? err.stack : err}`);
  }
}

function makeDomError(name, message) {
  const err = new Error(message || name);
  err.name = name;
  return err;
}

/**
 * Full in-memory FileSystemDirectoryHandle / FileSystemFileHandle mock.
 * Tracks concurrent writable streams and supports toggling `.move()`,
 * permission states, write failures, and external disk mutations.
 */
function createMockFs(rootName = 'my-project', initialFiles = {}, opts = {}) {
  const encoder = new TextEncoder();
  const decoder = new TextDecoder('utf-8');
  let clock = 1700000000000;
  let activeWritables = 0;
  let maxConcurrentWritables = 0;
  let activeReads = 0;
  let maxConcurrentReads = 0;
  let activeOps = 0;
  let maxConcurrentOps = 0;
  let getFileCalls = 0;
  const opLog = [];
  let permissionState = opts.permission || 'granted';
  let requestResult = opts.requestResult || 'granted';
  let failNextWrite = null;
  const failReadNames = opts.failReadNames || null;

  function makeDirNode(name) {
    return { kind: 'directory', name, children: new Map() };
  }

  function makeFileNode(name, bytes) {
    clock += 1000;
    return {
      kind: 'file',
      name,
      bytes: bytes instanceof Uint8Array ? new Uint8Array(bytes) : encoder.encode(String(bytes)),
      lastModified: clock
    };
  }

  const rootNode = makeDirNode(rootName);

  function setInitialFile(relPath, content) {
    const parts = relPath.split('/').filter(Boolean);
    let cur = rootNode;
    for (let i = 0; i < parts.length - 1; i++) {
      let next = cur.children.get(parts[i]);
      if (!next) {
        next = makeDirNode(parts[i]);
        cur.children.set(parts[i], next);
      }
      cur = next;
    }
    const name = parts[parts.length - 1];
    cur.children.set(name, makeFileNode(name, content));
  }

  for (const [k, v] of Object.entries(initialFiles)) {
    setInitialFile(k, v);
  }

  function readDiskBytes(relPath) {
    const parts = relPath.split('/').filter(Boolean);
    let cur = rootNode;
    for (const seg of parts) {
      if (!cur || cur.kind !== 'directory') return undefined;
      cur = cur.children.get(seg);
    }
    if (!cur || cur.kind !== 'file') return undefined;
    return new Uint8Array(cur.bytes);
  }

  function readDiskText(relPath) {
    const bytes = readDiskBytes(relPath);
    if (!bytes) return undefined;
    return decoder.decode(bytes);
  }

  function existsOnDisk(relPath) {
    const parts = relPath.split('/').filter(Boolean);
    let cur = rootNode;
    for (const seg of parts) {
      if (!cur || cur.kind !== 'directory') return false;
      cur = cur.children.get(seg);
    }
    return Boolean(cur);
  }

  function externalModify(relPath, newContent) {
    const parts = relPath.split('/').filter(Boolean);
    let cur = rootNode;
    for (const seg of parts) {
      cur = cur.children.get(seg);
      if (!cur) throw new Error(`Missing mock file: ${relPath}`);
    }
    clock += 5000;
    cur.bytes =
      newContent instanceof Uint8Array
        ? new Uint8Array(newContent)
        : encoder.encode(String(newContent));
    cur.lastModified = clock;
  }

  function externalDelete(relPath) {
    const parts = relPath.split('/').filter(Boolean);
    let cur = rootNode;
    for (let i = 0; i < parts.length - 1; i++) {
      cur = cur.children.get(parts[i]);
      if (!cur) return;
    }
    cur.children.delete(parts[parts.length - 1]);
  }

  function wrapFileHandle(node, parentNode) {
    const handle = {
      kind: 'file',
      get name() {
        return node.name;
      },
      async getFile() {
        getFileCalls++;
        if (failReadNames && failReadNames.has(node.name)) {
          throw makeDomError('NotReadableError', `Failed to read: ${node.name}`);
        }
        activeReads++;
        activeOps++;
        if (activeReads > maxConcurrentReads) maxConcurrentReads = activeReads;
        if (activeOps > maxConcurrentOps) maxConcurrentOps = activeOps;
        try {
          if (opts.readDelayMs) {
            await new Promise((r) => setTimeout(r, opts.readDelayMs));
          }
          const snapshot = new Uint8Array(node.bytes);
          const lm = node.lastModified;
          return {
            size: snapshot.byteLength,
            lastModified: lm,
            async arrayBuffer() {
              activeReads++;
              activeOps++;
              if (activeReads > maxConcurrentReads) maxConcurrentReads = activeReads;
              if (activeOps > maxConcurrentOps) maxConcurrentOps = activeOps;
              try {
                if (opts.readDelayMs) {
                  await new Promise((r) => setTimeout(r, opts.readDelayMs));
                }
                return snapshot.buffer.slice(
                  snapshot.byteOffset,
                  snapshot.byteOffset + snapshot.byteLength
                );
              } finally {
                activeReads--;
                activeOps--;
              }
            },
            async text() {
              return decoder.decode(snapshot);
            }
          };
        } finally {
          activeReads--;
          activeOps--;
        }
      },
      async createWritable() {
        if (failNextWrite) {
          const err = failNextWrite;
          failNextWrite = null;
          throw err;
        }
        activeWritables++;
        if (activeWritables > maxConcurrentWritables) {
          maxConcurrentWritables = activeWritables;
        }
        let staged = new Uint8Array(0);
        let closed = false;
        opLog.push(`open:${node.name}`);
        return {
          async write(data) {
            if (opts.writeDelayMs) {
              await new Promise((r) => setTimeout(r, opts.writeDelayMs));
            }
            if (data instanceof Uint8Array) {
              staged = new Uint8Array(data);
            } else if (data instanceof ArrayBuffer) {
              staged = new Uint8Array(data);
            } else {
              staged = encoder.encode(String(data));
            }
            opLog.push(`write:${node.name}:${decoder.decode(staged)}`);
          },
          async close() {
            if (closed) return;
            closed = true;
            activeWritables--;
            clock += 1000;
            node.bytes = staged;
            node.lastModified = clock;
            opLog.push(`close:${node.name}`);
          },
          async abort() {
            if (!closed) {
              closed = true;
              activeWritables--;
            }
            opLog.push(`abort:${node.name}`);
          }
        };
      }
    };

    if (opts.supportMove !== false) {
      handle.move = async (targetOrName, maybeName) => {
        if (typeof targetOrName === 'string') {
          parentNode.children.delete(node.name);
          node.name = targetOrName;
          parentNode.children.set(targetOrName, node);
          opLog.push(`move:${targetOrName}`);
        } else if (targetOrName && targetOrName._node && typeof maybeName === 'string') {
          parentNode.children.delete(node.name);
          node.name = maybeName;
          targetOrName._node.children.set(maybeName, node);
          opLog.push(`move:${maybeName}`);
        }
      };
    }

    return handle;
  }

  function wrapDirHandle(dirNode) {
    return {
      kind: 'directory',
      _node: dirNode,
      get name() {
        return dirNode.name;
      },
      async queryPermission() {
        return permissionState;
      },
      async requestPermission() {
        permissionState = requestResult;
        return permissionState;
      },
      async getDirectoryHandle(name, options = {}) {
        let child = dirNode.children.get(name);
        if (!child) {
          if (options.create) {
            child = makeDirNode(name);
            dirNode.children.set(name, child);
            opLog.push(`mkdir:${name}`);
          } else {
            throw makeDomError('NotFoundError', `Directory not found: ${name}`);
          }
        }
        if (child.kind !== 'directory') {
          throw makeDomError('TypeMismatchError', `Expected directory: ${name}`);
        }
        return wrapDirHandle(child);
      },
      async getFileHandle(name, options = {}) {
        let child = dirNode.children.get(name);
        if (!child) {
          if (options.create) {
            child = makeFileNode(name, new Uint8Array(0));
            dirNode.children.set(name, child);
          } else {
            throw makeDomError('NotFoundError', `File not found: ${name}`);
          }
        }
        if (child.kind !== 'file') {
          throw makeDomError('TypeMismatchError', `Expected file: ${name}`);
        }
        return wrapFileHandle(child, dirNode);
      },
      async removeEntry(name, options = {}) {
        const child = dirNode.children.get(name);
        if (!child) {
          throw makeDomError('NotFoundError', `Entry not found: ${name}`);
        }
        if (child.kind === 'directory' && child.children.size > 0 && !options.recursive) {
          throw makeDomError('InvalidModificationError', `Directory not empty: ${name}`);
        }
        dirNode.children.delete(name);
        opLog.push(`remove:${name}`);
      },
      async *entries() {
        activeOps++;
        if (activeOps > maxConcurrentOps) maxConcurrentOps = activeOps;
        try {
          if (opts.dirDelayMs) {
            await new Promise((r) => setTimeout(r, opts.dirDelayMs));
          }
          for (const [entryName, child] of dirNode.children.entries()) {
            if (child.kind === 'directory') {
              yield [entryName, wrapDirHandle(child)];
            } else {
              yield [entryName, wrapFileHandle(child, dirNode)];
            }
          }
        } finally {
          activeOps--;
        }
      }
    };
  }

  return {
    handle: wrapDirHandle(rootNode),
    readDiskBytes,
    readDiskText,
    existsOnDisk,
    externalModify,
    externalDelete,
    opLog,
    getMaxConcurrentWritables: () => maxConcurrentWritables,
    getMaxConcurrentReads: () => maxConcurrentReads,
    getMaxConcurrentOps: () => maxConcurrentOps,
    getFileCallCount: () => getFileCalls,
    setPermission: (p) => {
      permissionState = p;
    },
    setRequestResult: (p) => {
      requestResult = p;
    },
    failNextWriteWith: (err) => {
      failNextWrite = err;
    }
  };
}

function mountWorkbench(options = {}) {
  const host = doc.createElement('div');
  doc.body.appendChild(host);
  const wb = CodeLab.create(host, {
    labId: options.labId || `localfs-${Date.now()}-${Math.random().toString(36).slice(2, 7)}`,
    persistState: false,
    ...options
  });
  return {
    host,
    wb,
    cleanup() {
      try {
        wb.destroy();
      } catch (_err) {
        void _err;
      }
      if (host.parentNode) {
        host.parentNode.removeChild(host);
      }
    }
  };
}

async function main() {
  console.log('\n════════════════════════════════════════════════════════════════════════════');
  console.log('   Local Folder File System Access API Suite');
  console.log('════════════════════════════════════════════════════════════════════════════\n');

  await runTest(
    '[L1] isFileSystemAccessSupported enforces secure context & showDirectoryPicker',
    () => {
      assert.equal(
        Modular.isFileSystemAccessSupported({
          isSecureContext: true,
          showDirectoryPicker: () => {}
        }),
        true
      );
      assert.equal(
        Modular.isFileSystemAccessSupported({
          isSecureContext: false,
          showDirectoryPicker: () => {}
        }),
        false
      );
      assert.equal(Modular.isFileSystemAccessSupported({ isSecureContext: true }), false);
      assert.equal(Modular.isFileSystemAccessSupported(null), false);
    }
  );

  await runTest(
    '[L2] LocalDirectoryBackend scans recursively, skips ignored dirs, and enforces file limit',
    async () => {
      const mock = createMockFs('demo-app', {
        'src/index.ts': 'export const x = 1;\n',
        'README.md': '# Demo\n',
        'node_modules/pkg/index.js': 'module.exports = 1;',
        '.git/HEAD': 'ref: refs/heads/main\n',
        'assets/logo.bin': new Uint8Array([0, 1, 2, 3, 255])
      });
      const backend = new Modular.LocalDirectoryBackend(mock.handle);
      assert.equal(backend.name, 'local-fs');
      const scan = await backend.scanWorkspace();
      assert.equal(scan.textFiles['src/index.ts'], 'export const x = 1;\n');
      assert.equal(scan.textFiles['README.md'], '# Demo\n');
      assert.equal(scan.textFiles['node_modules/pkg/index.js'], undefined);
      assert.equal(scan.textFiles['.git/HEAD'], undefined);
      assert.equal(scan.textFiles['assets/logo.bin'], undefined);
      assert.ok(scan.skippedIgnored >= 2, 'should skip node_modules and .git');
      assert.equal(scan.skippedBinary, 1, 'should skip binary file');
      assert.equal(scan.truncatedByFileLimit, false);

      // Enforce safe file count limit
      const limitedBackend = new Modular.LocalDirectoryBackend(mock.handle, { maxFiles: 1 });
      const limitedScan = await limitedBackend.scanWorkspace();
      assert.equal(limitedScan.truncatedByFileLimit, true);
      assert.equal(Object.keys(limitedScan.textFiles).length, 1);
    }
  );

  await runTest(
    '[L3] LocalDirectoryBackend serializes concurrent writes through FIFO write queue',
    async () => {
      const mock = createMockFs('queue-test', { 'app.js': 'v0' }, { writeDelayMs: 12 });
      const backend = new Modular.LocalDirectoryBackend(mock.handle);
      await backend.scanWorkspace();

      await Promise.all([
        backend.writeTextFile('app.js', 'v1'),
        backend.writeTextFile('app.js', 'v2'),
        backend.writeTextFile('app.js', 'v3')
      ]);

      assert.equal(
        mock.getMaxConcurrentWritables(),
        1,
        'concurrent createWritable() calls must never overlap'
      );
      assert.equal(mock.readDiskText('app.js'), 'v3', 'final content must match last queued write');
    }
  );

  await runTest(
    '[L4] LocalDirectoryBackend renameFile works both with and without handle.move()',
    async () => {
      // Without handle.move(): must copy, close, and only then remove source
      const noMoveMock = createMockFs('no-move', { 'a.js': 'hello' }, { supportMove: false });
      const noMoveBackend = new Modular.LocalDirectoryBackend(noMoveMock.handle);
      await noMoveBackend.scanWorkspace();
      await noMoveBackend.renameFile('a.js', 'sub/b.js');

      assert.equal(noMoveMock.existsOnDisk('a.js'), false);
      assert.equal(noMoveMock.readDiskText('sub/b.js'), 'hello');
      const closeIdx = noMoveMock.opLog.indexOf('close:b.js');
      const removeIdx = noMoveMock.opLog.indexOf('remove:a.js');
      assert.ok(
        closeIdx !== -1 && removeIdx !== -1 && closeIdx < removeIdx,
        'must close destination before removing source'
      );

      // With handle.move()
      const moveMock = createMockFs('with-move', { 'x.js': 'world' }, { supportMove: true });
      const moveBackend = new Modular.LocalDirectoryBackend(moveMock.handle);
      await moveBackend.scanWorkspace();
      await moveBackend.renameFile('x.js', 'y.js');
      assert.equal(moveMock.existsOnDisk('x.js'), false);
      assert.equal(moveMock.readDiskText('y.js'), 'world');
      assert.ok(moveMock.opLog.includes('move:y.js'));
    }
  );

  await runTest(
    '[L5] LocalDirectoryBackend detects external disk modification and external deletion',
    async () => {
      const mock = createMockFs('conflict-test', { 'main.js': 'initial' });
      const backend = new Modular.LocalDirectoryBackend(mock.handle);
      await backend.scanWorkspace();

      const cleanCheck = await backend.checkConflict('main.js');
      assert.equal(cleanCheck.conflict, false);

      mock.externalModify('main.js', 'changed externally');
      const modCheck = await backend.checkConflict('main.js');
      assert.equal(modCheck.conflict, true);
      assert.equal(modCheck.reason, 'modified');

      mock.externalDelete('main.js');
      const delCheck = await backend.checkConflict('main.js');
      assert.equal(delCheck.conflict, true);
      assert.equal(delCheck.reason, 'deleted');
    }
  );

  await runTest(
    '[L6] WorkspaceStorage persists and deletes FileSystemDirectoryHandle in IndexedDB v3',
    async () => {
      const stores = new Map();
      let openedVersion = 0;
      const origIdb = globalThis.indexedDB;
      globalThis.indexedDB = {
        open(_name, version) {
          openedVersion = version;
          const req = {};
          const db = {
            objectStoreNames: {
              contains: (s) => stores.has(s)
            },
            createObjectStore(s) {
              if (!stores.has(s)) stores.set(s, new Map());
            },
            transaction(storeName) {
              return {
                objectStore(s) {
                  const map = stores.get(s);
                  return {
                    put(val) {
                      const r = {};
                      map.set(val.labId || val.id, val);
                      setTimeout(() => r.onsuccess && r.onsuccess(), 0);
                      return r;
                    },
                    get(key) {
                      const r = { result: map.get(key) };
                      setTimeout(() => r.onsuccess && r.onsuccess(), 0);
                      return r;
                    },
                    delete(key) {
                      const r = {};
                      map.delete(key);
                      setTimeout(() => r.onsuccess && r.onsuccess(), 0);
                      return r;
                    }
                  };
                }
              };
            }
          };
          setTimeout(() => {
            if (req.onupgradeneeded) {
              req.result = db;
              req.onupgradeneeded();
            }
            if (req.onsuccess) {
              req.result = db;
              req.onsuccess();
            }
          }, 0);
          return req;
        }
      };

      try {
        const storage = StorageMod.createWorkspaceStorage({ dbName: 'test-idb-handles' });
        const mock = createMockFs('persisted-dir', { 'a.txt': 'hi' });
        const saved = await storage.saveDirectoryHandle('lab-42', mock.handle, 'persisted-dir');
        assert.equal(saved, true);
        assert.ok(openedVersion >= 3, 'IndexedDB schema version must be upgraded to at least 3');
        assert.equal(
          stores.has('directory_handles'),
          true,
          'directory_handles object store must exist'
        );

        const loaded = await storage.loadDirectoryHandle('lab-42');
        assert.ok(loaded);
        assert.equal(loaded.labId, 'lab-42');
        assert.equal(loaded.name, 'persisted-dir');
        assert.equal(loaded.handle, mock.handle);

        const deleted = await storage.deleteDirectoryHandle('lab-42');
        assert.equal(deleted, true);
        const afterDelete = await storage.loadDirectoryHandle('lab-42');
        assert.equal(afterDelete, null);
      } finally {
        globalThis.indexedDB = origIdb;
      }
    }
  );

  await runTest(
    '[L7] Workbench mounts local folder, writes edits on save, and mirrors create/rename/delete + VFS',
    async () => {
      localStorageMock.clear();
      const mock = createMockFs('my-repo', {
        'index.js': 'console.log("v1");\n',
        'utils/math.js': 'export const add = (a, b) => a + b;\n'
      });
      const { host, wb, cleanup } = mountWorkbench({
        labId: 'local-mount-e2e',
        settings: { 'files.autoSave': 'off' }
      });

      try {
        const mounted = await wb.openLocalFolder({ handle: mock.handle, persist: false });
        assert.equal(mounted, true);
        assert.equal(wb.getLocalFolderState().mounted, true);
        assert.equal(wb.getLocalFolderState().folderName, 'my-repo');
        assert.equal(wb.files['index.js'], 'console.log("v1");\n');

        // Status bar shows mounted folder name
        const statusEl = host.querySelector('#cl-status-local-folder');
        assert.ok(statusEl);
        assert.ok(statusEl.textContent.includes('my-repo'));

        // Edit file & save
        wb.files['index.js'] = 'console.log("v2");\n';
        wb.saveFile('index.js');
        await wb.flushLocalFolderWrites();
        assert.equal(mock.readDiskText('index.js'), 'console.log("v2");\n');
        assert.equal(
          wb.shell.vfs.readFileSync('/workspace/index.js', 'utf8'),
          'console.log("v2");\n'
        );
        assert.equal(wb.kernel.fs.readFile('/workspace/index.js'), 'console.log("v2");\n');

        // Create folder & file
        wb.createFolder('components');
        wb.createFile('components/btn.js', 'export const Btn = 1;\n');
        await wb.flushLocalFolderWrites();
        assert.equal(mock.readDiskText('components/btn.js'), 'export const Btn = 1;\n');
        assert.equal(
          wb.kernel.fs.readFile('/workspace/components/btn.js'),
          'export const Btn = 1;\n'
        );

        // Rename file
        wb.renameFile('components/btn.js', 'components/button.js');
        await wb.flushLocalFolderWrites();
        assert.equal(mock.existsOnDisk('components/btn.js'), false);
        assert.equal(mock.readDiskText('components/button.js'), 'export const Btn = 1;\n');

        // Rename folder
        wb.renameFolder('utils', 'lib');
        await wb.flushLocalFolderWrites();
        assert.equal(mock.existsOnDisk('utils'), false);
        assert.equal(mock.readDiskText('lib/math.js'), 'export const add = (a, b) => a + b;\n');

        // Delete file & folder
        wb.deleteFile('components/button.js');
        wb.deleteFolder('components');
        await wb.flushLocalFolderWrites();
        assert.equal(mock.existsOnDisk('components/button.js'), false);
        assert.equal(mock.existsOnDisk('components'), false);

        // Refresh from disk picks up external additions
        mock.externalModify('index.js', 'console.log("from-disk");\n');
        await wb.refreshLocalFolder();
        assert.equal(wb.files['index.js'], 'console.log("from-disk");\n');

        // Close local folder
        await wb.closeLocalFolder();
        assert.equal(wb.getLocalFolderState().mounted, false);
      } finally {
        cleanup();
      }
    }
  );

  await runTest(
    '[L8] Workbench shows conflict prompt on external edit and supports Overwrite, Reload, and Cancel',
    async () => {
      const mock = createMockFs('conflict-wb', { 'note.txt': 'v1' });
      const { host, wb, cleanup } = mountWorkbench({
        labId: 'local-conflict-wb',
        settings: { 'files.autoSave': 'off' }
      });

      try {
        await wb.openLocalFolder({ handle: mock.handle, persist: false });

        // External edit on disk
        mock.externalModify('note.txt', 'external-v2');
        wb.files['note.txt'] = 'editor-v2';

        // Case 1: Cancel preserves in-memory edit and does NOT overwrite disk
        const cancelSave = wb._syncFileToLocalDisk('note.txt', wb.files['note.txt']);
        await new Promise((r) => setTimeout(r, 15));
        const cancelBtn = host.querySelector('[data-cl-action="local-conflict-cancel"]');
        assert.ok(cancelBtn, 'conflict modal must render Cancel button');
        cancelBtn.click();
        assert.equal(await cancelSave, false);
        assert.equal(mock.readDiskText('note.txt'), 'external-v2');
        assert.equal(wb.files['note.txt'], 'editor-v2');

        // Case 2: Reload from Disk updates editor content
        const reloadSave = wb._syncFileToLocalDisk('note.txt', wb.files['note.txt']);
        await new Promise((r) => setTimeout(r, 15));
        const reloadBtn = host.querySelector('[data-cl-action="local-conflict-reload"]');
        assert.ok(reloadBtn, 'conflict modal must render Reload from Disk button');
        reloadBtn.click();
        assert.equal(await reloadSave, true);
        assert.equal(wb.files['note.txt'], 'external-v2');

        // Case 3: Overwrite Disk replaces disk version
        mock.externalModify('note.txt', 'external-v3');
        wb.files['note.txt'] = 'editor-v3';
        const overwriteSave = wb._syncFileToLocalDisk('note.txt', wb.files['note.txt']);
        await new Promise((r) => setTimeout(r, 15));
        const overwriteBtn = host.querySelector('[data-cl-action="local-conflict-overwrite"]');
        assert.ok(overwriteBtn, 'conflict modal must render Overwrite Disk button');
        overwriteBtn.click();
        assert.equal(await overwriteSave, true);
        assert.equal(mock.readDiskText('note.txt'), 'editor-v3');
      } finally {
        cleanup();
      }
    }
  );

  await runTest(
    '[L9] Workbench restores persisted handle on reload with reconnect banner and one-click permission grant',
    async () => {
      const mock = createMockFs(
        'reloaded-project',
        { 'app.ts': 'export const ok = true;\n' },
        { permission: 'prompt', requestResult: 'granted' }
      );
      const { host, wb, cleanup } = mountWorkbench({ labId: 'local-reload-lab' });

      try {
        const storage = wb._getOrCreateIdbStorage();
        await storage.saveDirectoryHandle('local-reload-lab', mock.handle, 'reloaded-project');

        const restored = await wb._restorePersistedLocalFolder();
        assert.equal(restored, true);
        assert.equal(wb.getLocalFolderState().pendingReconnect, true);
        assert.equal(wb.getLocalFolderState().mounted, false);

        const banner = host.querySelector('#cl-local-folder-banner');
        assert.ok(banner);
        assert.equal(banner.style.display, 'flex', 'reconnect banner must be visible');

        // One-click reconnect
        const reconnected = await wb.reconnectLocalFolder();
        assert.equal(reconnected, true);
        assert.equal(wb.getLocalFolderState().mounted, true);
        assert.equal(wb.getLocalFolderState().pendingReconnect, false);
        assert.equal(banner.style.display, 'none', 'reconnect banner must hide after reconnect');
        assert.equal(wb.files['app.ts'], 'export const ok = true;\n');
      } finally {
        cleanup();
      }
    }
  );

  await runTest(
    '[L10] Disk write failure reports toast & error state without losing in-memory edits',
    async () => {
      const mock = createMockFs('error-project', { 'app.js': 'v1' });
      const { wb, cleanup } = mountWorkbench({ labId: 'local-error-lab' });

      try {
        await wb.openLocalFolder({ handle: mock.handle, persist: false });
        mock.failNextWriteWith(new Error('Disk full'));
        wb.files['app.js'] = 'v2-in-memory';
        const ok = await wb._syncFileToLocalDisk('app.js', wb.files['app.js']);
        assert.equal(ok, false);
        assert.equal(wb.files['app.js'], 'v2-in-memory', 'in-memory edits must be preserved');
        assert.equal(wb.getLocalFolderState().syncState, 'error');
      } finally {
        cleanup();
      }
    }
  );

  await runTest(
    '[L11] Unsupported browser fallback shows modal and triggers promptImportFolder with no exceptions',
    async () => {
      const { host, wb, cleanup } = mountWorkbench({ labId: 'local-unsupported-lab' });
      const origPicker = globalThis.showDirectoryPicker;
      delete globalThis.showDirectoryPicker;
      let fallbackTriggered = false;
      wb.promptImportFolder = () => {
        fallbackTriggered = true;
        return true;
      };

      try {
        assert.equal(wb.isLocalFolderSupported(), false);
        const openPromise = wb.openLocalFolder();
        await new Promise((r) => setTimeout(r, 10));
        const importBtn = host.querySelector('[data-cl-action="use-import-folder-fallback"]');
        assert.ok(importBtn, 'unsupported modal must offer Import Local Folder (One-Shot) button');
        importBtn.click();
        await openPromise;
        assert.equal(
          fallbackTriggered,
          true,
          'clicking fallback button must invoke promptImportFolder'
        );
      } finally {
        if (origPicker !== undefined) globalThis.showDirectoryPicker = origPicker;
        cleanup();
      }
    }
  );

  await runTest(
    '[L12] LocalDirectoryBackend rejects traversal segments, NUL bytes, and out-of-workspace absolute paths',
    async () => {
      const mock = createMockFs('traversal-guard', { 'src/app.ts': 'export const ok = 1;\n' });
      const backend = new Modular.LocalDirectoryBackend(mock.handle);
      const enc = new TextEncoder();

      const invalidPaths = [
        '/workspace/../traversal-canary.txt',
        '../entry-canary.txt',
        '..\\win-canary.txt',
        'src/../escape.txt',
        'src/..\\escape.txt',
        './dot-canary.txt',
        '/workspace/./dot-canary.txt',
        '.',
        'src/nul\0byte.txt',
        '\0',
        '/etc/passwd',
        '/',
        '/workspace-other/escape.txt',
        '\\etc\\passwd'
      ];

      for (const badPath of invalidPaths) {
        await assert.rejects(
          () => backend.writeTextFile(badPath, 'canary-text'),
          (err) => err && err.code === 'ERR_INVALID_ARGUMENT',
          `writeTextFile must reject "${badPath}" with ERR_INVALID_ARGUMENT`
        );
        await assert.rejects(
          () => backend.writeEntry(badPath, enc.encode('canary-entry')),
          (err) => err && err.code === 'ERR_INVALID_ARGUMENT',
          `writeEntry must reject "${badPath}" with ERR_INVALID_ARGUMENT`
        );
      }

      // Ensure no canary files were created in rootHandle
      assert.equal(mock.existsOnDisk('traversal-canary.txt'), false);
      assert.equal(mock.existsOnDisk('entry-canary.txt'), false);
      assert.equal(mock.existsOnDisk('win-canary.txt'), false);
      assert.equal(mock.existsOnDisk('etc/passwd'), false);

      // Valid relative paths and valid /workspace paths continue to work
      await backend.writeTextFile('/workspace/src/valid.ts', 'valid-abs');
      assert.equal(mock.readDiskText('src/valid.ts'), 'valid-abs');
      await backend.writeEntry('src\\win-valid.ts', enc.encode('valid-rel'));
      assert.equal(mock.readDiskText('src/win-valid.ts'), 'valid-rel');
      assert.equal(backend.getTrackedMeta(''), undefined);
      assert.equal(backend.getTrackedMeta('/workspace'), undefined);
    }
  );

  await runTest(
    '[L13] scanWorkspace returns null-prototype textFiles without prototype key collisions',
    async () => {
      const initial = Object.create(null);
      initial['__proto__'] = 'proto-file-content';
      initial['index.js'] = 'console.log(1);\n';
      const mock = createMockFs('proto-safe', initial);
      const backend = new Modular.LocalDirectoryBackend(mock.handle);

      const scan = await backend.scanWorkspace();
      assert.equal(
        Object.getPrototypeOf(scan.textFiles),
        null,
        'scan.textFiles must have a null prototype'
      );
      assert.equal(
        typeof scan.textFiles['constructor'],
        'undefined',
        'Object.prototype keys like constructor must not be exposed'
      );
      assert.equal(
        Object.hasOwn(scan.textFiles, '__proto__'),
        true,
        '__proto__ filename must be stored as an own property'
      );
      assert.equal(scan.textFiles['__proto__'], 'proto-file-content');
      assert.equal(scan.textFiles['index.js'], 'console.log(1);\n');

      // Workbench _applyLocalWorkspaceScan must preserve null-prototype isolation
      const { wb, cleanup } = mountWorkbench({ labId: 'local-proto-lab' });
      try {
        await wb.openLocalFolder({ handle: mock.handle, persist: false });
        assert.equal(
          Object.getPrototypeOf(wb.files),
          null,
          'wb.files must have a null prototype after local workspace scan'
        );
        assert.equal(typeof wb.files['constructor'], 'undefined');
        assert.equal(wb.files['__proto__'], 'proto-file-content');
      } finally {
        cleanup();
      }
    }
  );

  await runTest(
    '[L14] LocalDirectoryBackend.scanWorkspace runs concurrent reads within configured scanConcurrency bound',
    async () => {
      const files = {};
      for (let d = 0; d < 6; d++) {
        for (let f = 0; f < 4; f++) {
          files[`dir${d}/file${f}.txt`] = `content-${d}-${f}`;
        }
      }

      // Custom scanConcurrency bound of 4
      const boundedMock = createMockFs('bounded-scan', files, { readDelayMs: 5, dirDelayMs: 5 });
      const boundedBackend = new Modular.LocalDirectoryBackend(boundedMock.handle, {
        scanConcurrency: 4
      });
      const boundedScan = await boundedBackend.scanWorkspace();
      assert.equal(boundedScan.files.size, 24);
      assert.equal(boundedScan.folders.size, 6);
      assert.equal(boundedScan.truncatedByFileLimit, false);
      assert.ok(
        boundedMock.getMaxConcurrentReads() > 1,
        `expected parallel file reads (>1), got ${boundedMock.getMaxConcurrentReads()}`
      );
      assert.ok(
        boundedMock.getMaxConcurrentReads() <= 4,
        `expected peak concurrent reads <= 4, got ${boundedMock.getMaxConcurrentReads()}`
      );
      assert.ok(
        boundedMock.getMaxConcurrentOps() <= 4,
        `expected peak concurrent FS ops <= 4, got ${boundedMock.getMaxConcurrentOps()}`
      );

      // Default scanConcurrency (16)
      const largeFiles = {};
      for (let i = 0; i < 32; i++) {
        largeFiles[`pkg${i % 8}/mod${i}.js`] = `export const v = ${i};\n`;
      }
      const defaultMock = createMockFs('default-concurrency', largeFiles, { readDelayMs: 5 });
      const defaultBackend = new Modular.LocalDirectoryBackend(defaultMock.handle);
      const defaultScan = await defaultBackend.scanWorkspace();
      assert.equal(defaultScan.files.size, 32);
      assert.ok(
        defaultMock.getMaxConcurrentReads() > 1,
        `expected parallel file reads with default concurrency, got ${defaultMock.getMaxConcurrentReads()}`
      );
      assert.ok(
        defaultMock.getMaxConcurrentReads() <= 16,
        `expected default concurrency bound <= 16, got ${defaultMock.getMaxConcurrentReads()}`
      );
    }
  );

  await runTest(
    '[L15] LocalDirectoryBackend.scanWorkspace enforces maxFiles truncation under concurrent reads',
    async () => {
      const files = {};
      for (let i = 0; i < 30; i++) {
        files[`src/file-${String(i).padStart(2, '0')}.txt`] = `payload-${i}`;
      }
      const mock = createMockFs('maxfiles-concurrent', files, { readDelayMs: 4 });
      const backend = new Modular.LocalDirectoryBackend(mock.handle, {
        maxFiles: 5,
        scanConcurrency: 12
      });
      const scan = await backend.scanWorkspace();
      assert.equal(scan.truncatedByFileLimit, true);
      assert.equal(scan.files.size, 5, 'files.size must never exceed maxFiles');
      assert.equal(
        Object.keys(scan.textFiles).length,
        5,
        'textFiles count must never exceed maxFiles'
      );
      assert.equal(scan.metadata.size, 5, 'metadata must not store truncated files');
      assert.ok(
        mock.getFileCallCount() < 30,
        `workers must stop starting new reads once maxFiles is reached (got ${mock.getFileCallCount()} calls)`
      );

      // Exact-fit count must not mark truncatedByFileLimit
      const exactFiles = {
        'a.txt': 'a',
        'b.txt': 'b',
        'c.txt': 'c',
        'd.txt': 'd',
        'e.txt': 'e'
      };
      const exactMock = createMockFs('exact-maxfiles', exactFiles, { readDelayMs: 3 });
      const exactBackend = new Modular.LocalDirectoryBackend(exactMock.handle, {
        maxFiles: 5,
        scanConcurrency: 12
      });
      const exactScan = await exactBackend.scanWorkspace();
      assert.equal(exactScan.truncatedByFileLimit, false);
      assert.equal(exactScan.files.size, 5);
    }
  );

  await runTest(
    '[L16] LocalDirectoryBackend.scanWorkspace enforces maxTotalBytes and mixed filtering under concurrency',
    async () => {
      const hundredBytes = 'x'.repeat(100);
      const files = {
        'node_modules/ignored/index.js': 'ignored',
        '.git/HEAD': 'ref: refs/heads/main',
        '.git/config': '[core]',
        '.git/description': 'desc',
        'assets/bin.dat': new Uint8Array([0, 1, 2, 3, 4]),
        'docs/oversized.txt': 'y'.repeat(300),
        'docs/broken.txt': 'unreadable'
      };
      for (let i = 0; i < 8; i++) {
        files[`src/f${i}.txt`] = hundredBytes;
      }

      const mock = createMockFs('mixed-concurrent', files, {
        readDelayMs: 3,
        failReadNames: new Set(['broken.txt'])
      });
      const backend = new Modular.LocalDirectoryBackend(mock.handle, {
        maxFileBytes: 250,
        maxTotalBytes: 350,
        scanConcurrency: 8,
        includeGit: true,
        maxGitFiles: 1
      });
      const scan = await backend.scanWorkspace();

      let acceptedBytes = 0;
      for (const bytes of scan.files.values()) {
        acceptedBytes += bytes.byteLength;
      }
      assert.ok(
        acceptedBytes <= 350,
        `accepted bytes (${acceptedBytes}) must never exceed maxTotalBytes (350)`
      );
      assert.equal(scan.skippedBinary, 1, 'should skip binary file');
      assert.equal(
        scan.metadata.has('assets/bin.dat'),
        true,
        'should record metadata for readable non-oversized file before binary filtering'
      );
      assert.ok(
        backend.getTrackedMeta('assets/bin.dat'),
        'backend.fileMeta should be updated when scan finishes'
      );
      assert.equal(
        scan.skippedOversized,
        1 +
          (8 -
            (scan.files.size -
              (scan.files.has('.git/HEAD') ||
              scan.files.has('.git/config') ||
              scan.files.has('.git/description')
                ? 1
                : 0))),
        'oversized single file and files exceeding maxTotalBytes should be counted in skippedOversized'
      );
      assert.equal(
        scan.skippedIgnored,
        4,
        'should count node_modules dir (1) + excess .git files (2) + per-file read error (1)'
      );
      assert.equal(scan.truncatedByFileLimit, false);
      assert.equal(scan.folders.has('src'), true);
      assert.equal(scan.folders.has('assets'), true);
      assert.equal(scan.folders.has('docs'), true);
      assert.equal(scan.folders.has('.git'), true);
      assert.equal(scan.folders.has('node_modules'), false);
    }
  );

  await runTest(
    '[L17] Multi-file replace and workspace undo sync to local disk within autosave delay and respect files.autoSave',
    async () => {
      const mock = createMockFs('replace-project', {
        'a.js': 'const foo = 1;\n',
        'b.js': 'export const x = foo + 2;\n'
      });
      const { wb, cleanup } = mountWorkbench({
        labId: 'local-replace-sync',
        settings: { 'files.autoSave': 'afterDelay', 'files.autoSaveDelay': 60 }
      });

      try {
        await wb.openLocalFolder({ handle: mock.handle, persist: false });

        // Multi-file replace marks both files dirty and syncs to disk after autosave delay
        const res = wb.replaceInWorkspace({ query: 'foo', replacement: 'bar' });
        assert.equal(res.filesAffected.length, 2);
        assert.equal(wb._dirtyFiles.has('a.js'), true);
        assert.equal(wb._dirtyFiles.has('b.js'), true);
        await new Promise((r) => setTimeout(r, 110));
        await wb.flushLocalFolderWrites();
        assert.equal(mock.readDiskText('a.js'), 'const bar = 1;\n');
        assert.equal(mock.readDiskText('b.js'), 'export const x = bar + 2;\n');
        assert.equal(wb._dirtyFiles.size, 0, 'dirty flags should clear after disk writes succeed');

        // Workspace undo marks both files dirty and syncs restored content back to disk
        const undone = wb.undoLastReplace();
        assert.ok(undone && undone.restoredFiles && undone.restoredFiles.length === 2);
        assert.equal(wb._dirtyFiles.has('a.js'), true);
        assert.equal(wb._dirtyFiles.has('b.js'), true);
        await new Promise((r) => setTimeout(r, 110));
        await wb.flushLocalFolderWrites();
        assert.equal(mock.readDiskText('a.js'), 'const foo = 1;\n');
        assert.equal(mock.readDiskText('b.js'), 'export const x = foo + 2;\n');
        assert.equal(wb._dirtyFiles.size, 0);

        // Respect files.autoSave: 'off' — edits stay dirty and do NOT auto-write to disk
        wb.configuration.setUserSetting('files.autoSave', 'off');
        wb.replaceInWorkspace({ query: 'foo', replacement: 'baz' });
        assert.equal(wb._dirtyFiles.has('a.js'), true);
        assert.equal(wb._dirtyFiles.has('b.js'), true);
        await new Promise((r) => setTimeout(r, 110));
        await wb.flushLocalFolderWrites();
        assert.equal(mock.readDiskText('a.js'), 'const foo = 1;\n');
        assert.equal(mock.readDiskText('b.js'), 'export const x = foo + 2;\n');
        assert.equal(wb._dirtyFiles.size, 2, 'files must remain dirty when autoSave is off');
      } finally {
        cleanup();
      }
    }
  );

  await runTest(
    '[L18] Inline diff editor syncFileToWorkbench marks file dirty and syncs to mounted local folder',
    async () => {
      const mock = createMockFs('diff-sync-project', {
        'app.js': 'const v = 1;\n'
      });
      const { wb, cleanup } = mountWorkbench({
        labId: 'local-diff-sync',
        settings: { 'files.autoSave': 'afterDelay', 'files.autoSaveDelay': 60 }
      });

      try {
        await wb.openLocalFolder({ handle: mock.handle, persist: false });
        const DiffCls =
          CodeLab.CodeLabWorkbenchComponents &&
          CodeLab.CodeLabWorkbenchComponents.CodeLabDiffEditorManager;
        assert.ok(DiffCls, 'Expected CodeLabDiffEditorManager to be exposed');
        const mgr = new DiffCls(wb);

        mgr.syncFileToWorkbench('app.js', 'const v = 42;\n');
        assert.equal(wb._dirtyFiles.has('app.js'), true, 'inline diff edit must mark file dirty');
        await new Promise((r) => setTimeout(r, 110));
        await wb.flushLocalFolderWrites();
        assert.equal(mock.readDiskText('app.js'), 'const v = 42;\n');
        assert.equal(wb._dirtyFiles.has('app.js'), false, 'dirty flag clears after disk write');
      } finally {
        cleanup();
      }
    }
  );

  await runTest(
    '[L19] Refresh from disk with dirty files prompts and supports Cancel, Save and Refresh, Discard and Reload, and aborts on failed/canceled save',
    async () => {
      const mock = createMockFs('refresh-guard-project', {
        'a.js': 'a-v1',
        'b.js': 'b-v1'
      });
      const { host, wb, cleanup } = mountWorkbench({
        labId: 'local-refresh-guard',
        settings: { 'files.autoSave': 'off' }
      });

      try {
        await wb.openLocalFolder({ handle: mock.handle, persist: false });

        // Make a.js dirty and externally modify b.js on disk
        wb.files['a.js'] = 'a-local-dirty';
        wb._markFileDirty('a.js');
        mock.externalModify('b.js', 'b-disk-v2');

        // Case 1: Clicking status bar pill opens confirmation modal; Cancel preserves dirty edit
        const statusBtn = host.querySelector('#cl-status-local-folder');
        assert.ok(statusBtn);
        statusBtn.click();
        await new Promise((r) => setTimeout(r, 15));
        const modal = host.querySelector('#local-refresh-dirty-modal');
        assert.ok(modal, 'dirty refresh must open confirmation modal');
        assert.ok(modal.textContent.includes('1 file'), 'modal must display dirty file count');
        const cancelBtn = host.querySelector('[data-cl-action="local-refresh-cancel"]');
        assert.ok(cancelBtn);
        cancelBtn.click();
        await new Promise((r) => setTimeout(r, 15));
        assert.equal(wb.files['a.js'], 'a-local-dirty', 'Cancel must preserve dirty edits');
        assert.equal(wb.files['b.js'], 'b-v1', 'Cancel must not overwrite workspace from disk');
        assert.equal(wb._dirtyFiles.has('a.js'), true);

        // Case 2: Save and Refresh aborts if a disk write fails
        mock.failNextWriteWith(new Error('IO failure'));
        const failedRefresh = wb.refreshLocalFolder();
        await new Promise((r) => setTimeout(r, 15));
        const saveBtn1 = host.querySelector('[data-cl-action="local-refresh-save"]');
        assert.ok(saveBtn1);
        saveBtn1.click();
        assert.equal(await failedRefresh, false, 'Save and Refresh must abort when write fails');
        assert.equal(wb.files['a.js'], 'a-local-dirty');
        assert.equal(wb._dirtyFiles.has('a.js'), true);

        // Case 3: Save and Refresh flushes dirty file then pulls external disk changes
        const saveRefresh = wb.refreshLocalFolder();
        await new Promise((r) => setTimeout(r, 15));
        const saveBtn2 = host.querySelector('[data-cl-action="local-refresh-save"]');
        assert.ok(saveBtn2);
        saveBtn2.click();
        assert.equal(await saveRefresh, true);
        assert.equal(mock.readDiskText('a.js'), 'a-local-dirty');
        assert.equal(wb.files['a.js'], 'a-local-dirty');
        assert.equal(wb.files['b.js'], 'b-disk-v2');
        assert.equal(wb._dirtyFiles.size, 0);

        // Case 4: Discard and Reload discards local dirty edit and loads disk content
        wb.files['a.js'] = 'a-to-discard';
        wb._markFileDirty('a.js');
        mock.externalModify('a.js', 'a-disk-v3');
        const discardRefresh = wb.refreshLocalFolder();
        await new Promise((r) => setTimeout(r, 15));
        const discardBtn = host.querySelector('[data-cl-action="local-refresh-discard"]');
        assert.ok(discardBtn);
        discardBtn.click();
        assert.equal(await discardRefresh, true);
        assert.equal(wb.files['a.js'], 'a-disk-v3');
        assert.equal(wb._dirtyFiles.size, 0);
      } finally {
        cleanup();
      }
    }
  );

  await runTest(
    '[L20] Canceling a conflict modal keeps the file dirty and a subsequent refresh prompts before discarding',
    async () => {
      const mock = createMockFs('conflict-dirty-refresh', { 'note.txt': 'v1' });
      const { host, wb, cleanup } = mountWorkbench({
        labId: 'local-conflict-dirty-refresh',
        settings: { 'files.autoSave': 'off' }
      });

      try {
        await wb.openLocalFolder({ handle: mock.handle, persist: false });
        mock.externalModify('note.txt', 'external-v2');
        wb.files['note.txt'] = 'editor-v2';

        // Cancel conflict modal -> file stays dirty
        const syncPromise = wb._syncFileToLocalDisk('note.txt', wb.files['note.txt']);
        await new Promise((r) => setTimeout(r, 15));
        host.querySelector('[data-cl-action="local-conflict-cancel"]').click();
        assert.equal(await syncPromise, false);
        assert.equal(
          wb._dirtyFiles.has('note.txt'),
          true,
          'canceled conflict must keep file dirty'
        );

        // Subsequent refresh prompts before discarding
        const refreshPromise = wb.refreshLocalFolder();
        await new Promise((r) => setTimeout(r, 15));
        const modal = host.querySelector('#local-refresh-dirty-modal');
        assert.ok(modal, 'refresh after canceled conflict must prompt before discarding');
        host.querySelector('[data-cl-action="local-refresh-cancel"]').click();
        assert.equal(await refreshPromise, false);
        assert.equal(wb.files['note.txt'], 'editor-v2');
        assert.equal(wb._dirtyFiles.has('note.txt'), true);
      } finally {
        cleanup();
      }
    }
  );

  await runTest(
    '[L21] NotAllowedError transitions banner and status bar to re-authorize state, and clicking either re-grants permission and flushes dirty files without unmounting',
    async () => {
      const mock = createMockFs(
        'reauth-project',
        { 'app.js': 'v1' },
        { permission: 'granted', requestResult: 'denied' }
      );
      const { host, wb, cleanup } = mountWorkbench({
        labId: 'local-reauth-lab',
        settings: { 'files.autoSave': 'off' }
      });

      try {
        await wb.openLocalFolder({ handle: mock.handle, persist: false });
        const initialBackend = wb._localFolderBackend;

        // Trigger NotAllowedError on write
        mock.failNextWriteWith(makeDomError('NotAllowedError', 'Write permission revoked'));
        wb.files['app.js'] = 'v2-unsaved';
        wb._markFileDirty('app.js');
        const ok = await wb._syncFileToLocalDisk('app.js', wb.files['app.js']);
        assert.equal(ok, false);

        // Verify permission-required state, banner visible with Re-authorize Folder, status bar pill updated
        const state1 = wb.getLocalFolderState();
        assert.equal(state1.mounted, true, 'must not unmount on NotAllowedError');
        assert.equal(state1.syncState, 'permission-required');
        assert.equal(state1.permissionRequired, true);
        assert.equal(wb._localFolderBackend, initialBackend);
        assert.equal(wb._dirtyFiles.has('app.js'), true);

        const banner = host.querySelector('#cl-local-folder-banner');
        const bannerBtn = host.querySelector('[data-cl-action="local-folder-reconnect"]');
        const statusBtn = host.querySelector('#cl-status-local-folder');
        assert.equal(banner.style.display, 'flex', 'banner must surface on NotAllowedError');
        assert.equal(bannerBtn.textContent, 'Re-authorize Folder');
        assert.equal(statusBtn.getAttribute('data-local-sync'), 'permission-required');
        assert.ok(statusBtn.textContent.includes('Re-authorize'));

        // Denied re-auth preserves mount, in-memory edits, and dirty flags
        const deniedRes = await wb.reauthorizeLocalFolder();
        assert.equal(deniedRes, false);
        assert.equal(wb._localFolderBackend, initialBackend, 'denied re-auth must not unmount');
        assert.equal(wb.files['app.js'], 'v2-unsaved');
        assert.equal(wb._dirtyFiles.has('app.js'), true);
        assert.equal(wb.getLocalFolderState().syncState, 'permission-required');

        // Clicking status bar pill when permission is granted re-authorizes and flushes dirty files
        mock.setRequestResult('granted');
        statusBtn.click();
        await new Promise((r) => setTimeout(r, 25));
        await wb.flushLocalFolderWrites();
        assert.equal(wb._localFolderBackend, initialBackend, 're-auth must keep same backend');
        assert.equal(mock.readDiskText('app.js'), 'v2-unsaved', 'dirty file must flush to disk');
        assert.equal(wb._dirtyFiles.size, 0, 'dirty flag must clear after flush');
        assert.equal(wb.getLocalFolderState().syncState, 'synced');
        assert.equal(banner.style.display, 'none', 'banner must hide after re-authorization');

        // Also verify clicking the banner's Re-authorize Folder button works
        mock.failNextWriteWith(makeDomError('NotAllowedError', 'Write permission revoked again'));
        wb.files['app.js'] = 'v3-via-banner';
        wb._markFileDirty('app.js');
        assert.equal(await wb._syncFileToLocalDisk('app.js', wb.files['app.js']), false);
        assert.equal(banner.style.display, 'flex');

        bannerBtn.click();
        await new Promise((r) => setTimeout(r, 25));
        await wb.flushLocalFolderWrites();
        assert.equal(mock.readDiskText('app.js'), 'v3-via-banner');
        assert.equal(wb._dirtyFiles.size, 0);
        assert.equal(wb.getLocalFolderState().syncState, 'synced');
        assert.equal(banner.style.display, 'none');
      } finally {
        cleanup();
      }
    }
  );

  const VALID_PNG_67 = new Uint8Array([
    0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 0x00, 0x00, 0x00, 0x0d, 0x49, 0x48, 0x44, 0x52,
    0x00, 0x00, 0x00, 0x01, 0x00, 0x00, 0x00, 0x01, 0x08, 0x06, 0x00, 0x00, 0x00, 0x1f, 0x15, 0xc4,
    0x89, 0x00, 0x00, 0x00, 0x0a, 0x49, 0x44, 0x41, 0x54, 0x78, 0x9c, 0x63, 0x00, 0x01, 0x00, 0x00,
    0x05, 0x00, 0x01, 0x0d, 0x0a, 0x2d, 0xb4, 0x00, 0x00, 0x00, 0x00, 0x49, 0x45, 0x4e, 0x44, 0xae,
    0x42, 0x60, 0x82
  ]);

  const UPDATED_PNG_71 = new Uint8Array([...VALID_PNG_67, 0xde, 0xad, 0xbe, 0xef]);

  await runTest(
    '[L22] LocalDirectoryBackend.writeBinaryFile writes raw Uint8Array bytes, updates fileMeta, and validates arguments',
    async () => {
      const mock = createMockFs('binary-write-project', {}, { writeDelayMs: 5 });
      const backend = new Modular.LocalDirectoryBackend(mock.handle);

      const input = new Uint8Array(VALID_PNG_67);
      const writePromise = backend.writeBinaryFile('assets/logo.png', input);
      // Mutate caller buffer immediately after enqueueing to confirm defensive copy
      input[0] = 0x00;
      const meta = await writePromise;

      assert.equal(meta.size, VALID_PNG_67.byteLength);
      assert.ok(meta.lastModified > 0);
      assert.deepEqual(mock.readDiskBytes('assets/logo.png'), VALID_PNG_67);
      assert.deepEqual(backend.getTrackedMeta('assets/logo.png'), meta);

      const conflictCheck = await backend.checkConflict('assets/logo.png');
      assert.equal(conflictCheck.conflict, false);

      await assert.rejects(() => backend.writeBinaryFile('', VALID_PNG_67), /must not be empty/i);
      await assert.rejects(() => backend.writeBinaryFile('bad.png', 'not-bytes'), /Uint8Array/i);
    }
  );

  await runTest(
    '[L23] Save All on mounted folder preserves 67-byte PNG on disk while saving edited text files',
    async () => {
      const mock = createMockFs('save-all-png-project', {
        'index.html': '<h1>Hello</h1>',
        'logo.png': VALID_PNG_67
      });
      const { wb, cleanup } = mountWorkbench({
        labId: 'local-save-all-png',
        settings: { 'files.autoSave': 'off' }
      });

      try {
        await wb.openLocalFolder({ handle: mock.handle, persist: false });
        assert.deepEqual(mock.readDiskBytes('logo.png'), VALID_PNG_67);

        wb.files['index.html'] = '<h1>Updated</h1>';
        wb._markFileDirty('index.html');
        mock.opLog.length = 0;

        wb.saveAllFiles();
        await wb.flushLocalFolderWrites();

        assert.equal(mock.readDiskText('index.html'), '<h1>Updated</h1>');
        assert.deepEqual(
          mock.readDiskBytes('logo.png'),
          VALID_PNG_67,
          'Save All must preserve exact 67-byte PNG on disk'
        );
        assert.equal(
          mock.opLog.some((entry) => entry.includes('logo.png')),
          false,
          'Save All must skip unmodified binary placeholder without rewriting disk'
        );
      } finally {
        cleanup();
      }
    }
  );

  await runTest(
    '[L24] Single-file Save on focused raster image tab and _vfsWriteFile guard keep VFS and disk PNG intact',
    async () => {
      const mock = createMockFs('single-save-png-project', {
        'index.html': '<img src="logo.png" />',
        'logo.png': VALID_PNG_67
      });
      const { wb, cleanup } = mountWorkbench({
        labId: 'local-single-save-png',
        settings: { 'files.autoSave': 'off' }
      });

      try {
        await wb.openLocalFolder({ handle: mock.handle, persist: false });
        wb.openFile('logo.png');
        assert.equal(wb.activeFile, 'logo.png');
        mock.opLog.length = 0;

        wb.saveActiveFile({ manual: true });
        await wb.flushLocalFolderWrites();
        wb.saveFile('logo.png');
        await wb.flushLocalFolderWrites();
        wb._vfsWriteFile('logo.png', '');

        const vfsBytes = wb.shell.vfs.readFileSync('/workspace/logo.png');
        assert.ok(vfsBytes instanceof Uint8Array, 'VFS copy must remain Uint8Array');
        assert.deepEqual(vfsBytes, VALID_PNG_67, 'VFS PNG bytes must remain intact');
        assert.deepEqual(
          mock.readDiskBytes('logo.png'),
          VALID_PNG_67,
          'Local disk PNG bytes must remain intact'
        );
        assert.equal(
          mock.opLog.some((entry) => entry.includes('logo.png')),
          false,
          'Single-file Save on unmodified binary image must not write to disk'
        );
      } finally {
        cleanup();
      }
    }
  );

  await runTest(
    '[L25] exportProjectZip synchronously embeds real Uint8Array raster bytes alongside text files',
    async () => {
      const mock = createMockFs('zip-export-png-project', {
        'index.html': '<h1>Site</h1><img src="assets/logo.png">',
        'styles.css': 'body { margin: 0; }',
        'assets/logo.png': VALID_PNG_67
      });
      const { wb, cleanup } = mountWorkbench({
        labId: 'local-zip-export-png',
        settings: { 'files.autoSave': 'off' }
      });

      try {
        await wb.openLocalFolder({ handle: mock.handle, persist: false });

        const zipBytes = wb.exportProjectZip();
        assert.ok(
          zipBytes instanceof Uint8Array && zipBytes.byteLength > 0,
          'exportProjectZip must remain synchronous and return Uint8Array'
        );

        const extracted = await CodeLab.CodeLabZip.extractZipDetailed(zipBytes, {
          allowRasterImages: true,
          skipBinary: true
        });
        assert.equal(extracted.files['index.html'], '<h1>Site</h1><img src="assets/logo.png">');
        assert.equal(extracted.files['styles.css'], 'body { margin: 0; }');
        assert.ok(
          extracted.binaryFiles['assets/logo.png'] instanceof Uint8Array,
          'extracted raster image must be Uint8Array'
        );
        assert.deepEqual(
          extracted.binaryFiles['assets/logo.png'],
          VALID_PNG_67,
          'exported ZIP PNG must match original 67 bytes byte-for-byte'
        );
      } finally {
        cleanup();
      }
    }
  );

  await runTest(
    '[L26] Importing a new PNG or saving a plot PNG in a mounted folder syncs full bytes via writeBinaryFile',
    async () => {
      const mock = createMockFs('import-png-project', {
        'index.html': '<h1>Empty</h1>'
      });
      const { wb, cleanup } = mountWorkbench({
        labId: 'local-import-png',
        settings: { 'files.autoSave': 'off' }
      });

      try {
        await wb.openLocalFolder({ handle: mock.handle, persist: false });

        const imported = await wb.importDroppedFiles([
          {
            name: 'badge.png',
            type: 'image/png',
            size: VALID_PNG_67.byteLength,
            arrayBuffer: async () => VALID_PNG_67.buffer.slice(0)
          }
        ]);
        assert.deepEqual(imported, ['badge.png']);
        assert.equal(wb._dirtyFiles.has('badge.png'), true, 'imported PNG must be marked dirty');

        wb.saveAllFiles();
        await wb.flushLocalFolderWrites();

        assert.deepEqual(
          mock.readDiskBytes('badge.png'),
          VALID_PNG_67,
          'imported PNG must be written to local disk with full bytes'
        );
        assert.equal(wb._dirtyFiles.has('badge.png'), false, 'dirty flag must clear after sync');

        // Also test generated plot PNG saved to workspace
        wb.lastPlots = [{ data: UPDATED_PNG_71 }];
        const plotRel = wb._savePlotFigureToWorkspace(0);
        assert.equal(plotRel, 'plot-1.png');
        assert.equal(wb._dirtyFiles.has('plot-1.png'), true);

        await wb._syncAllDirtyFilesToLocalDisk(false);
        assert.deepEqual(
          mock.readDiskBytes('plot-1.png'),
          UPDATED_PNG_71,
          'generated plot PNG must sync full bytes to local disk'
        );
      } finally {
        cleanup();
      }
    }
  );

  await runTest(
    '[L27] Conflict reload on binary image reloads raw bytes via readFileBytes without UTF-8 corruption',
    async () => {
      const mock = createMockFs('conflict-binary-reload', {
        'logo.png': VALID_PNG_67
      });
      const { wb, cleanup } = mountWorkbench({
        labId: 'local-conflict-binary-reload',
        settings: { 'files.autoSave': 'off' }
      });

      try {
        await wb.openLocalFolder({ handle: mock.handle, persist: false });
        wb.openFile('logo.png');

        // External process replaces logo.png on disk with UPDATED_PNG_71
        mock.externalModify('logo.png', UPDATED_PNG_71);

        let syncViewCalled = 0;
        const origSyncView = wb._syncActiveFileToView.bind(wb);
        wb._syncActiveFileToView = () => {
          syncViewCalled++;
          return origSyncView();
        };

        const ok = await wb._syncFileToLocalDisk('logo.png', '', {
          onConflict: async () => 'reload'
        });
        assert.equal(ok, true);
        assert.equal(wb.files['logo.png'], '', 'files placeholder must stay empty string');
        assert.deepEqual(
          wb.shell.vfs.readFileSync('/workspace/logo.png'),
          UPDATED_PNG_71,
          'VFS must receive exact reloaded binary bytes'
        );
        assert.deepEqual(
          wb._cachedBinaryFilesSnapshot['logo.png'],
          UPDATED_PNG_71,
          'binary snapshot cache must update with reloaded bytes'
        );
        assert.ok(syncViewCalled >= 1, 'active image preview view must refresh on reload');
        assert.equal(wb._dirtyFiles.has('logo.png'), false);
      } finally {
        cleanup();
      }
    }
  );

  await runTest(
    '[L28] Missing binary bytes for allowlisted raster image logs warning and preserves disk file',
    async () => {
      const mock = createMockFs('missing-binary-guard', {
        'logo.png': VALID_PNG_67
      });
      const { wb, cleanup } = mountWorkbench({
        labId: 'local-missing-binary-guard',
        settings: { 'files.autoSave': 'off' }
      });

      try {
        await wb.openLocalFolder({ handle: mock.handle, persist: false });

        // Simulate missing binary bytes in both VFS and snapshot cache
        try {
          wb.shell.vfs.unlinkSync('/workspace/logo.png');
        } catch (_err) {
          void _err;
        }
        if (wb._cachedBinaryFilesSnapshot) {
          delete wb._cachedBinaryFilesSnapshot['logo.png'];
        }

        const warnings = [];
        const origWarn = wb.logger.warn.bind(wb.logger);
        wb.logger.warn = (...args) => {
          warnings.push(args.join(' '));
          return origWarn(...args);
        };

        const ok = await wb._syncFileToLocalDisk('logo.png', '');
        assert.equal(ok, true);
        assert.deepEqual(
          mock.readDiskBytes('logo.png'),
          VALID_PNG_67,
          'existing disk PNG must be preserved when binary bytes cannot be resolved'
        );
        assert.ok(
          warnings.some((w) => w.includes('logo.png')),
          'must log a warning when skipping write due to unavailable binary bytes'
        );
      } finally {
        cleanup();
      }
    }
  );

  console.log(`\nLocal Folder FS API Suite: ${passed} passed, ${failed} failed\n`);
  process.exit(failed > 0 ? 1 : 0);
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});
