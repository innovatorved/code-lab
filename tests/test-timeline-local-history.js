#!/usr/bin/env node
'use strict';

/**
 * ═══════════════════════════════════════════════════════════════════════════════
 * Per-File Git Timeline & IndexedDB Local History Regression Suite
 * (tests/test-timeline-local-history.js)
 * ═══════════════════════════════════════════════════════════════════════════════
 * Covers:
 *   1. WorkspaceStorage IndexedDB v4 `local_history` object store upgrade & persistence
 *   2. Automatic in-memory fallback when IndexedDB is unavailable or fails (upgrade/quota)
 *   3. Local History bounds: 50-entry cap, 256 KB size cap, consecutive deduplication,
 *      and isolation from StoredProject / localStorage
 *   4. Per-file Git commit filtering via getFileGitLog (only commits touching active file)
 *   5. Chronological interleaving of Git commits & Local History saves in Explorer Timeline
 *   6. One-click diff inspection (openCommitFileDiff & openScmDiff) and safe restore
 *      (snapshots current file before overwriting)
 *   7. Provider filter toggles (Git / Local) and clear-history action for the active file
 * ═══════════════════════════════════════════════════════════════════════════════
 */

const assert = require('node:assert/strict');
const { doc } = require('./helpers/mock-dom.js');
const loader = require('./helpers/load.js');
const { getStorageEngine } = require('./helpers/modules.js');

const CodeLab = loader.loadCodeLab();
const storageMod = getStorageEngine();

let passed = 0;
let failed = 0;
const failures = [];

async function runTest(name, fn) {
  try {
    await fn();
    passed++;
    console.log(`  \x1b[32m✓\x1b[0m ${name}`);
  } catch (err) {
    failed++;
    failures.push({ name, err });
    console.error(`  \x1b[31m✗\x1b[0m ${name}`);
    console.error(`    ${err && err.stack ? err.stack : err}`);
  }
}

function createMockIndexedDb(opts = {}) {
  const stores = new Map();
  let openedVersion = null;
  const mockIdb = {
    open(_name, version) {
      openedVersion = version;
      const req = {
        result: null,
        error: null,
        onupgradeneeded: null,
        onsuccess: null,
        onerror: null
      };
      queueMicrotask(() => {
        if (opts.failOpen) {
          req.error = new Error('Simulated IDB upgrade failure');
          if (typeof req.onerror === 'function') req.onerror();
          return;
        }
        const db = {
          objectStoreNames: {
            contains(storeName) {
              return stores.has(storeName);
            }
          },
          createObjectStore(storeName) {
            if (!stores.has(storeName)) {
              stores.set(storeName, new Map());
            }
            return {};
          },
          transaction(storeNames) {
            const names = Array.isArray(storeNames) ? storeNames : [storeNames];
            return {
              objectStore(storeName) {
                if (!names.includes(storeName) || !stores.has(storeName)) {
                  throw new Error(`Missing object store ${storeName}`);
                }
                const map = stores.get(storeName);
                return {
                  get(key) {
                    const r = { result: undefined, error: null, onsuccess: null, onerror: null };
                    queueMicrotask(() => {
                      r.result = map.has(key)
                        ? JSON.parse(JSON.stringify(map.get(key)))
                        : undefined;
                      if (typeof r.onsuccess === 'function') r.onsuccess();
                    });
                    return r;
                  },
                  put(record) {
                    const r = { result: undefined, error: null, onsuccess: null, onerror: null };
                    queueMicrotask(() => {
                      if (opts.failQuota) {
                        const err = new Error('QuotaExceededError: storage full');
                        err.name = 'QuotaExceededError';
                        r.error = err;
                        if (typeof r.onerror === 'function') r.onerror();
                        return;
                      }
                      const key = record.key ?? record.id ?? record.labId;
                      map.set(key, JSON.parse(JSON.stringify(record)));
                      r.result = key;
                      if (typeof r.onsuccess === 'function') r.onsuccess();
                    });
                    return r;
                  },
                  delete(key) {
                    const r = { result: undefined, error: null, onsuccess: null, onerror: null };
                    queueMicrotask(() => {
                      map.delete(key);
                      if (typeof r.onsuccess === 'function') r.onsuccess();
                    });
                    return r;
                  }
                };
              }
            };
          }
        };
        req.result = db;
        if (typeof req.onupgradeneeded === 'function') req.onupgradeneeded();
        if (typeof req.onsuccess === 'function') req.onsuccess();
      });
      return req;
    }
  };
  return {
    mockIdb,
    stores,
    getOpenedVersion: () => openedVersion
  };
}

function createWorkbench(files, extraOpts = {}) {
  const container = doc.createElement('div');
  doc.body.appendChild(container);
  const wb = new CodeLab.CodeLabWorkbench(container, {
    labId: 'test-timeline-' + Math.random().toString(36).slice(2, 8),
    persistState: false,
    files,
    ...extraOpts
  });
  return { wb, container };
}

async function main() {
  console.log('\n════════════════════════════════════════════════════════════════════════════');
  console.log('   Per-File Git Timeline & Local History Suite');
  console.log('════════════════════════════════════════════════════════════════════════════\n');

  await runTest(
    '1. WorkspaceStorage upgrades IDB to v4 with local_history store and persists across instances',
    async () => {
      const prevIdb = globalThis.indexedDB;
      const { mockIdb, stores, getOpenedVersion } = createMockIndexedDb();
      globalThis.indexedDB = mockIdb;
      try {
        const storage1 = storageMod.createWorkspaceStorage({ dbName: 'test_lh_v4' });
        const res1 = await storage1.saveLocalHistoryEntry({
          workspaceId: 'ws-1',
          filePath: 'src/app.js',
          content: 'const v = 1;\n',
          timestamp: 1000,
          label: 'File Saved',
          source: 'save'
        });
        assert.equal(res1.ok, true);
        assert.equal(res1.recorded, true);
        assert.equal(res1.backend, 'indexeddb');
        assert.equal(getOpenedVersion(), 4, 'IDB schema version must be upgraded to 4');
        assert.equal(
          stores.has('local_history'),
          true,
          'local_history object store must be created'
        );

        // Dedup identical consecutive save
        const dup = await storage1.saveLocalHistoryEntry({
          workspaceId: 'ws-1',
          filePath: 'src/app.js',
          content: 'const v = 1;\n',
          timestamp: 2000
        });
        assert.equal(dup.ok, true);
        assert.equal(dup.recorded, false, 'Identical consecutive save must be deduplicated');

        const res2 = await storage1.saveLocalHistoryEntry({
          workspaceId: 'ws-1',
          filePath: 'src/app.js',
          content: 'const v = 2;\n',
          timestamp: 3000,
          source: 'autosave'
        });
        assert.equal(res2.recorded, true);

        // Fresh instance simulates browser reload
        const storage2 = storageMod.createWorkspaceStorage({ dbName: 'test_lh_v4' });
        const loaded = await storage2.listLocalHistory('ws-1', 'src/app.js');
        assert.equal(loaded.length, 2, 'Reloaded storage should recover both snapshots');
        assert.equal(loaded[0].content, 'const v = 2;\n');
        assert.equal(loaded[1].content, 'const v = 1;\n');

        // Clear local history
        const cleared = await storage2.clearLocalHistory('ws-1', 'src/app.js');
        assert.equal(cleared, true);
        const afterClear = await storage2.listLocalHistory('ws-1', 'src/app.js');
        assert.equal(afterClear.length, 0);
      } finally {
        globalThis.indexedDB = prevIdb;
      }
    }
  );

  await runTest(
    '2. WorkspaceStorage enforces 50-entry cap, 256 KB size cap, and IDB error fallback',
    async () => {
      const prevIdb = globalThis.indexedDB;
      const { mockIdb } = createMockIndexedDb({ failQuota: true });
      globalThis.indexedDB = mockIdb;
      try {
        const storage = storageMod.createWorkspaceStorage({ dbName: 'test_lh_quota' });
        // Quota error degrades cleanly to memory without throwing
        const quotaRes = await storage.saveLocalHistoryEntry({
          workspaceId: 'ws-q',
          filePath: 'notes.txt',
          content: 'hello quota fallback',
          timestamp: 100
        });
        assert.equal(quotaRes.ok, true);
        assert.equal(quotaRes.recorded, true);
        assert.equal(quotaRes.backend, 'memory');

        // Oversized (> 256 KB) is skipped cleanly
        const huge = 'x'.repeat(256 * 1024 + 10);
        const hugeRes = await storage.saveLocalHistoryEntry({
          workspaceId: 'ws-q',
          filePath: 'big.txt',
          content: huge,
          timestamp: 200
        });
        assert.equal(hugeRes.ok, true);
        assert.equal(hugeRes.recorded, false);
        assert.equal((await storage.listLocalHistory('ws-q', 'big.txt')).length, 0);

        // Cap at 50 entries
        for (let i = 1; i <= 55; i++) {
          await storage.saveLocalHistoryEntry({
            workspaceId: 'ws-cap',
            filePath: 'counter.txt',
            content: `rev-${i}`,
            timestamp: 1000 + i
          });
        }
        const capped = await storage.listLocalHistory('ws-cap', 'counter.txt');
        assert.equal(capped.length, 50, 'Local history must be capped at 50 entries per file');
        assert.equal(capped[0].content, 'rev-55', 'Newest entry should be first');
        assert.equal(capped[49].content, 'rev-6', 'Oldest 5 entries should be evicted');
      } finally {
        globalThis.indexedDB = prevIdb;
      }
    }
  );

  await runTest(
    '3. IDB open/upgrade failure degrades cleanly without blocking Local History',
    async () => {
      const prevIdb = globalThis.indexedDB;
      const { mockIdb } = createMockIndexedDb({ failOpen: true });
      globalThis.indexedDB = mockIdb;
      try {
        const storage = storageMod.createWorkspaceStorage({ dbName: 'test_lh_fail_open' });
        const res = await storage.saveLocalHistoryEntry({
          workspaceId: 'ws-fail',
          filePath: 'index.js',
          content: 'console.log(1);',
          timestamp: 500
        });
        assert.equal(res.ok, true);
        assert.equal(res.recorded, true);
        assert.equal(res.backend, 'memory');
        const items = await storage.listLocalHistory('ws-fail', 'index.js');
        assert.equal(items.length, 1);
        assert.equal(items[0].content, 'console.log(1);');
      } finally {
        globalThis.indexedDB = prevIdb;
      }
    }
  );

  await runTest(
    '4. Workbench records Local History on manual save and autosave, deduplicates, and enforces caps',
    async () => {
      const { wb } = createWorkbench({
        'main.js': 'const step = 0;\n',
        'other.js': 'export const x = 1;\n'
      });
      try {
        wb.openFile('main.js');
        wb.files['main.js'] = 'const step = 1;\n';
        wb.saveActiveFile({ manual: true });
        // Identical repeat save should not create duplicate
        wb.saveActiveFile({ manual: true });
        wb.files['main.js'] = 'const step = 2;\n';
        wb.saveActiveFile({ manual: false });

        const history = wb.getLocalHistory('main.js');
        assert.equal(
          history.length,
          2,
          'Two distinct saves should produce 2 Local History entries'
        );
        assert.equal(history[0].content, 'const step = 2;\n');
        assert.equal(history[0].source, 'autosave');
        assert.equal(history[1].content, 'const step = 1;\n');
        assert.equal(history[1].source, 'save');

        const timelineBody = wb.container.querySelector('#cl-explorer-timeline-body');
        assert.ok(
          timelineBody.innerHTML.includes('Auto Saved'),
          'Timeline should render Auto Saved label'
        );
        assert.ok(
          timelineBody.innerHTML.includes('File Saved'),
          'Timeline should render File Saved label'
        );
        assert.ok(
          timelineBody.innerHTML.includes('data-cl-action="timeline-open-local-diff"'),
          'Timeline rows should be interactive diff buttons'
        );

        // Oversized file save does not throw or record Local History
        wb.files['main.js'] = 'a'.repeat(256 * 1024 + 5);
        assert.equal(wb.saveActiveFile({ manual: true }), true);
        assert.equal(wb.getLocalHistory('main.js').length, 2, 'Oversized save must be skipped');
      } finally {
        wb.destroy();
      }
    }
  );

  await runTest(
    '5. Per-file Git Timeline filters commits to active file and interleaves with Local History',
    async () => {
      const { wb } = createWorkbench({
        'alpha.js': 'export const a = 1;\n',
        'beta.js': 'export const b = 1;\n'
      });
      try {
        wb._initGitRepoInScm();
        // Initial commit with both files
        wb.stageAllGitFiles();
        const initHash = wb.commitGitChanges('chore: initial commit');
        assert.ok(initHash);

        // Commit touching only beta.js
        wb.files['beta.js'] = 'export const b = 2;\n';
        wb.stageAllGitFiles();
        const betaHash = wb.commitGitChanges('feat: update beta only');
        assert.ok(betaHash);

        // Commit touching only alpha.js
        wb.files['alpha.js'] = 'export const a = 2;\n';
        wb.stageAllGitFiles();
        const alphaHash = wb.commitGitChanges('feat: update alpha only');
        assert.ok(alphaHash);

        wb.openFile('alpha.js');
        const alphaGit = wb.getFileGitLog('alpha.js');
        assert.ok(
          alphaGit.some((c) => c.message === 'feat: update alpha only'),
          'alpha.js Git log must include alpha commit'
        );
        assert.equal(
          alphaGit.some((c) => c.message === 'feat: update beta only'),
          false,
          'alpha.js Git log must NOT include beta-only commit'
        );

        // Add a Local History save on alpha.js
        wb.files['alpha.js'] = 'export const a = 3;\n';
        wb.saveActiveFile({ manual: true });

        const timelineBody = wb.container.querySelector('#cl-explorer-timeline-body');
        assert.ok(timelineBody.innerHTML.includes('feat: update alpha only'));
        assert.ok(!timelineBody.innerHTML.includes('feat: update beta only'));
        assert.ok(timelineBody.innerHTML.includes('File Saved'));

        // Provider filter toggles hide/show entries immediately
        wb.toggleTimelineFilter('git');
        assert.ok(
          !timelineBody.innerHTML.includes('feat: update alpha only'),
          'Git filter off hides Git commits'
        );
        assert.ok(timelineBody.innerHTML.includes('File Saved'), 'Local entries stay visible');

        wb.toggleTimelineFilter('local');
        assert.ok(
          timelineBody.innerHTML.includes('All Timeline sources are hidden'),
          'Both filters off shows hidden notice'
        );

        wb.toggleTimelineFilter('git');
        wb.toggleTimelineFilter('local');
        assert.ok(timelineBody.innerHTML.includes('feat: update alpha only'));
        assert.ok(timelineBody.innerHTML.includes('File Saved'));
      } finally {
        wb.destroy();
      }
    }
  );

  await runTest(
    '6. Clicking entries opens diffs, Restore snapshots current content before reverting, and Clear removes Local History',
    async () => {
      const { wb } = createWorkbench({
        'app.js': 'const version = 1;\n'
      });
      try {
        wb._initGitRepoInScm();
        wb.openFile('app.js');
        wb.files['app.js'] = 'const version = 2;\n';
        wb.stageAllGitFiles();
        const commitHash = wb.commitGitChanges('feat: version 2');
        assert.ok(commitHash);

        // Save two local versions
        wb.files['app.js'] = 'const version = 3;\n';
        wb.saveActiveFile({ manual: true });
        wb.files['app.js'] = 'const version = 4;\n';
        wb.saveActiveFile({ manual: true });

        const localEntries = wb.getLocalHistory('app.js');
        assert.equal(localEntries.length, 2);
        const v3Entry = localEntries.find((e) => e.content === 'const version = 3;\n');
        assert.ok(v3Entry);

        // Open Local History diff via openLocalHistoryDiff -> openScmDiff
        const openedLocalDiff = wb.openLocalHistoryDiff('app.js', v3Entry.id);
        assert.equal(openedLocalDiff, true);
        assert.equal(wb._activeScmDiffFile, 'app.js');
        assert.equal(wb._activeScmDiffOptions.leftText, 'const version = 3;\n');
        assert.equal(wb._activeScmDiffOptions.rightText, 'const version = 4;\n');
        assert.equal(wb._activeScmDiffOptions.readOnly, true);

        // Open Git commit diff via openCommitFileDiff
        const openedGitDiff = wb.openCommitFileDiff(commitHash, 'app.js');
        assert.equal(openedGitDiff, true);
        assert.equal(wb._activeScmDiffOptions.commitHash, commitHash);
        assert.equal(wb._activeScmDiffOptions.rightText, 'const version = 2;\n');

        // Edit unsaved content and restore v3 -> should snapshot unsaved content first!
        wb.files['app.js'] = 'const version = 999; // broken\n';
        const restored = wb.restoreLocalHistoryEntry('app.js', v3Entry.id);
        assert.equal(restored, true);
        assert.equal(
          wb.files['app.js'],
          'const version = 3;\n',
          'Active file should be restored to v3'
        );

        const afterRestoreHistory = wb.getLocalHistory('app.js');
        assert.ok(
          afterRestoreHistory.some(
            (e) => e.source === 'restore' && e.content === 'const version = 999; // broken\n'
          ),
          'Pre-restore Local History snapshot must be recorded before overwriting'
        );

        // Restore from Git commit
        const restoredGit = wb.restoreGitCommitFile(commitHash, 'app.js');
        assert.equal(restoredGit, true);
        assert.equal(wb.files['app.js'], 'const version = 2;\n');

        // Clear local history for active file
        await wb.clearLocalHistory('app.js');
        assert.equal(wb.getLocalHistory('app.js').length, 0);
      } finally {
        wb.destroy();
      }
    }
  );

  console.log(`\nTimeline & Local History Suite Complete: ${passed} passed, ${failed} failed\n`);
  if (failed > 0) {
    process.exit(1);
  }
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});
