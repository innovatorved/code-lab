#!/usr/bin/env node
'use strict';

/**
 * ═══════════════════════════════════════════════════════════════════════════════
 * Persistence & Storage Performance Regression Suite
 *
 * Verifies:
 *   1. _scheduleSaveState performs 0 _buildSavedStateSnapshot calls per keystroke
 *      until the debounce timer fires or flushState() runs.
 *   2. stageAllGitFiles on 100 unstaged files invokes _saveState once and persists
 *      all 100 staged entries.
 *   3. UI-only toggles persist layout state without running collectRawDir or
 *      WorkspaceStorage.saveProject, while saveFile and createFile still persist
 *      file snapshots to WorkspaceStorage.
 *   4. Binary and /workspace/.git VFS dirty flags skip collectRawDir when clean
 *      and re-walk when mutated.
 *   5. sessionStorage write is skipped when localStorage succeeds, and used as
 *      fallback when localStorage write fails.
 *   6. WorkspaceStorage.listProjects reads from project_summaries (IDB) and
 *      compact summary index (localStorage) without calling store.getAll() on
 *      the projects store, and falls back cleanly on unmigrated databases.
 *   7. WorkspaceStorage.saveProject supports isolated snapshots and avoids
 *      redundant cloning on localStorage saves.
 * ═══════════════════════════════════════════════════════════════════════════════
 */

const assert = require('node:assert/strict');
const { doc, localStorageStore } = require('./helpers/mock-dom.js');
const loader = require('./helpers/load.js');

const CodeLab = loader.loadCodeLab();
const { CodeLabWorkbench, WorkspaceStorage } = CodeLab;

function makeContainer(id = 'perf-test-root') {
  localStorageStore.clear();
  const el = doc.createElement('div');
  el.setAttribute('id', id);
  doc.body.appendChild(el);
  return el;
}

/**
 * Lightweight IndexedDB mock supporting object stores, version upgrades,
 * put/get/delete/getAll/count, and call counters per store.
 */
function createMockIndexedDB({ initialStores = {}, omitSummaryStoreOnUpgrade = false } = {}) {
  const dbs = new Map();
  const stats = { projectsGetAllCalls: 0, summariesGetAllCalls: 0, projectsCountCalls: 0 };

  function makeReq(result, err = null) {
    const req = { result, error: err, onsuccess: null, onerror: null };
    queueMicrotask(() => {
      if (err) {
        if (typeof req.onerror === 'function') req.onerror({ target: req });
      } else if (typeof req.onsuccess === 'function') {
        req.onsuccess({ target: req });
      }
    });
    return req;
  }

  return {
    stats,
    dbs,
    indexedDB: {
      open(name, version = 1) {
        const req = { result: null, onupgradeneeded: null, onsuccess: null, onerror: null };
        queueMicrotask(() => {
          let dbRecord = dbs.get(name);
          const isNew = !dbRecord;
          if (!dbRecord) {
            const stores = new Map();
            for (const [sName, entries] of Object.entries(initialStores)) {
              const m = new Map();
              for (const item of entries) m.set(item.id, item);
              stores.set(sName, m);
            }
            dbRecord = { version: isNew && Object.keys(initialStores).length > 0 ? 1 : 0, stores };
            dbs.set(name, dbRecord);
          }

          const dbObj = {
            name,
            version,
            objectStoreNames: {
              contains(sName) {
                return dbRecord.stores.has(sName);
              }
            },
            createObjectStore(sName) {
              if (omitSummaryStoreOnUpgrade && sName === 'project_summaries') {
                return null;
              }
              if (!dbRecord.stores.has(sName)) {
                dbRecord.stores.set(sName, new Map());
              }
              return {};
            },
            transaction(storeNames) {
              const allowed = Array.isArray(storeNames) ? storeNames : [storeNames];
              return {
                objectStore(sName) {
                  if (!allowed.includes(sName) || !dbRecord.stores.has(sName)) {
                    throw new Error(`NotFoundError: store ${sName}`);
                  }
                  const map = dbRecord.stores.get(sName);
                  return {
                    put(val) {
                      map.set(val.id, val);
                      return makeReq(val.id);
                    },
                    get(id) {
                      return makeReq(map.get(id));
                    },
                    delete(id) {
                      map.delete(id);
                      return makeReq(undefined);
                    },
                    count() {
                      if (sName === 'projects') stats.projectsCountCalls++;
                      return makeReq(map.size);
                    },
                    getAll() {
                      if (sName === 'projects') stats.projectsGetAllCalls++;
                      if (sName === 'project_summaries') stats.summariesGetAllCalls++;
                      return makeReq(Array.from(map.values()));
                    }
                  };
                }
              };
            }
          };

          req.result = dbObj;
          if (dbRecord.version < version) {
            dbRecord.version = version;
            if (typeof req.onupgradeneeded === 'function') {
              req.onupgradeneeded({ target: req });
            }
          }
          if (typeof req.onsuccess === 'function') {
            req.onsuccess({ target: req });
          }
        });
        return req;
      }
    }
  };
}

(async () => {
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

  console.log('\n════════════════════════════════════════════════════════════════════════════');
  console.log('   Persistence & Storage Performance Regression Suite');
  console.log('════════════════════════════════════════════════════════════════════════════\n');

  await test('R1: _scheduleSaveState performs 0 _buildSavedStateSnapshot calls per keystroke until flushState or timer fires', async () => {
    const el = makeContainer('r1-root');
    const wb = new CodeLabWorkbench(el, {
      id: 'r1-defer-snapshot',
      files: { 'main.js': 'const a = 1;\n' },
      persistState: true
    });

    let buildCalls = 0;
    const origBuild = wb._buildSavedStateSnapshot.bind(wb);
    wb._buildSavedStateSnapshot = function (...args) {
      buildCalls++;
      return origBuild(...args);
    };

    for (let i = 0; i < 25; i++) {
      wb.files['main.js'] = `const a = ${i};\n`;
      wb._scheduleSaveState(200);
    }

    assert.equal(
      buildCalls,
      0,
      'Expected 0 _buildSavedStateSnapshot calls during rapid _scheduleSaveState calls'
    );
    assert.ok(wb._saveDebounceTimer, 'Debounce timer should be pending');

    wb.flushState();
    assert.equal(buildCalls, 1, 'Expected exactly 1 _buildSavedStateSnapshot call on flushState()');
    assert.equal(wb._saveDebounceTimer, null, 'Debounce timer must be cleared after flushState()');

    const stored = JSON.parse(localStorageStore.get(wb._storageKey()));
    assert.equal(stored.customFiles[`${wb.mode}:${wb.lang}`]['main.js'], 'const a = 24;\n');

    // Also verify debounce timer fires and builds once
    buildCalls = 0;
    wb.files['main.js'] = 'const a = 999;\n';
    wb._scheduleSaveState(25);
    assert.equal(buildCalls, 0, 'Still 0 calls before debounce timer expires');
    await new Promise((r) => setTimeout(r, 60));
    assert.equal(buildCalls, 1, 'Debounce timer firing must build snapshot once');
    const storedAfterTimer = JSON.parse(localStorageStore.get(wb._storageKey()));
    assert.equal(
      storedAfterTimer.customFiles[`${wb.mode}:${wb.lang}`]['main.js'],
      'const a = 999;\n'
    );

    wb.destroy();
  });

  await test('R2: stageAllGitFiles on 100 unstaged files invokes _saveState once and persists all 100 staged entries', () => {
    const el = makeContainer('r2-root');
    const files = {};
    for (let i = 0; i < 100; i++) {
      files[`file_${String(i).padStart(3, '0')}.js`] = `export const v = ${i};\n`;
    }
    const wb = new CodeLabWorkbench(el, {
      id: 'r2-batch-git',
      files,
      persistState: true
    });

    const gs = wb._getGitState();
    gs.initialized = true;
    gs.branch = 'main';
    gs.branches = new Set(['main']);
    gs.headCommit = 'init001';
    gs.headSnapshot = { ...files };
    gs.headFiles = gs.headSnapshot;

    // Modify all 100 files so all 100 are unstaged
    for (let i = 0; i < 100; i++) {
      wb.files[`file_${String(i).padStart(3, '0')}.js`] = `export const v = ${i + 1000};\n`;
    }

    let saveCalls = 0;
    const origSave = wb._saveState.bind(wb);
    wb._saveState = function (...args) {
      saveCalls++;
      return origSave(...args);
    };

    wb.stageAllGitFiles();
    assert.equal(
      saveCalls,
      1,
      `Expected stageAllGitFiles to call _saveState once, got ${saveCalls}`
    );

    const status = wb.getGitStatus();
    assert.equal(status.length, 100, 'Expected 100 git status entries');
    assert.equal(
      status.every((e) => e.staged),
      true,
      'All 100 files must be staged'
    );

    const stored = JSON.parse(localStorageStore.get(wb._storageKey()));
    assert.equal(
      stored.gitState.stagedEntries.length,
      100,
      'All 100 staged entries must be persisted'
    );

    wb.destroy();
  });

  await test('R3: UI-only toggles persist layout without collectRawDir or saveProject, while saveFile/createFile persist to WorkspaceStorage', async () => {
    const el = makeContainer('r3-root');
    const wb = new CodeLabWorkbench(el, {
      id: 'r3-ui-only',
      files: { 'src/app.js': 'console.log(1);\n' },
      persistState: true
    });

    let saveProjectCalls = 0;
    let lastSavedProject = null;
    wb._idbStorage = {
      async saveProject(proj) {
        saveProjectCalls++;
        lastSavedProject = proj;
        return true;
      }
    };

    // Prime initial save so caches are warm
    wb._saveState({ flushFiles: true });
    await wb._idbSaveChain;
    saveProjectCalls = 0;

    let readdirCalls = 0;
    const origReaddir = wb.shell.vfs.readdirSync.bind(wb.shell.vfs);
    wb.shell.vfs.readdirSync = function (...args) {
      readdirCalls++;
      return origReaddir(...args);
    };

    // Start a pending debounced keystroke save to verify uiOnly does not cancel it
    wb.files['src/app.js'] = 'console.log(2);\n';
    wb._scheduleSaveState(500);
    assert.ok(wb._saveDebounceTimer, 'Pending debounce timer expected');

    wb.toggleFolder('src');
    wb.setPanelVisible(false);
    wb.setPanelMaximized(true);
    wb.switchDrawerTab('terminal');
    await wb._idbSaveChain;

    assert.equal(readdirCalls, 0, 'UI-only toggles must not run collectRawDir (vfs.readdirSync)');
    assert.equal(saveProjectCalls, 0, 'UI-only toggles must not call WorkspaceStorage.saveProject');
    assert.ok(wb._saveDebounceTimer, 'UI-only toggles must not cancel pending debounced file save');

    const stored = JSON.parse(localStorageStore.get(wb._storageKey()));
    assert.ok(stored.collapsedFolders.includes('src'), 'Collapsed folder state must be persisted');
    assert.equal(stored.panelMaximized, true, 'panelMaximized must be persisted');
    assert.equal(stored.drawerTab, 'terminal', 'drawerTab must be persisted');

    // Now verify createFile and saveFile still persist file snapshots to WorkspaceStorage
    wb.createFile('src/new.js', 'export const n = 1;\n');
    await wb._idbSaveChain;
    assert.equal(saveProjectCalls, 1, 'createFile must persist snapshot to WorkspaceStorage');
    assert.equal(lastSavedProject.files['src/new.js'], 'export const n = 1;\n');

    wb.files['src/new.js'] = 'export const n = 2;\n';
    wb.saveFile('src/new.js');
    await wb._idbSaveChain;
    assert.equal(saveProjectCalls, 2, 'saveFile must persist snapshot to WorkspaceStorage');
    assert.equal(lastSavedProject.files['src/new.js'], 'export const n = 2;\n');

    wb.destroy();
  });

  await test('R4: Binary and /workspace/.git VFS dirty flags skip collectRawDir when clean and re-walk on mutation', async () => {
    const el = makeContainer('r4-root');
    const wb = new CodeLabWorkbench(el, {
      id: 'r4-vfs-dirty',
      files: { 'index.js': 'console.log("hi");\n' },
      persistState: true
    });

    let lastSavedProject = null;
    wb._idbStorage = {
      async saveProject(proj) {
        lastSavedProject = proj;
        return true;
      }
    };

    // Initial save walks once and caches
    wb._saveState({ flushFiles: true });
    await wb._idbSaveChain;

    let readdirPaths = [];
    const origReaddir = wb.shell.vfs.readdirSync.bind(wb.shell.vfs);
    wb.shell.vfs.readdirSync = function (p) {
      readdirPaths.push(p);
      return origReaddir(p);
    };

    // Clean text edit + save: should NOT walk VFS at all
    wb.files['index.js'] = 'console.log("updated");\n';
    wb._vfsWriteFile('index.js', wb.files['index.js']);
    wb._saveState({ flushFiles: true });
    await wb._idbSaveChain;
    assert.equal(readdirPaths.length, 0, 'Clean text save must skip collectRawDir');

    // Mutate /workspace/.git: should walk ONLY /workspace/.git
    wb.shell.vfs.mkdirSync('/workspace/.git', { recursive: true });
    wb.shell.vfs.writeFileSync('/workspace/.git/HEAD', new Uint8Array([114, 101, 102]));
    wb._saveState({ flushFiles: true });
    await wb._idbSaveChain;
    assert.ok(readdirPaths.includes('/workspace/.git'), 'Git mutation must walk /workspace/.git');
    assert.ok(!readdirPaths.includes('/workspace'), 'Git-only mutation should not walk /workspace');
    assert.ok(
      lastSavedProject.gitFiles && lastSavedProject.gitFiles['HEAD'],
      'Git binary file must be persisted'
    );

    // Next clean save reuses cached gitFiles without walking
    readdirPaths = [];
    wb._saveState({ flushFiles: true });
    await wb._idbSaveChain;
    assert.equal(readdirPaths.length, 0, 'Subsequent clean save must reuse cached gitFiles');
    assert.ok(
      lastSavedProject.gitFiles && lastSavedProject.gitFiles['HEAD'],
      'Cached gitFiles must still be passed to saveProject'
    );

    // Mutate binary file in /workspace: should walk /workspace (and skip .git)
    wb.shell.vfs.writeFileSync('/workspace/data.bin', new Uint8Array([1, 2, 3, 4]));
    wb._saveState({ flushFiles: true });
    await wb._idbSaveChain;
    assert.ok(readdirPaths.includes('/workspace'), 'Binary mutation must walk /workspace');
    assert.ok(
      !readdirPaths.includes('/workspace/.git'),
      'Binary-only mutation should skip /workspace/.git'
    );
    assert.ok(
      lastSavedProject.binaryFiles && lastSavedProject.binaryFiles['data.bin'],
      'Binary file must be persisted'
    );

    wb.destroy();
  });

  await test('R5: sessionStorage write is skipped when localStorage succeeds, and used as fallback on localStorage failure', () => {
    const el = makeContainer('r5-root');
    const ssMap = new Map();
    let ssSetCalls = 0;
    const origSS = globalThis.sessionStorage;
    globalThis.sessionStorage = {
      getItem(k) {
        return ssMap.has(k) ? ssMap.get(k) : null;
      },
      setItem(k, v) {
        ssSetCalls++;
        ssMap.set(String(k), String(v));
      },
      removeItem(k) {
        ssMap.delete(k);
      }
    };

    try {
      const wb = new CodeLabWorkbench(el, {
        id: 'r5-session-fallback',
        files: { 'app.js': 'const ok = true;\n' },
        persistState: true
      });

      ssSetCalls = 0;
      wb._saveState({ flushFiles: true });
      assert.equal(
        ssSetCalls,
        0,
        'sessionStorage.setItem must be skipped when localStorage write succeeds'
      );

      // Simulate localStorage failing on the primary key while allowing compact mirror
      const origSetItem = globalThis.localStorage.setItem;
      const primaryKey = wb._storageKey();
      globalThis.localStorage.setItem = function (k, v) {
        if (k === primaryKey) {
          throw new Error('QuotaExceededError');
        }
        return origSetItem.call(this, k, v);
      };

      try {
        wb.files['app.js'] = 'const ok = "fallback";\n';
        wb._saveState({ flushFiles: true });
        assert.equal(
          ssSetCalls,
          1,
          'sessionStorage.setItem must run when primary localStorage write fails'
        );
        const recovered = wb._loadState();
        assert.equal(
          recovered.customFiles[`${wb.mode}:${wb.lang}`]['app.js'],
          'const ok = "fallback";\n',
          '_loadState must recover fallback payload from sessionStorage'
        );
      } finally {
        globalThis.localStorage.setItem = origSetItem;
      }

      wb.destroy();
    } finally {
      globalThis.sessionStorage = origSS;
    }
  });

  await test('R6a: WorkspaceStorage.listProjects (IndexedDB) reads project_summaries without calling projects.getAll() and falls back on unmigrated DBs', async () => {
    const origIdb = globalThis.indexedDB;
    try {
      // Case 1: Fresh v2 DB with project_summaries store
      const mock1 = createMockIndexedDB();
      globalThis.indexedDB = mock1.indexedDB;
      const storage = new WorkspaceStorage({ dbName: 'test_r6_v2', preferredBackend: 'indexeddb' });

      await storage.saveProject(
        { id: 'p-old', name: 'Old', files: { 'a.js': '1' }, updatedAt: 1000 },
        { isolated: true }
      );
      await storage.saveProject(
        { id: 'p-new', name: 'New', files: { 'a.js': '1', 'b.js': '2' }, updatedAt: 3000 },
        { isolated: true }
      );
      await storage.saveProject({ id: 'p-mid', name: 'Mid', files: {}, updatedAt: 2000 });

      const list = await storage.listProjects();
      assert.deepEqual(
        list.map((p) => p.id),
        ['p-new', 'p-mid', 'p-old'],
        'Must be sorted by updatedAt descending'
      );
      assert.equal(list[0].fileCount, 2);
      assert.equal(list[1].fileCount, 0);
      assert.equal(list[2].fileCount, 1);
      assert.equal(
        mock1.stats.projectsGetAllCalls,
        0,
        'Must NOT call store.getAll() on projects store'
      );
      assert.ok(mock1.stats.summariesGetAllCalls >= 1, 'Must read from project_summaries store');

      // Delete updates project_summaries too
      await storage.deleteProject('p-mid');
      const listAfterDel = await storage.listProjects();
      assert.deepEqual(
        listAfterDel.map((p) => p.id),
        ['p-new', 'p-old']
      );
      assert.equal(
        mock1.stats.projectsGetAllCalls,
        0,
        'Still must NOT call projects.getAll() after delete'
      );

      // Case 2: Upgraded DB that has existing projects in `projects` store but empty `project_summaries`
      const mock2 = createMockIndexedDB({
        initialStores: {
          projects: [
            { id: 'legacy-1', name: 'Legacy 1', files: { 'x.js': '1' }, updatedAt: 500 },
            {
              id: 'legacy-2',
              name: 'Legacy 2',
              files: { 'x.js': '1', 'y.js': '2' },
              updatedAt: 900
            }
          ]
        }
      });
      globalThis.indexedDB = mock2.indexedDB;
      const upgraded = new WorkspaceStorage({
        dbName: 'test_r6_upgraded',
        preferredBackend: 'indexeddb'
      });

      const legacyList = await upgraded.listProjects();
      assert.deepEqual(
        legacyList.map((p) => p.id),
        ['legacy-2', 'legacy-1'],
        'Must fall back to scanning projects store on unmigrated DB'
      );
      assert.equal(mock2.stats.projectsGetAllCalls, 1, 'Fallback scan should run once');

      // Second call should hit backfilled project_summaries without calling projects.getAll() again
      const secondList = await upgraded.listProjects();
      assert.deepEqual(
        secondList.map((p) => p.id),
        ['legacy-2', 'legacy-1']
      );
      assert.equal(
        mock2.stats.projectsGetAllCalls,
        1,
        'Second listProjects call should use backfilled project_summaries'
      );
    } finally {
      globalThis.indexedDB = origIdb;
    }
  });

  await test('R6b & R7: WorkspaceStorage (localStorage) uses compact summary index, falls back on unmigrated keys, and avoids redundant clones', async () => {
    localStorageStore.clear();
    const origLS = globalThis.localStorage;
    globalThis.localStorage = {
      get length() {
        return localStorageStore.size;
      },
      key(i) {
        return Array.from(localStorageStore.keys())[i] ?? null;
      },
      getItem(k) {
        return localStorageStore.has(k) ? localStorageStore.get(k) : null;
      },
      setItem(k, v) {
        localStorageStore.set(k, String(v));
      },
      removeItem(k) {
        localStorageStore.delete(k);
      },
      clear() {
        localStorageStore.clear();
      }
    };
    try {
      const prefix = 'test:ls:proj:';
      const storage = new WorkspaceStorage({
        preferredBackend: 'localstorage',
        storagePrefix: prefix
      });

      await storage.saveProject({
        id: 'ls-1',
        name: 'First',
        files: { 'a.js': 'hello' },
        updatedAt: 100
      });
      await storage.saveProject({
        id: 'ls-2',
        name: 'Second',
        files: { 'a.js': 'hello', 'b.js': 'world' },
        updatedAt: 200
      });

      // Spy on localStorage.getItem to verify listProjects does NOT read full project blobs
      let projectBlobReads = 0;
      const origGet = globalThis.localStorage.getItem;
      globalThis.localStorage.getItem = function (k) {
        if (typeof k === 'string' && k.startsWith(prefix)) projectBlobReads++;
        return origGet.call(this, k);
      };

      try {
        const list = await storage.listProjects();
        assert.deepEqual(
          list.map((p) => p.id),
          ['ls-2', 'ls-1']
        );
        assert.equal(list[0].fileCount, 2);
        assert.equal(
          projectBlobReads,
          0,
          'listProjects in localStorage mode must not read full project blobs'
        );
      } finally {
        globalThis.localStorage.getItem = origGet;
      }

      // Delete updates summary index
      await storage.deleteProject('ls-2');
      const afterDel = await storage.listProjects();
      assert.deepEqual(
        afterDel.map((p) => p.id),
        ['ls-1']
      );

      // Unmigrated localStorage fallback (pre-existing project key without summary index)
      localStorageStore.clear();
      globalThis.localStorage.setItem(
        `${prefix}preexisting`,
        JSON.stringify({ id: 'preexisting', name: 'Pre', files: { 'z.js': '1' }, updatedAt: 42 })
      );
      const unmigratedStorage = new WorkspaceStorage({
        preferredBackend: 'localstorage',
        storagePrefix: prefix
      });
      const fallbackList = await unmigratedStorage.listProjects();
      assert.deepEqual(fallbackList, [
        { id: 'preexisting', name: 'Pre', updatedAt: 42, fileCount: 1 }
      ]);
    } finally {
      globalThis.localStorage = origLS;
    }
  });

  // ── Test 8: Cursor moves update #cl-status-cursor with 0 computeGitStatus calls ─
  await test('R8: cursor moves in Monaco, primary fallback, and secondary fallback update #cl-status-cursor with 0 git status scans', () => {
    const host = makeContainer('perf-cursor-root');
    const wb = new CodeLabWorkbench(host, {
      labId: 'perf-cursor-test',
      persistState: false,
      files: {
        'main.js': 'const a = 1;\nconst b = 2;\nconst c = 3;\n',
        'other.js': 'line1\nline2\nline3\n'
      },
      activeFile: 'main.js'
    });

    try {
      wb._initGitRepoInScm();
      wb.stageAllGitFiles();
      wb.commitGitChanges('initial commit');

      let gitStatusCalls = 0;
      const origGetGitStatus = wb.getGitStatus.bind(wb);
      wb.getGitStatus = function (...args) {
        gitStatusCalls++;
        return origGetGitStatus(...args);
      };

      const curEl = host.querySelector('#cl-status-cursor');
      assert.ok(curEl, '#cl-status-cursor must exist');

      // 1. Primary fallback cursor move
      const primaryFb = host.querySelector('#cl-fallback-editor');
      assert.ok(primaryFb, 'primary fallback editor must exist');
      primaryFb.selectionStart = 15; // line 2, col 3 ("const a = 1;\nco")
      primaryFb.selectionEnd = 15;
      gitStatusCalls = 0;
      primaryFb.dispatchEvent({ type: 'keyup', target: primaryFb });
      assert.equal(curEl.textContent, 'Ln 2, Col 3');
      assert.equal(curEl.style.display, 'inline-flex');
      assert.equal(
        gitStatusCalls,
        0,
        'primary fallback cursor move must not trigger computeGitStatus'
      );

      // 2. Secondary fallback cursor move (in split view)
      wb.splitEditor('horizontal');
      wb.focusEditorGroup('secondary', { focusEditor: false });
      const secondaryFb = host.querySelector('#cl-fallback-editor-secondary');
      assert.ok(secondaryFb, 'secondary fallback editor must exist');
      secondaryFb.value = 'line1\nline2\nline3\n';
      secondaryFb.selectionStart = 8; // line 2, col 3 ("line1\nli")
      secondaryFb.selectionEnd = 8;
      gitStatusCalls = 0;
      secondaryFb.dispatchEvent({ type: 'keyup', target: secondaryFb });
      assert.equal(curEl.textContent, 'Ln 2, Col 3');
      assert.equal(
        gitStatusCalls,
        0,
        'secondary fallback cursor move must not trigger computeGitStatus'
      );

      // 3. Monaco onDidChangeCursorPosition
      wb.focusEditorGroup('primary', { focusEditor: false });
      wb.monaco = { KeyMod: {}, KeyCode: {} };
      let monacoCursorCb = null;
      const mockEditor = {
        onDidChangeCursorPosition(cb) {
          monacoCursorCb = cb;
        }
      };
      wb._attachMonacoEditorListeners(mockEditor, 'primary');
      assert.equal(typeof monacoCursorCb, 'function', 'Monaco cursor handler must be bound');
      gitStatusCalls = 0;
      monacoCursorCb({ position: { lineNumber: 3, column: 7 } });
      assert.equal(curEl.textContent, 'Ln 3, Col 7');
      assert.equal(curEl.style.display, 'inline-flex');
      assert.equal(gitStatusCalls, 0, 'Monaco cursor move must not trigger computeGitStatus');

      // 4. Visibility predicate preserved for non-file tabs
      wb.activeTab = '__settings__';
      wb._updateCursorStatusBar();
      assert.equal(curEl.style.display, 'none');
      wb.activeTab = 'main.js';
      wb._updateCursorStatusBar();
      assert.equal(curEl.style.display, 'inline-flex');
      assert.equal(gitStatusCalls, 0);
    } finally {
      wb.destroy();
      host.remove();
    }
  });

  // ── Test 9: _updateStatusBar deduplicates badge refresh and caches DOM nodes ──
  await test('R9: _updateStatusBar invokes _updateScmActivityBadge once, caches DOM refs, and clears cache on re-render/destroy', () => {
    const host = makeContainer('perf-statusbar-cache-root');
    const wb = new CodeLabWorkbench(host, {
      labId: 'perf-sb-cache-test',
      persistState: false,
      files: { 'a.js': 'const a = 1;\n' },
      activeFile: 'a.js'
    });

    try {
      wb._initGitRepoInScm();
      wb.stageAllGitFiles();
      wb.commitGitChanges('init');

      // Prime cache
      wb._updateStatusBar();

      let badgeCalls = 0;
      const origBadge = wb._updateScmActivityBadge.bind(wb);
      wb._updateScmActivityBadge = function (...args) {
        badgeCalls++;
        return origBadge(...args);
      };

      let qsCalls = 0;
      const origQS = host.querySelector.bind(host);
      host.querySelector = function (...args) {
        qsCalls++;
        return origQS(...args);
      };

      wb._updateStatusBar();
      assert.equal(
        badgeCalls,
        1,
        '_updateStatusBar must invoke _updateScmActivityBadge exactly once (not twice)'
      );
      assert.equal(
        qsCalls,
        0,
        '_updateStatusBar must reuse cached DOM references instead of querying container'
      );

      // Re-rendering shell clears cache and repopulates against new DOM nodes
      const prevCache = wb._statusBarDomCache;
      assert.ok(prevCache, 'status bar DOM cache must be populated');
      host.querySelector = origQS;
      wb._renderShell();
      assert.notEqual(
        wb._statusBarDomCache,
        prevCache,
        '_renderShell must invalidate and rebuild the status bar DOM cache'
      );
    } finally {
      wb.destroy();
      assert.equal(wb._statusBarDomCache, null, 'destroy() must clear status bar DOM cache');
      host.remove();
    }
  });

  // ── Test 10: Typing defers SCM badge refresh and destroy cancels pending timer ─
  await test('R10: typing via Monaco or fallback editors triggers 0 synchronous git scans and refreshes SCM badge after debounce', async () => {
    const host = makeContainer('perf-typing-badge-root');
    const wb = new CodeLabWorkbench(host, {
      labId: 'perf-typing-badge-test',
      persistState: false,
      files: {
        'app.js': 'const v = 1;\n',
        'sec.js': 'const s = 1;\n'
      },
      activeFile: 'app.js'
    });

    try {
      wb._initGitRepoInScm();
      wb.stageAllGitFiles();
      wb.commitGitChanges('init');
      wb._updateScmActivityBadge();

      const badgeEl = host.querySelector('#cl-activity-scm-badge');
      assert.ok(badgeEl, '#cl-activity-scm-badge must exist');
      assert.equal(badgeEl.textContent, '0');
      assert.equal(badgeEl.hidden, true);

      // Mark files dirty beforehand to isolate steady-state typing from first-edit explorer re-render
      wb._dirtyFiles.add('app.js');
      wb._dirtyFiles.add('sec.js');

      let gitStatusCalls = 0;
      const origGetGitStatus = wb.getGitStatus.bind(wb);
      wb.getGitStatus = function (...args) {
        gitStatusCalls++;
        return origGetGitStatus(...args);
      };

      // 1. Primary fallback input
      const primaryFb = host.querySelector('#cl-fallback-editor');
      primaryFb.value = 'const v = 2;\n';
      primaryFb.selectionStart = 12;
      primaryFb.selectionEnd = 12;
      gitStatusCalls = 0;
      primaryFb.dispatchEvent({ type: 'input', target: primaryFb });
      assert.equal(
        gitStatusCalls,
        0,
        'primary fallback input must run 0 synchronous computeGitStatus calls'
      );
      assert.ok(wb._scmBadgeDebounceTimer, 'SCM badge debounce timer must be scheduled');

      // Wait for debounce window to elapse
      await new Promise((r) => setTimeout(r, 220));
      assert.equal(badgeEl.textContent, '1', 'SCM badge must update after debounce');
      assert.equal(badgeEl.hidden, false);
      assert.equal(badgeEl.style.display, 'inline-flex');

      // 2. Secondary fallback input
      wb.splitEditor('horizontal', 'sec.js');
      wb.focusEditorGroup('secondary', { focusEditor: false });
      wb._dirtyFiles.add('sec.js');
      const secondaryFb = host.querySelector('#cl-fallback-editor-secondary');
      secondaryFb.value = 'const s = 2;\n';
      secondaryFb.selectionStart = 12;
      secondaryFb.selectionEnd = 12;
      gitStatusCalls = 0;
      secondaryFb.dispatchEvent({ type: 'input', target: secondaryFb });
      assert.equal(
        gitStatusCalls,
        0,
        'secondary fallback input must run 0 synchronous computeGitStatus calls'
      );
      await new Promise((r) => setTimeout(r, 220));
      assert.equal(badgeEl.textContent, '2', 'SCM badge must reflect both modified files');

      // 3. Monaco model.onDidChangeContent
      let contentCb = null;
      let modelVal = 'const v = 2;\n';
      wb.monaco = {
        Uri: { parse: (s) => ({ toString: () => s }) },
        editor: {
          getModel: () => null,
          createModel: () => ({
            getValue: () => modelVal,
            updateOptions: () => {},
            dispose: () => {},
            onDidChangeContent: (cb) => {
              contentCb = cb;
            }
          })
        }
      };
      wb._getOrCreateModel('app.js');
      assert.equal(typeof contentCb, 'function', 'Monaco onDidChangeContent must be registered');
      wb._dirtyFiles.add('app.js');
      modelVal = 'const v = 3;\n';
      gitStatusCalls = 0;
      contentCb();
      assert.equal(
        gitStatusCalls,
        0,
        'Monaco model.onDidChangeContent must run 0 synchronous computeGitStatus calls'
      );

      // 4. Explicit Git operations still update SCM badge synchronously
      wb.stageAllGitFiles();
      wb.commitGitChanges('commit edits');
      assert.equal(badgeEl.textContent, '0', 'explicit commit must update SCM badge synchronously');
      assert.equal(badgeEl.hidden, true);
      assert.equal(
        wb._scmBadgeDebounceTimer,
        null,
        'synchronous badge update must cancel any pending debounce timer'
      );

      // 5. Pending debounce timer never executes after destroy()
      wb._scheduleScmActivityBadge(40);
      assert.ok(wb._scmBadgeDebounceTimer, 'debounce timer must be pending before destroy');
      let postDestroyCalls = 0;
      wb._updateScmActivityBadge = () => {
        postDestroyCalls++;
      };
      wb.destroy();
      assert.equal(wb._scmBadgeDebounceTimer, null, 'destroy() must clear debounce timer');
      await new Promise((r) => setTimeout(r, 80));
      assert.equal(
        postDestroyCalls,
        0,
        'debounced SCM badge callback must never execute after destroy()'
      );
    } finally {
      if (!wb._destroyed) wb.destroy();
      host.remove();
    }
  });

  console.log('\n────────────────────────────────────────────────────────────────────────────');
  console.log(
    `Persistence & Storage Performance Suite Complete: ${passed} passed, ${failures.length} failed`
  );
  console.log('────────────────────────────────────────────────────────────────────────────\n');

  if (failures.length > 0) {
    process.exit(1);
  }
})();
