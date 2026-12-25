#!/usr/bin/env node
'use strict';

/**
 * P0-5: diagnostics and persistence-failure regression suite.
 *
 * Previously, storage failures, corrupt saved state, download failures, and
 * host-callback exceptions were swallowed by empty `catch` blocks. This suite
 * pins the replacement contract:
 *   - failures are reported through a leveled logger;
 *   - a failed save falls back to in-memory state and notifies the host once;
 *   - corrupt saved state is ignored with a warning instead of silently
 *     discarding all progress;
 *   - download/export failures are logged while still returning data.
 */

const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const { doc, DOMEvent, localStorageMock, localStorageStore } = require('./helpers/mock-dom.js');
const { CodeLabWorkbench, CodeLab, CodeLabError, isCodeLabError, createLogger } =
  require('./helpers/load').workbench;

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

let counter = 0;
function uniqueLabId(label) {
  return `${label}-${process.pid}-${++counter}`;
}

function makeContainer() {
  return doc.createElement('div');
}

const activeWorkbenches = [];
function makeWorkbench(options = {}) {
  const wb = new CodeLabWorkbench(makeContainer(), {
    files: { 'index.js': 'console.log(1);' },
    ...options
  });
  activeWorkbenches.push(wb);
  return wb;
}

function cleanupWorkbenches() {
  while (activeWorkbenches.length > 0) {
    const wb = activeWorkbenches.pop();
    try {
      if (wb && !wb._destroyed && typeof wb.destroy === 'function') wb.destroy();
    } catch (_err) {
      void _err;
    }
  }
}

function captureSink() {
  const entries = [];
  return {
    entries,
    sink: {
      debug: (...args) => entries.push(['debug', ...args]),
      info: (...args) => entries.push(['info', ...args]),
      warn: (...args) => entries.push(['warn', ...args]),
      error: (...args) => entries.push(['error', ...args])
    }
  };
}

const silentSink = { debug() {}, info() {}, warn() {}, error() {} };

console.log('\n════════════════════════════════════════════════════════════════════════════');
console.log('   P0-5: Persistence & Logger Diagnostics');
console.log('════════════════════════════════════════════════════════════════════════════\n');

test('L1 debug logging is opt-in and honours a host sink', () => {
  const { entries, sink } = captureSink();

  const quiet = makeWorkbench({ logger: sink });
  quiet.logger.debug('hidden');
  quiet.logger.info('visible');
  assert.equal(entries.length, 1);
  assert.equal(entries[0][0], 'info');

  entries.length = 0;
  const verbose = makeWorkbench({ logger: sink, debug: true });
  verbose.logger.debug('shown');
  assert.equal(entries.length, 1);
  assert.equal(entries[0][0], 'debug');
});

test('L2 a failing localStorage write warns once per key and keeps state in memory', () => {
  localStorageStore.clear();
  const { entries, sink } = captureSink();
  const labId = uniqueLabId('save-fail');
  const wb = makeWorkbench({ labId, logger: sink });

  const originalSetItem = localStorageMock.setItem;
  localStorageMock.setItem = () => {
    throw new Error('QuotaExceededError');
  };
  try {
    wb._saveState();
    const firstCount = entries.filter(
      ([level, msg]) => level === 'warn' && String(msg).includes('localStorage.setItem')
    ).length;
    assert.equal(firstCount, 3, `expected one warning for each of the 3 keys, got ${firstCount}`);

    wb._saveState();
    const secondCount = entries.filter(
      ([level, msg]) => level === 'warn' && String(msg).includes('localStorage.setItem')
    ).length;
    assert.equal(secondCount, firstCount, 'repeated saves must not spam the log');
  } finally {
    localStorageMock.setItem = originalSetItem;
  }
});

test('L3 a failed save still restores from the in-memory fallback', () => {
  localStorageStore.clear();
  const labId = uniqueLabId('fallback');
  const wb = makeWorkbench({ labId, logger: silentSink });

  const originalSetItem = localStorageMock.setItem;
  localStorageMock.setItem = () => {
    throw new Error('QuotaExceededError');
  };
  try {
    wb.files['index.js'] = 'console.log("survived");';
    wb._saveState();
  } finally {
    localStorageMock.setItem = originalSetItem;
  }

  const restored = makeWorkbench({ labId });
  assert.equal(restored.files['index.js'], 'console.log("survived");');
});

test('L4 persistence failure emits one host event per workbench', () => {
  localStorageStore.clear();
  const wb = makeWorkbench({ labId: uniqueLabId('event'), logger: silentSink });
  let events = 0;
  wb.on('persistence-error', () => {
    events++;
  });

  const originalSetItem = localStorageMock.setItem;
  localStorageMock.setItem = () => {
    throw new Error('QuotaExceededError');
  };
  try {
    wb._saveState();
    wb._saveState();
  } finally {
    localStorageMock.setItem = originalSetItem;
  }

  assert.equal(events, 1);
});

test('L5 persistState:false skips storage entirely', () => {
  localStorageStore.clear();
  const wb = makeWorkbench({ labId: uniqueLabId('no-persist'), persistState: false });
  wb._saveState();
  assert.equal(localStorageStore.size, 0);
});

test('L6 corrupt saved state is ignored with a warning', () => {
  localStorageStore.clear();
  const { entries, sink } = captureSink();
  const labId = uniqueLabId('corrupt');
  localStorageMock.setItem(`sd-codelab-v1:${labId}`, '{not-json');

  const wb = makeWorkbench({ labId, logger: sink });
  assert.ok(wb.files['index.js'], 'workbench must start with default files');
  assert.ok(
    entries.some(
      ([level, msg]) => level === 'warn' && String(msg).includes('Ignoring unreadable saved state')
    ),
    'corrupt state must be reported'
  );
});

test('L7 a throwing localStorage read warns and falls back', () => {
  localStorageStore.clear();
  const { entries, sink } = captureSink();

  const originalGetItem = localStorageMock.getItem;
  localStorageMock.getItem = () => {
    throw new Error('SecurityError');
  };
  try {
    makeWorkbench({ labId: uniqueLabId('read-fail'), logger: sink });
  } finally {
    localStorageMock.getItem = originalGetItem;
  }

  assert.ok(
    entries.some(([level, msg]) => level === 'warn' && String(msg).includes('localStorage.getItem'))
  );
});

test('L8 download failure is logged but the file content is still returned', () => {
  const { entries, sink } = captureSink();
  const wb = makeWorkbench({ logger: sink });
  wb.files['index.js'] = 'download me';

  const originalCreate = URL.createObjectURL;
  URL.createObjectURL = () => {
    throw new Error('Blob blocked');
  };
  try {
    const content = wb.downloadFile('index.js');
    assert.equal(content, 'download me');
  } finally {
    URL.createObjectURL = originalCreate;
  }

  assert.ok(
    entries.some(
      ([level, msg]) => level === 'error' && String(msg).includes('Failed to start download')
    )
  );
});

test('L9 export failure is logged but the snapshot is still returned', () => {
  const { entries, sink } = captureSink();
  const wb = makeWorkbench({ logger: sink, labId: 'export-fail' });
  wb.files['index.js'] = 'export me';

  const originalCreate = URL.createObjectURL;
  URL.createObjectURL = () => {
    throw new Error('Blob blocked');
  };
  try {
    const snapshot = wb.exportWorkspace({ download: true });
    assert.equal(snapshot.files['index.js'], 'export me');
  } finally {
    URL.createObjectURL = originalCreate;
  }

  assert.ok(
    entries.some(
      ([level, msg]) =>
        level === 'error' && String(msg).includes('Failed to download workspace export')
    )
  );
});

test('L10 host callback exceptions are logged and do not break events', () => {
  const { entries, sink } = captureSink();
  const wb = makeWorkbench({
    logger: sink,
    onCodeChange: () => {
      throw new Error('host callback exploded');
    }
  });

  let events = 0;
  wb.on('codelab:change', () => {
    events++;
  });

  wb._notifyCodeChange('index.js', 'console.log(2);');

  assert.equal(events, 1);
  assert.ok(
    entries.some(([level, msg]) => level === 'error' && String(msg).includes('onCodeChange'))
  );
});

test('L11 CodeLabError, isCodeLabError, and createLogger are exported and structured', () => {
  assert.equal(typeof CodeLabError, 'function');
  assert.equal(typeof isCodeLabError, 'function');
  assert.equal(typeof createLogger, 'function');
  assert.equal(CodeLab.CodeLabError, CodeLabError);

  const cause = new Error('disk full');
  const err = new CodeLabError('E_PERSISTENCE', 'Quota exceeded', {
    cause,
    context: { key: 'sd-codelab-v1:test' }
  });
  assert.equal(err.name, 'CodeLabError');
  assert.equal(err.code, 'E_PERSISTENCE');
  assert.equal(err.cause, cause);
  assert.deepEqual(err.context, { key: 'sd-codelab-v1:test' });
  assert.equal(isCodeLabError(err), true);
  assert.equal(isCodeLabError(cause), false);

  const lines = [];
  const logger = createLogger({
    debug: false,
    prefix: '[code-lab] [storage]',
    logger: {
      warn: (...args) => lines.push(['warn', ...args]),
      info: (...args) => lines.push(['info', ...args]),
      debug: (...args) => lines.push(['debug', ...args])
    }
  });
  logger.debug('ignored debug');
  logger.warn('quota reached', { key: 'x' });
  assert.equal(lines.length, 1);
  assert.equal(lines[0][0], 'warn');
  assert.equal(lines[0][1], 'quota reached');
});

test('L12 QuotaExceededError emits save-state:failed, error(E_SAVE), and updates statusbar', () => {
  localStorageStore.clear();
  const wb = makeWorkbench({ labId: uniqueLabId('save-state-ui'), logger: silentSink });
  const saveEvents = [];
  const errorEvents = [];
  wb.on('save-state', (detail) => saveEvents.push(detail));
  wb.on('error', (err) => errorEvents.push(err));

  const originalSetItem = localStorageMock.setItem;
  localStorageMock.setItem = () => {
    const quotaErr = new Error('QuotaExceededError: The quota has been exceeded.');
    quotaErr.name = 'QuotaExceededError';
    throw quotaErr;
  };
  try {
    wb._saveState();
  } finally {
    localStorageMock.setItem = originalSetItem;
  }

  assert.equal(wb.saveStatusState, 'failed');
  const failedEvent = saveEvents.find((e) => e.status === 'failed' || e.state === 'failed');
  assert.ok(failedEvent, 'expected save-state event with failed status');
  assert.equal(isCodeLabError(failedEvent.error), true);
  assert.equal(failedEvent.error.code, 'E_SAVE');

  assert.equal(errorEvents.length, 1);
  assert.equal(isCodeLabError(errorEvents[0]), true);
  assert.equal(errorEvents[0].code, 'E_SAVE');

  const statusSaveEl = wb.container.querySelector('#cl-status-save');
  assert.ok(statusSaveEl, 'expected #cl-status-save in statusbar');
  assert.ok(String(statusSaveEl.textContent).includes('Save failed (session-only)'));

  // Subsequent successful save recovers status
  wb._saveState();
  assert.equal(wb.saveStatusState, 'saved');
  assert.equal(saveEvents[saveEvents.length - 1].state, 'saved');
});

test('L13 zero empty or comment-only catch blocks across src/', () => {
  const srcDir = path.resolve(__dirname, '..', 'src');
  const emptyCatchRe =
    /\bcatch\s*(?:\([^)]*\))?\s*\{\s*(?:\/\*[\s\S]*?\*\/\s*|\/\/[^\n]*\n\s*)*\}/g;
  function walk(dir, out = []) {
    for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
      const full = path.join(dir, entry.name);
      if (entry.isDirectory()) walk(full, out);
      else if (/\.(?:ts|js)$/.test(entry.name) && !entry.name.endsWith('.d.ts')) out.push(full);
    }
    return out;
  }
  for (const file of walk(srcDir)) {
    const content = fs.readFileSync(file, 'utf8');
    const matches = content.match(emptyCatchRe);
    assert.equal(matches, null, `Found empty catch block in ${path.relative(srcDir, file)}`);
  }
});

test('L14 beforeunload guard activates for dirty/failed states and skips clean or persistState:false', () => {
  cleanupWorkbenches();
  localStorageStore.clear();
  const wb = makeWorkbench({ labId: uniqueLabId('beforeunload-active'), logger: silentSink });
  try {
    // Clean/saved state should not prompt
    const cleanEv = new DOMEvent('beforeunload', { cancelable: true });
    window.dispatchEvent(cleanEv);
    assert.equal(cleanEv.defaultPrevented, false, 'clean workbench must not trigger beforeunload');

    // Dirty file should prompt
    wb._markFileDirty('index.js');
    const dirtyEv = new DOMEvent('beforeunload', { cancelable: true });
    window.dispatchEvent(dirtyEv);
    assert.equal(
      dirtyEv.defaultPrevented,
      true,
      'dirty file must trigger beforeunload preventDefault'
    );
    assert.equal(dirtyEv.returnValue, '', 'dirty file must set beforeunload returnValue = ""');

    // Clearing dirty returns to clean
    wb._clearFileDirty();
    wb.saveStatusState = 'saved';
    const afterClearEv = new DOMEvent('beforeunload', { cancelable: true });
    window.dispatchEvent(afterClearEv);
    assert.equal(
      afterClearEv.defaultPrevented,
      false,
      'cleaned workbench must not trigger beforeunload'
    );

    // Failed save state should prompt
    wb.saveStatusState = 'failed';
    const failedEv = new DOMEvent('beforeunload', { cancelable: true });
    window.dispatchEvent(failedEv);
    assert.equal(failedEv.defaultPrevented, true, 'failed save state must trigger beforeunload');
    assert.equal(failedEv.returnValue, '', 'failed save state must set returnValue = ""');
  } finally {
    wb.destroy();
  }

  // persistState: false must never prompt even when dirty or failed
  const noPersistWb = makeWorkbench({
    labId: uniqueLabId('beforeunload-nopersist'),
    persistState: false,
    logger: silentSink
  });
  try {
    noPersistWb._markFileDirty('index.js');
    noPersistWb.saveStatusState = 'failed';
    const ev = new DOMEvent('beforeunload', { cancelable: true });
    window.dispatchEvent(ev);
    assert.equal(ev.defaultPrevented, false, 'persistState:false must skip beforeunload prompts');
  } finally {
    noPersistWb.destroy();
  }
});

test('L15 destroy() removes the beforeunload listener', () => {
  localStorageStore.clear();
  const wb = makeWorkbench({ labId: uniqueLabId('beforeunload-destroy'), logger: silentSink });
  wb._markFileDirty('index.js');

  const beforeDestroyEv = new DOMEvent('beforeunload', { cancelable: true });
  window.dispatchEvent(beforeDestroyEv);
  assert.equal(
    beforeDestroyEv.defaultPrevented,
    true,
    'expected beforeunload guard before destroy'
  );

  wb.destroy();

  const afterDestroyEv = new DOMEvent('beforeunload', { cancelable: true });
  window.dispatchEvent(afterDestroyEv);
  assert.equal(
    afterDestroyEv.defaultPrevented,
    false,
    'destroy() must remove beforeunload listener'
  );
});

test('L16 #cl-status-save button toggles anchored recovery popover and closes on Escape / outside click', () => {
  localStorageStore.clear();
  const wb = makeWorkbench({ labId: uniqueLabId('recovery-popover'), logger: silentSink });
  try {
    const originalSetItem = localStorageMock.setItem;
    localStorageMock.setItem = () => {
      const err = new Error('QuotaExceededError: full');
      err.name = 'QuotaExceededError';
      throw err;
    };
    try {
      wb._saveState();
    } finally {
      localStorageMock.setItem = originalSetItem;
    }

    const saveBtn = wb.container.querySelector('#cl-status-save');
    assert.ok(saveBtn, 'expected #cl-status-save element');
    assert.equal(saveBtn.tagName, 'BUTTON', '#cl-status-save must be a button');
    assert.equal(saveBtn.getAttribute('data-cl-action'), 'statusbar-save');

    // Click to open popover
    saveBtn.click();
    const popover = wb.container.querySelector('#cl-save-recovery-popover');
    assert.ok(popover, 'clicking #cl-status-save must open recovery popover');
    assert.ok(
      popover.querySelector('[data-cl-action="save-recovery-retry"]'),
      'expected Retry Save button'
    );
    assert.ok(
      popover.querySelector('[data-cl-action="save-recovery-export"]'),
      'expected Export Workspace ZIP button'
    );
    assert.ok(
      popover.querySelector('[data-cl-action="save-recovery-clear-old"]'),
      'expected Clear Old Workspaces button'
    );
    assert.equal(saveBtn.getAttribute('aria-expanded'), 'true');

    // Escape closes popover
    const escEv = new DOMEvent('keydown', { key: 'Escape', cancelable: true });
    doc.dispatchEvent(escEv);
    assert.equal(
      wb.container.querySelector('#cl-save-recovery-popover'),
      null,
      'Escape must close recovery popover'
    );
    assert.equal(saveBtn.getAttribute('aria-expanded'), 'false');

    // Re-open and close on outside click
    saveBtn.click();
    assert.ok(
      wb.container.querySelector('#cl-save-recovery-popover'),
      'popover should reopen on click'
    );
    const outsideEl = wb.container.querySelector('#cl-status-file');
    assert.ok(outsideEl);
    outsideEl.click();
    assert.equal(
      wb.container.querySelector('#cl-save-recovery-popover'),
      null,
      'outside click must close recovery popover'
    );
  } finally {
    wb.destroy();
  }
});

test('L17 persistent warning banner shows on failure and dismisses after Retry Save; Export ZIP delegates to exportZip', () => {
  localStorageStore.clear();
  const wb = makeWorkbench({ labId: uniqueLabId('banner-retry'), logger: silentSink });
  try {
    const banner = wb.container.querySelector('#cl-save-banner');
    assert.ok(banner, 'expected #cl-save-banner in workbench shell');
    assert.equal(banner.hasAttribute('hidden'), true, 'banner must be hidden initially');

    const originalSetItem = localStorageMock.setItem;
    localStorageMock.setItem = () => {
      const err = new Error('QuotaExceededError: full');
      err.name = 'QuotaExceededError';
      throw err;
    };
    try {
      wb._saveState();
    } finally {
      localStorageMock.setItem = originalSetItem;
    }

    assert.equal(banner.hasAttribute('hidden'), false, 'banner must be visible on save failure');
    assert.equal(banner.style.display, 'flex');

    // Export Workspace ZIP wires to exportZip({ download: true })
    let exportCalls = 0;
    let exportOpts = null;
    wb.exportZip = (opts) => {
      exportCalls++;
      exportOpts = opts;
      return new Uint8Array([1, 2, 3]);
    };
    const exportBtn = banner.querySelector('[data-cl-action="save-recovery-export"]');
    assert.ok(exportBtn, 'expected Export Workspace ZIP button in banner');
    exportBtn.click();
    assert.equal(exportCalls, 1, 'Export Workspace ZIP must invoke exportZip');
    assert.deepEqual(exportOpts, { download: true });

    // Retry Save calls _saveState({ flushFiles: true }) and hides banner on success
    let retryArgs = null;
    const origSave = wb._saveState.bind(wb);
    wb._saveState = (opts) => {
      retryArgs = opts;
      return origSave(opts);
    };
    const retryBtn = banner.querySelector('[data-cl-action="save-recovery-retry"]');
    assert.ok(retryBtn, 'expected Retry Save button in banner');
    retryBtn.click();
    assert.deepEqual(
      retryArgs,
      { flushFiles: true },
      'Retry Save must call _saveState({ flushFiles: true })'
    );
    assert.equal(wb.saveStatusState, 'saved');
    assert.equal(
      banner.hasAttribute('hidden'),
      true,
      'banner must hide after successful retry save'
    );
    assert.equal(banner.style.display, 'none');
  } finally {
    wb.destroy();
  }
});

async function runAsyncTests() {
  async function asyncTest(name, fn) {
    try {
      await fn();
      passed++;
      console.log(`  ✓ ${name}`);
    } catch (err) {
      failures.push({ name, err });
      console.log(`  ✗ ${name}`);
      console.log(`    ${err.message}`);
    }
  }

  await asyncTest(
    'L18 Clear Old Workspaces removes old workspaces without deleting the active labId',
    async () => {
      localStorageStore.clear();
      const activeId = uniqueLabId('active-ws');
      const oldId1 = uniqueLabId('old-ws-1');
      const oldId2 = uniqueLabId('old-ws-2');

      const wb = makeWorkbench({ labId: activeId, logger: silentSink });
      try {
        const wsMod = wb._getWorkspaceStorageMod();
        assert.ok(wsMod, 'expected CodeLabWorkspaceStorage module');

        wsMod.upsertWorkspaceMeta({
          labId: activeId,
          title: 'Active',
          kind: 'custom',
          updatedAt: Date.now()
        });
        wsMod.upsertWorkspaceMeta({
          labId: oldId1,
          title: 'Old 1',
          kind: 'custom',
          updatedAt: Date.now() - 10000
        });
        wsMod.upsertWorkspaceMeta({
          labId: oldId2,
          title: 'Old 2',
          kind: 'custom',
          updatedAt: Date.now() - 20000
        });

        localStorageMock.setItem(
          `sd-codelab-v1:${activeId}`,
          JSON.stringify({ files: { 'index.js': 'active' } })
        );
        localStorageMock.setItem(
          `sd-codelab-v1:${oldId1}`,
          JSON.stringify({ files: { 'index.js': 'old1' } })
        );
        localStorageMock.setItem(
          `sd-codelab-v1:${oldId2}`,
          JSON.stringify({ files: { 'index.js': 'old2' } })
        );

        const removed = await wb._handleSaveRecoveryClearOld();
        assert.equal(removed, 2, 'expected 2 old workspaces cleared');

        const remainingIds = wsMod.listWorkspaces().map((m) => m.labId);
        assert.ok(remainingIds.includes(activeId), 'active workspace metadata must be preserved');
        assert.ok(!remainingIds.includes(oldId1), 'old workspace 1 metadata must be removed');
        assert.ok(!remainingIds.includes(oldId2), 'old workspace 2 metadata must be removed');

        assert.ok(
          localStorageMock.getItem(`sd-codelab-v1:${activeId}`),
          'active workspace localStorage must be preserved'
        );
        assert.equal(
          localStorageMock.getItem(`sd-codelab-v1:${oldId1}`),
          null,
          'old workspace 1 localStorage must be removed'
        );
        assert.equal(
          localStorageMock.getItem(`sd-codelab-v1:${oldId2}`),
          null,
          'old workspace 2 localStorage must be removed'
        );
      } finally {
        wb.destroy();
      }
    }
  );

  console.log('\n════════════════════════════════════════════════════════════════════════════');
  console.log(
    `P0-5 Persistence & Logger Suite Complete: ${passed} passed, ${failures.length} failed`
  );
  console.log('════════════════════════════════════════════════════════════════════════════\n');

  if (failures.length > 0) {
    for (const failure of failures) {
      console.error(`\n[${failure.name}]`);
      console.error(failure.err.stack || failure.err.message);
    }
    process.exit(1);
  }
}

runAsyncTests().catch((err) => {
  console.error('Fatal async test error:', err);
  process.exit(1);
});
