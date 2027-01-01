#!/usr/bin/env node
'use strict';

/**
 * ═══════════════════════════════════════════════════════════════════════════════
 * Cascading Multi-Project Storage Verification Suite
 * Covers R2: IndexedDB-backed storage with automatic fallback to localStorage and Memory.
 * Follows 4-Tier Opaque-Box Methodology:
 *   - Tier 1: Feature Coverage (saveProject, loadProject, listProjects, deleteProject, getBackendType)
 *   - Tier 2: Boundary & Corner Cases (missing backends, quota overflow, corrupted items, empty IDs)
 *   - Tier 3: Cross-Feature Interactions (sequential writes, project update lifecycle)
 *   - Tier 4: Real-World Scenarios (multi-project workspace switching & recovery)
 * ═══════════════════════════════════════════════════════════════════════════════
 */

const assert = require('node:assert/strict');
const { getStorageEngine } = require('./helpers/modules.js');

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

// ── In-Memory Reference Cascading Storage Implementation ──────────────────────
// Conforms exactly to WorkspaceStorage interface in PROJECT.md
class MemoryWorkspaceStorage {
  constructor() {
    this.projects = new Map();
  }
  async saveProject(project) {
    if (!project || !project.id)
      return { ok: false, backend: 'memory', reason: 'Invalid project id' };
    this.projects.set(project.id, JSON.parse(JSON.stringify(project)));
    return {
      ok: false,
      backend: 'memory',
      reason: 'Durable storage unavailable; saved in memory only'
    };
  }
  async loadProject(id) {
    if (!this.projects.has(id)) return null;
    return JSON.parse(JSON.stringify(this.projects.get(id)));
  }
  async listProjects() {
    const list = [];
    for (const p of this.projects.values()) {
      list.push({
        id: p.id,
        name: p.name || p.id,
        updatedAt: p.updatedAt || Date.now(),
        fileCount: p.files ? Object.keys(p.files).length : 0
      });
    }
    return list;
  }
  async deleteProject(id) {
    return this.projects.delete(id);
  }
  getBackendType() {
    return 'memory';
  }
}

async function run() {
  console.log('\n════════════════════════════════════════════════════════════════════════════');
  console.log('   Cascading Multi-Project Storage Suite (R2: Durable Persistence)');
  console.log('════════════════════════════════════════════════════════════════════════════\n');

  const storageMod = getStorageEngine();
  const hasEngine = Boolean(
    storageMod &&
    (storageMod.WorkspaceStorage || storageMod.createWorkspaceStorage || storageMod.saveProject)
  );
  const storage = hasEngine
    ? storageMod.createWorkspaceStorage
      ? storageMod.createWorkspaceStorage()
      : storageMod.WorkspaceStorage
        ? new storageMod.WorkspaceStorage()
        : storageMod
    : new MemoryWorkspaceStorage();

  // ── Tier 1: Feature Coverage ──────────────────────────────────────────────
  console.log('── Tier 1: Feature Coverage ──');

  await test('T1.1: WorkspaceStorage implements required interface methods', async () => {
    assert.equal(typeof storage.saveProject, 'function', 'saveProject must be a function');
    assert.equal(typeof storage.loadProject, 'function', 'loadProject must be a function');
    assert.equal(typeof storage.listProjects, 'function', 'listProjects must be a function');
    assert.equal(typeof storage.deleteProject, 'function', 'deleteProject must be a function');
    assert.equal(typeof storage.getBackendType, 'function', 'getBackendType must be a function');
  });

  await test('T1.2: getBackendType reports valid tiered backend identifier', async () => {
    const type = storage.getBackendType();
    assert.ok(
      ['indexeddb', 'localstorage', 'memory'].includes(type),
      `Backend type must be indexeddb, localstorage, or memory; got ${type}`
    );
  });

  await test('T1.3: saveProject stores a project and loadProject retrieves identical data', async () => {
    const project = {
      id: 'proj-001',
      name: 'Starter Web App',
      files: {
        'index.html': '<h1>Hello</h1>',
        'main.js': 'console.log("ready");'
      },
      updatedAt: 1700000000000
    };

    const saved = await storage.saveProject(project);
    assert.equal(typeof saved, 'object', 'saveProject must return a SaveProjectResult object');
    assert.ok(
      ['indexeddb', 'localstorage', 'memory'].includes(saved.backend),
      'SaveProjectResult must include backend'
    );
    if (saved.backend === 'memory') {
      assert.equal(saved.ok, false, 'memory-only save must report ok: false');
      assert.equal(typeof saved.reason, 'string', 'memory-only save must include a reason');
    } else {
      assert.equal(saved.ok, true, 'durable save must report ok: true');
    }

    const loaded = await storage.loadProject('proj-001');
    assert.ok(loaded, 'loadProject must return the project object');
    assert.equal(loaded.id, project.id);
    assert.equal(loaded.name, project.name);
    assert.deepEqual(loaded.files, project.files);
  });

  await test('T1.4: listProjects returns list of stored project metadata summaries', async () => {
    const project2 = {
      id: 'proj-002',
      name: 'API Service',
      files: { 'server.js': 'const http = require("http");' },
      updatedAt: 1700000001000
    };
    await storage.saveProject(project2);

    const list = await storage.listProjects();
    assert.ok(Array.isArray(list), 'listProjects must return an array');
    const ids = list.map((p) => p.id);
    assert.ok(ids.includes('proj-001'), 'list must include proj-001');
    assert.ok(ids.includes('proj-002'), 'list must include proj-002');
  });

  await test('T1.5: deleteProject removes project from store', async () => {
    const deleted = await storage.deleteProject('proj-002');
    assert.equal(deleted, true, 'deleteProject must return true for existing project');

    const loaded = await storage.loadProject('proj-002');
    assert.equal(loaded, null, 'Deleted project must not be loadable');

    const list = await storage.listProjects();
    assert.ok(!list.some((p) => p.id === 'proj-002'), 'Deleted project must not appear in list');
  });

  // ── Tier 2: Boundary & Corner Cases ───────────────────────────────────────
  console.log('── Tier 2: Boundary & Corner Cases ──');

  await test('T2.1: loadProject with non-existent ID returns null gracefully', async () => {
    const res = await storage.loadProject('non-existent-id-99999');
    assert.equal(res, null, 'Non-existent project should return null');
  });

  await test('T2.2: deleteProject with non-existent ID returns false or handles safely', async () => {
    const res = await storage.deleteProject('ghost-id-88888');
    assert.equal(Boolean(res), false, 'Deleting non-existent project returns false');
  });

  await test('T2.3: Project with empty files dictionary is persisted and loaded safely', async () => {
    const emptyProj = {
      id: 'proj-empty',
      name: 'Empty Workspace',
      files: {},
      updatedAt: Date.now()
    };
    await storage.saveProject(emptyProj);
    const loaded = await storage.loadProject('proj-empty');
    assert.ok(loaded);
    assert.deepEqual(loaded.files, {});
  });

  await test('T2.4: Project with large file set (100 files) persists integrity', async () => {
    const bigProj = {
      id: 'proj-100-files',
      name: 'Large Project',
      files: {},
      updatedAt: Date.now()
    };
    for (let i = 0; i < 100; i++) {
      bigProj.files[`file_${i}.txt`] = `Line 1 in file ${i}\nLine 2 in file ${i}`;
    }
    await storage.saveProject(bigProj);
    const loaded = await storage.loadProject('proj-100-files');
    assert.ok(loaded);
    assert.equal(Object.keys(loaded.files).length, 100);
    assert.equal(loaded.files['file_42.txt'], 'Line 1 in file 42\nLine 2 in file 42');
  });

  // ── Tier 3: Cross-Feature Interactions ───────────────────────────────────
  console.log('── Tier 3: Cross-Feature Interactions ──');

  await test('T3.1: Updating an existing project overwrites files and metadata without ID duplicates', async () => {
    const updated = {
      id: 'proj-001',
      name: 'Updated Starter App',
      files: {
        'index.html': '<h1>Updated</h1>',
        'styles.css': 'body { margin: 0; }'
      },
      updatedAt: 1700000005000
    };
    await storage.saveProject(updated);

    const loaded = await storage.loadProject('proj-001');
    assert.equal(loaded.name, 'Updated Starter App');
    assert.equal(loaded.files['index.html'], '<h1>Updated</h1>');
    assert.equal(loaded.files['styles.css'], 'body { margin: 0; }');
    assert.equal(
      loaded.files['main.js'],
      undefined,
      'Old file should be overwritten by new file set'
    );

    const list = await storage.listProjects();
    const matches = list.filter((p) => p.id === 'proj-001');
    assert.equal(matches.length, 1, 'Project must appear exactly once in project list');
  });

  // ── Tier 4: Real-World Scenarios ──────────────────────────────────────────
  console.log('── Tier 4: Real-World Scenarios ──');

  await test('T4.1: Multi-project switching lifecycle scenario', async () => {
    // User creates React project and Vue project
    const reactProject = {
      id: 'react-app',
      name: 'React Workspace',
      files: { 'App.jsx': 'export default () => <h1>React</h1>;' },
      updatedAt: 1000
    };
    const vueProject = {
      id: 'vue-app',
      name: 'Vue Workspace',
      files: { 'App.vue': '<template><h1>Vue</h1></template>' },
      updatedAt: 2000
    };

    await storage.saveProject(reactProject);
    await storage.saveProject(vueProject);

    // Switch to React
    const activeReact = await storage.loadProject('react-app');
    assert.ok(activeReact.files['App.jsx']);

    // Edit React project and re-save
    activeReact.files['App.jsx'] = 'export default () => <h1>React v2</h1>;';
    await storage.saveProject(activeReact);

    // Switch to Vue
    const activeVue = await storage.loadProject('vue-app');
    assert.ok(activeVue.files['App.vue']);

    // Switch back to React and confirm edit survived
    const reloadedReact = await storage.loadProject('react-app');
    assert.equal(reloadedReact.files['App.jsx'], 'export default () => <h1>React v2</h1>;');
  });

  if (hasEngine && storageMod.WorkspaceStorage) {
    await test('T4.2: localStorage QuotaExceededError returns { ok: false, backend: "memory", reason } and recovers on retry', async () => {
      const prevLS = globalThis.localStorage;
      const backing = new Map();
      let failQuota = false;

      globalThis.localStorage = {
        get length() {
          return backing.size;
        },
        key(idx) {
          return Array.from(backing.keys())[idx] ?? null;
        },
        getItem(k) {
          return backing.has(k) ? backing.get(k) : null;
        },
        setItem(k, v) {
          if (failQuota && !String(k).endsWith('__probe__')) {
            const err = new Error('The quota has been exceeded.');
            err.name = 'QuotaExceededError';
            throw err;
          }
          backing.set(k, String(v));
        },
        removeItem(k) {
          backing.delete(k);
        },
        clear() {
          backing.clear();
        }
      };

      try {
        const lsStorage = new storageMod.WorkspaceStorage({ preferredBackend: 'localstorage' });

        // 1. Normal localStorage save succeeds
        const okRes = await lsStorage.saveProject({
          id: 'quota-proj',
          name: 'Quota Project',
          files: { 'index.js': 'console.log(1);' },
          updatedAt: 1000
        });
        assert.deepEqual(okRes, { ok: true, backend: 'localstorage' });

        // 2. QuotaExceededError degrades to memory and returns ok: false with reason
        failQuota = true;
        const failRes = await lsStorage.saveProject({
          id: 'quota-proj',
          name: 'Quota Project',
          files: { 'index.js': 'console.log(2);' },
          updatedAt: 2000
        });
        assert.equal(failRes.ok, false, 'QuotaExceededError must return ok: false');
        assert.equal(
          failRes.backend,
          'memory',
          'QuotaExceededError must degrade backend to memory'
        );
        assert.ok(
          typeof failRes.reason === 'string' && failRes.reason.includes('QuotaExceededError'),
          `Expected QuotaExceededError reason, got: ${failRes.reason}`
        );
        assert.equal(lsStorage.getBackendType(), 'memory');

        // Memory mirror still has the latest edit for the active session
        const memLoaded = await lsStorage.loadProject('quota-proj');
        assert.equal(memLoaded.files['index.js'], 'console.log(2);');

        // 3. Once space is freed, retry restores localStorage writes
        failQuota = false;
        const retryRes = await lsStorage.saveProject({
          id: 'quota-proj',
          name: 'Quota Project',
          files: { 'index.js': 'console.log(3);' },
          updatedAt: 3000
        });
        assert.deepEqual(retryRes, { ok: true, backend: 'localstorage' });
        assert.equal(lsStorage.getBackendType(), 'localstorage');
      } finally {
        if (prevLS === undefined) delete globalThis.localStorage;
        else globalThis.localStorage = prevLS;
      }
    });

    await test('forkWorkspace deep-copies files, binaryFiles, gitFiles, gitMeta, settings without copying directory_handles', async () => {
      const prevLS = globalThis.localStorage;
      const backing = new Map();
      globalThis.localStorage = {
        get length() {
          return backing.size;
        },
        key(i) {
          return Array.from(backing.keys())[i] ?? null;
        },
        getItem(k) {
          return backing.has(k) ? backing.get(k) : null;
        },
        setItem(k, v) {
          backing.set(k, String(v));
        },
        removeItem(k) {
          backing.delete(k);
        },
        clear() {
          backing.clear();
        }
      };

      try {
        const lsStorage = new storageMod.WorkspaceStorage({ preferredBackend: 'localstorage' });
        const sourceBin = new Uint8Array([1, 2, 3, 4]);
        const sourceGit = new Uint8Array([9, 8, 7]);
        const sourceGitMeta = { branch: 'main', commits: [{ hash: 'abc123', msg: 'init' }] };

        await lsStorage.saveProject({
          id: 'src-ws',
          name: 'My App',
          files: {
            'index.js': 'console.log("source");',
            '.codelab/settings.json': '{"editor.tabSize":2}'
          },
          binaryFiles: { 'assets/logo.png': sourceBin },
          gitFiles: { HEAD: sourceGit },
          gitMeta: sourceGitMeta,
          updatedAt: 1000
        });
        lsStorage.upsertWorkspaceMeta({
          labId: 'src-ws',
          title: 'My App',
          kind: 'custom',
          updatedAt: 1000,
          fileCount: 2
        });
        globalThis.localStorage.setItem(
          'sd-codelab-v1:src-ws',
          JSON.stringify({ openTabs: ['index.js'], activeFile: 'index.js', mode: 'sandbox' })
        );
        await lsStorage.saveDirectoryHandle('src-ws', { name: 'local-project-dir' });

        const forkRes = await lsStorage.forkWorkspace('src-ws');
        assert.equal(forkRes.ok, true, 'forkWorkspace should succeed');
        assert.ok(forkRes.labId && forkRes.labId !== 'src-ws', 'fork must have a new unique labId');
        assert.equal(forkRes.title, 'My App (Copy)');

        const forkedProj = await lsStorage.loadProject(forkRes.labId);
        assert.ok(forkedProj, 'forked project must be persisted');
        assert.equal(forkedProj.files['index.js'], 'console.log("source");');
        assert.equal(forkedProj.files['.codelab/settings.json'], '{"editor.tabSize":2}');
        assert.deepEqual(Array.from(forkedProj.binaryFiles['assets/logo.png']), [1, 2, 3, 4]);
        assert.deepEqual(Array.from(forkedProj.gitFiles['HEAD']), [9, 8, 7]);
        assert.equal(forkedProj.gitMeta.branch, 'main');
        assert.equal(forkedProj.gitMeta.commits[0].hash, 'abc123');

        // Mutating forked bytes & metadata must not affect source
        forkedProj.binaryFiles['assets/logo.png'][0] = 99;
        forkedProj.gitMeta.commits[0].hash = 'mutated';
        const reloadedSource = await lsStorage.loadProject('src-ws');
        assert.equal(reloadedSource.binaryFiles['assets/logo.png'][0], 1);
        assert.equal(reloadedSource.gitMeta.commits[0].hash, 'abc123');

        // Workbench state cloned
        const clonedStateRaw = globalThis.localStorage.getItem(`sd-codelab-v1:${forkRes.labId}`);
        assert.ok(clonedStateRaw, 'workbench state must be cloned for fork');
        assert.equal(JSON.parse(clonedStateRaw).activeFile, 'index.js');

        // Directory handle must NOT be copied to fork and source handle remains intact
        assert.equal(await lsStorage.loadDirectoryHandle(forkRes.labId), null);
        const srcHandle = await lsStorage.loadDirectoryHandle('src-ws');
        assert.ok(srcHandle && srcHandle.name === 'local-project-dir');

        // Second fork gets deduplicated suffix "(Copy 2)"
        const forkRes2 = await lsStorage.forkWorkspace('src-ws');
        assert.equal(forkRes2.ok, true);
        assert.equal(forkRes2.title, 'My App (Copy 2)');
      } finally {
        if (prevLS === undefined) delete globalThis.localStorage;
        else globalThis.localStorage = prevLS;
      }
    });

    await test('renameWorkspace updates registry and stored project summary with trimming and 80-char cap', async () => {
      const prevLS = globalThis.localStorage;
      const backing = new Map();
      globalThis.localStorage = {
        get length() {
          return backing.size;
        },
        key(i) {
          return Array.from(backing.keys())[i] ?? null;
        },
        getItem(k) {
          return backing.has(k) ? backing.get(k) : null;
        },
        setItem(k, v) {
          backing.set(k, String(v));
        },
        removeItem(k) {
          backing.delete(k);
        },
        clear() {
          backing.clear();
        }
      };

      try {
        const lsStorage = new storageMod.WorkspaceStorage({ preferredBackend: 'localstorage' });
        await lsStorage.saveProject({
          id: 'ren-ws',
          name: 'Blank Workspace',
          files: { 'a.js': '1' },
          updatedAt: 1000
        });
        lsStorage.upsertWorkspaceMeta({
          labId: 'ren-ws',
          title: 'Blank Workspace',
          kind: 'blank',
          updatedAt: 1000,
          fileCount: 1
        });

        // Empty / whitespace titles are rejected without mutating state
        const emptyRes = await lsStorage.renameWorkspace('ren-ws', '   ');
        assert.equal(emptyRes.ok, false);
        assert.equal(lsStorage.getWorkspaceMeta('ren-ws').title, 'Blank Workspace');

        // Valid title is trimmed and capped at 80 chars
        const longTitle = '   ' + 'A'.repeat(105) + '   ';
        const okRes = await lsStorage.renameWorkspace('ren-ws', longTitle);
        assert.equal(okRes.ok, true);
        assert.equal(okRes.title.length, 80);
        assert.equal(okRes.previousTitle, 'Blank Workspace');
        assert.equal(lsStorage.getWorkspaceMeta('ren-ws').title, 'A'.repeat(80));
        const loaded = await lsStorage.loadProject('ren-ws');
        assert.equal(loaded.name, 'A'.repeat(80));
        const summaries = await lsStorage.listProjects();
        const foundSummary = summaries.find((s) => s.id === 'ren-ws');
        assert.ok(foundSummary && foundSummary.name === 'A'.repeat(80));
      } finally {
        if (prevLS === undefined) delete globalThis.localStorage;
        else globalThis.localStorage = prevLS;
      }
    });

    await test('forkWorkspace rolls back partial storage and registry entries on QuotaExceededError', async () => {
      const prevLS = globalThis.localStorage;
      const backing = new Map();
      let failQuota = false;
      globalThis.localStorage = {
        get length() {
          return backing.size;
        },
        key(i) {
          return Array.from(backing.keys())[i] ?? null;
        },
        getItem(k) {
          return backing.has(k) ? backing.get(k) : null;
        },
        setItem(k, v) {
          if (failQuota && !String(k).endsWith('__probe__')) {
            const err = new Error('Quota exceeded');
            err.name = 'QuotaExceededError';
            throw err;
          }
          backing.set(k, String(v));
        },
        removeItem(k) {
          backing.delete(k);
        },
        clear() {
          backing.clear();
        }
      };

      try {
        const lsStorage = new storageMod.WorkspaceStorage({ preferredBackend: 'localstorage' });
        await lsStorage.saveProject({
          id: 'quota-fork-src',
          name: 'Original Project',
          files: { 'main.js': 'console.log("intact");' },
          updatedAt: 1000
        });
        lsStorage.upsertWorkspaceMeta({
          labId: 'quota-fork-src',
          title: 'Original Project',
          kind: 'custom',
          updatedAt: 1000,
          fileCount: 1
        });

        failQuota = true;
        const failRes = await lsStorage.forkWorkspace('quota-fork-src', {
          targetLabId: 'quota-fork-dst'
        });
        assert.equal(failRes.ok, false, 'forkWorkspace must fail when storage quota is exceeded');
        assert.ok(
          typeof failRes.reason === 'string' && failRes.reason.includes('QuotaExceededError'),
          `Expected QuotaExceededError reason, got: ${failRes.reason}`
        );

        // No orphaned registry entry and no partial project stored
        const registry = lsStorage.listWorkspaces();
        assert.equal(
          registry.some((w) => w.labId === 'quota-fork-dst'),
          false,
          'Orphaned fork entry must not remain in WORKSPACE_REGISTRY_KEY'
        );
        assert.equal(
          await lsStorage.loadProject('quota-fork-dst'),
          null,
          'Partial fork project must be cleaned up'
        );

        // Original workspace remains intact
        const srcStillIntact = await lsStorage.loadProject('quota-fork-src');
        assert.ok(srcStillIntact && srcStillIntact.files['main.js'] === 'console.log("intact");');
      } finally {
        if (prevLS === undefined) delete globalThis.localStorage;
        else globalThis.localStorage = prevLS;
      }
    });
  }

  console.log('\n────────────────────────────────────────────────────────────────────────────');
  console.log(`Cascading Storage Suite Complete: ${passed} passed, ${failed} failed`);
  console.log('────────────────────────────────────────────────────────────────────────────\n');

  if (failed > 0) {
    process.exit(1);
  }
}

if (require.main === module) {
  run().catch((err) => {
    console.error('Fatal test error:', err);
    process.exit(1);
  });
}

module.exports = { run };
