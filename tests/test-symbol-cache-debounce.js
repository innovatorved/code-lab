#!/usr/bin/env node
'use strict';

/**
 * ═══════════════════════════════════════════════════════════════════════════════
 * Document Symbol Cache & Edit-Time Symbol UI Debounce Regression Suite
 * (tests/test-symbol-cache-debounce.js)
 * ═══════════════════════════════════════════════════════════════════════════════
 * Verifies:
 *   1. Cursor movement on unchanged files executes 0 extractDocumentSymbols parses
 *      and resolves active symbol in < 0.05 ms median on src/workbench/intellisense.ts.
 *   2. Rapid burst of 20 consecutive edits within 100 ms triggers at most 1
 *      extractDocumentSymbols parse after the 150 ms debounce window across
 *      Explorer Outline, primary Breadcrumbs, and secondary split Breadcrumbs.
 *   3. Typing edits never call getGitLog or mutate #cl-explorer-timeline-body.
 *   4. Tab switches, file opens, folder switcher toggles, and Git commits still
 *      update Breadcrumbs, Outline, and Timeline accurately.
 *   5. Quick Open @symbol and #workspaceSymbol reuse cached document symbols.
 *   6. Bounded LRU cache (cap 64) and eviction on closeTab / deleteFile / renameFile.
 *   7. Redundant innerHTML writes are skipped when rendered state is unchanged.
 *   8. destroy() cancels pending Outline and Breadcrumbs debounce timers.
 * ═══════════════════════════════════════════════════════════════════════════════
 */

const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const { performance } = require('node:perf_hooks');
const { doc, DOMEvent } = require('./helpers/mock-dom.js');
const loader = require('./helpers/load.js');

const CodeLab = loader.loadCodeLab();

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

function sleep(ms) {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

function createWorkbench(files, extraOpts = {}) {
  const container = doc.createElement('div');
  doc.body.appendChild(container);
  const wb = new CodeLab.CodeLabWorkbench(container, {
    labId: 'test-symbol-cache-' + Math.random().toString(36).slice(2, 8),
    persistState: false,
    files,
    ...extraOpts
  });
  return { wb, container };
}

function spyInnerHtmlWrites(el) {
  let writes = 0;
  let value = el.innerHTML;
  const origDesc =
    Object.getOwnPropertyDescriptor(el, 'innerHTML') ||
    Object.getOwnPropertyDescriptor(Object.getPrototypeOf(el), 'innerHTML');
  Object.defineProperty(el, 'innerHTML', {
    configurable: true,
    get() {
      return origDesc && origDesc.get ? origDesc.get.call(this) : value;
    },
    set(next) {
      writes++;
      value = next;
      if (origDesc && origDesc.set) {
        origDesc.set.call(this, next);
      }
    }
  });
  return {
    get count() {
      return writes;
    },
    reset() {
      writes = 0;
    },
    restore() {
      delete el.innerHTML;
    }
  };
}

const SAMPLE_TS = [
  'export class AlphaEngine {',
  '  constructor() {',
  '    this.ready = true;',
  '  }',
  '  compute(x: number) {',
  '    return x * 2;',
  '  }',
  '}',
  '',
  'export function helperFn(name: string) {',
  '  return name.trim();',
  '}',
  ''
].join('\n');

const SECOND_TS = [
  'export class BetaService {',
  '  run() {',
  '    return 42;',
  '  }',
  '}',
  ''
].join('\n');

(async () => {
  console.log('\n════════════════════════════════════════════════════════════════════════════');
  console.log('   Document Symbol Cache & Debounced Edit-Time UI Suite');
  console.log('════════════════════════════════════════════════════════════════════════════\n');

  await runTest(
    '1. Cursor movement on unchanged file executes 0 extractDocumentSymbols parses and updates Breadcrumbs',
    () => {
      const { wb } = createWorkbench({ 'src/alpha.ts': SAMPLE_TS });
      try {
        wb.openFile('src/alpha.ts');
        wb._renderBreadcrumbs();
        const parsesAfterOpen = wb._documentSymbolParseCount;
        assert.ok(parsesAfterOpen >= 1, 'Initial open should parse symbols at least once');

        // Move cursor across multiple lines / symbols without changing file text
        const lines = [2, 5, 6, 10, 11, 5, 1];
        for (const ln of lines) {
          wb.cursorPos = { lineNumber: ln, column: 1, ln, col: 1 };
          wb._renderBreadcrumbs();
        }

        assert.equal(
          wb._documentSymbolParseCount - parsesAfterOpen,
          0,
          `Expected 0 extractDocumentSymbols calls on cursor moves, got ${wb._documentSymbolParseCount - parsesAfterOpen}`
        );

        // Verify symbol detection still tracks enclosing symbol accurately
        wb.cursorPos = { lineNumber: 6, column: 1, ln: 6, col: 1 };
        wb._renderBreadcrumbs();
        const bc = wb.container.querySelector('#cl-breadcrumbs');
        assert.ok(
          bc.innerHTML.includes('compute'),
          `Expected breadcrumbs to include AlphaEngine.compute, got: ${bc.innerHTML}`
        );

        wb.cursorPos = { lineNumber: 11, column: 1, ln: 11, col: 1 };
        wb._renderBreadcrumbs();
        assert.ok(
          bc.innerHTML.includes('helperFn'),
          `Expected breadcrumbs to include helperFn, got: ${bc.innerHTML}`
        );
        assert.equal(
          wb._documentSymbolParseCount - parsesAfterOpen,
          0,
          'Still 0 reparses after symbol transitions'
        );
      } finally {
        wb.destroy();
      }
    }
  );

  await runTest(
    '2. Cached cursor-move symbol lookup on src/workbench/intellisense.ts is under 0.05 ms median',
    () => {
      const largeContent = fs.readFileSync(
        path.resolve(__dirname, '..', 'src', 'workbench', 'intellisense.ts'),
        'utf8'
      );
      const { wb } = createWorkbench({ 'src/workbench/intellisense.ts': largeContent });
      try {
        wb.openFile('src/workbench/intellisense.ts');
        wb._detectActiveSymbol('src/workbench/intellisense.ts');
        const baseParses = wb._documentSymbolParseCount;

        // Warmup
        for (let i = 0; i < 10; i++) {
          const ln = 100 + i * 50;
          wb.cursorPos = { lineNumber: ln, column: 1, ln, col: 1 };
          wb._detectActiveSymbol('src/workbench/intellisense.ts');
        }

        const samples = [];
        for (let i = 0; i < 60; i++) {
          const ln = 100 + (i % 40) * 50;
          wb.cursorPos = { lineNumber: ln, column: 1, ln, col: 1 };
          const t0 = performance.now();
          wb._detectActiveSymbol('src/workbench/intellisense.ts');
          samples.push(performance.now() - t0);
        }
        samples.sort((a, b) => a - b);
        const median = samples[Math.floor(samples.length / 2)];
        assert.equal(
          wb._documentSymbolParseCount - baseParses,
          0,
          'Expected 0 reparses during cached cursor moves'
        );
        assert.ok(
          median < 0.05,
          `Expected cached _detectActiveSymbol median < 0.05 ms, got ${median.toFixed(4)} ms`
        );
      } finally {
        wb.destroy();
      }
    }
  );

  await runTest(
    '3. Burst of 20 consecutive edits within 100 ms triggers at most 1 parse across Outline, primary & split Breadcrumbs',
    async () => {
      const { wb } = createWorkbench({ 'src/alpha.ts': SAMPLE_TS, 'src/beta.ts': SECOND_TS });
      try {
        wb.activeSidebarView = 'explorer';
        wb.openFile('src/alpha.ts');
        wb.splitEditor('horizontal', 'src/alpha.ts');
        wb._renderExplorerOutlineAndTimeline();
        wb._renderBreadcrumbs();
        const baseParses = wb._documentSymbolParseCount;

        // Simulate 20 rapid keystrokes within ~60 ms (each also moving cursor)
        for (let i = 1; i <= 20; i++) {
          const nextCode = SAMPLE_TS + `\nfunction rapidEdit${i}() { return ${i}; }\n`;
          wb.files['src/alpha.ts'] = nextCode;
          wb.cursorPos = { lineNumber: 14, column: i + 1, ln: 14, col: i + 1 };
          wb._notifyCodeChange('src/alpha.ts', nextCode);
          wb._scheduleBreadcrumbs();
          await sleep(3);
        }

        // Before the 150 ms debounce window elapses, 0 parses should have run
        assert.equal(
          wb._documentSymbolParseCount - baseParses,
          0,
          `Expected 0 synchronous parses during rapid edit burst, got ${wb._documentSymbolParseCount - baseParses}`
        );

        // Wait for 150 ms debounce timer to fire
        await sleep(220);

        assert.equal(
          wb._documentSymbolParseCount - baseParses,
          1,
          `Expected at most 1 extractDocumentSymbols parse after debounce across Outline + primary/secondary Breadcrumbs, got ${wb._documentSymbolParseCount - baseParses}`
        );

        // Verify Outline and Breadcrumbs reflect the final edit
        const outlineBody = wb.container.querySelector('#cl-explorer-outline-body');
        assert.ok(
          outlineBody.innerHTML.includes('rapidEdit20'),
          'Outline should reflect final debounced symbol'
        );
        const bc = wb.container.querySelector('#cl-breadcrumbs');
        assert.ok(
          bc.innerHTML.includes('rapidEdit20'),
          'Primary Breadcrumbs should reflect final debounced symbol'
        );
        const secBc = wb.container.querySelector('#cl-breadcrumbs-secondary');
        assert.ok(
          secBc.innerHTML.includes('rapidEdit20'),
          'Secondary Breadcrumbs should reflect final debounced symbol'
        );
      } finally {
        wb.destroy();
      }
    }
  );

  await runTest(
    '4. Keystroke edits do not call getGitLog or mutate #cl-explorer-timeline-body',
    async () => {
      const { wb } = createWorkbench({ 'src/alpha.ts': SAMPLE_TS });
      const timelineBody = wb.container.querySelector('#cl-explorer-timeline-body');
      assert.ok(timelineBody, 'Timeline body should exist');

      wb.activeSidebarView = 'explorer';
      wb.openFile('src/alpha.ts');
      wb._renderExplorerOutlineAndTimeline();

      let gitLogCalls = 0;
      const origGetGitLog = wb.getGitLog.bind(wb);
      wb.getGitLog = function (...args) {
        gitLogCalls++;
        return origGetGitLog(...args);
      };
      const htmlSpy = spyInnerHtmlWrites(timelineBody);

      try {
        for (let i = 1; i <= 5; i++) {
          const nextCode = SAMPLE_TS + `// edit ${i}\n`;
          wb.files['src/alpha.ts'] = nextCode;
          wb._notifyCodeChange('src/alpha.ts', nextCode);
        }
        await sleep(220);

        assert.equal(gitLogCalls, 0, `Expected 0 getGitLog calls on edits, got ${gitLogCalls}`);
        assert.equal(
          htmlSpy.count,
          0,
          `Expected 0 innerHTML writes to #cl-explorer-timeline-body on edits, got ${htmlSpy.count}`
        );
      } finally {
        htmlSpy.restore();
        wb.getGitLog = origGetGitLog;
        wb.destroy();
      }
    }
  );

  await runTest(
    '5. Tab switches, folder switcher toggle, and Git commits update Breadcrumbs, Outline, and Timeline accurately',
    () => {
      const { wb } = createWorkbench({
        'src/alpha.ts': SAMPLE_TS,
        'src/beta.ts': SECOND_TS
      });
      try {
        wb.activeSidebarView = 'explorer';
        wb.openFile('src/alpha.ts');
        const outlineBody = wb.container.querySelector('#cl-explorer-outline-body');
        assert.ok(outlineBody.innerHTML.includes('AlphaEngine'), 'Outline shows AlphaEngine');

        // Switch active tab
        wb.openFile('src/beta.ts');
        assert.ok(
          outlineBody.innerHTML.includes('BetaService'),
          'Outline synchronously updates on tab switch'
        );
        const bc = wb.container.querySelector('#cl-breadcrumbs');
        assert.ok(bc.innerHTML.includes('beta.ts'), 'Breadcrumbs update on tab switch');

        // Toggle folder switcher
        wb.folderSwitcherOpen = true;
        wb._renderBreadcrumbs();
        assert.ok(
          bc.querySelector('.codelab-folder-switcher__menu'),
          'Folder switcher menu renders when toggled open'
        );
        wb.folderSwitcherOpen = false;
        wb._renderBreadcrumbs();
        assert.equal(
          bc.querySelector('.codelab-folder-switcher__menu'),
          null,
          'Folder switcher menu closes when toggled off'
        );

        // Record a Git commit and verify Timeline updates
        wb._initGitRepoInScm();
        wb.files['src/beta.ts'] = SECOND_TS + '\n// committed change\n';
        wb.stageAllGitFiles();
        const hash = wb.commitGitChanges('feat: verify timeline refresh');
        assert.ok(hash, 'Git commit should succeed');
        const timelineBody = wb.container.querySelector('#cl-explorer-timeline-body');
        assert.ok(
          timelineBody.innerHTML.includes('feat: verify timeline refresh'),
          'Timeline should display the new commit message'
        );
      } finally {
        wb.destroy();
      }
    }
  );

  await runTest('6. Quick Open @symbol and #workspaceSymbol reuse cached document symbols', () => {
    const { wb } = createWorkbench({
      'src/alpha.ts': SAMPLE_TS,
      'src/beta.ts': SECOND_TS
    });
    try {
      wb.openFile('src/alpha.ts');
      wb._renderExplorerOutline();
      const baseParses = wb._documentSymbolParseCount;

      // @symbol for already-cached active file should perform 0 parses
      wb.openCommandPalette('files');
      const input = wb.container.querySelector('#cl-palette-input');
      assert.ok(input, 'Command palette input should exist');
      input.value = '@';
      input.dispatchEvent(new DOMEvent('input', { bubbles: true }));
      const listEl = wb.container.querySelector('#cl-palette-list');
      assert.ok(
        listEl.innerHTML.includes('AlphaEngine'),
        'Quick Open @symbol should list cached symbols'
      );
      assert.equal(
        wb._documentSymbolParseCount - baseParses,
        0,
        `Expected 0 parses for @symbol on cached file, got ${wb._documentSymbolParseCount - baseParses}`
      );

      // #workspaceSymbol should parse only uncached src/beta.ts (1 parse), then 0 on repeat
      input.value = '#';
      input.dispatchEvent(new DOMEvent('input', { bubbles: true }));
      assert.ok(
        listEl.innerHTML.includes('BetaService'),
        'Quick Open #workspaceSymbol should list symbols from workspace files'
      );
      assert.equal(
        wb._documentSymbolParseCount - baseParses,
        1,
        `Expected 1 parse for uncached file on #workspaceSymbol, got ${wb._documentSymbolParseCount - baseParses}`
      );

      const afterWsParses = wb._documentSymbolParseCount;
      input.value = '#Beta';
      input.dispatchEvent(new DOMEvent('input', { bubbles: true }));
      assert.equal(
        wb._documentSymbolParseCount - afterWsParses,
        0,
        `Expected 0 parses on repeated #workspaceSymbol, got ${wb._documentSymbolParseCount - afterWsParses}`
      );
      wb.closeCommandPalette();
    } finally {
      wb.destroy();
    }
  });

  await runTest(
    '7. Cache eviction on closeTab, deleteFile, moveFile/renameFile, and LRU cap at 64 entries',
    () => {
      const { wb } = createWorkbench({
        'src/a.ts': SAMPLE_TS,
        'src/b.ts': SECOND_TS
      });
      try {
        wb.openFile('src/a.ts');
        wb.openFile('src/b.ts');
        assert.ok(wb._documentSymbolCache.has('src/a.ts'), 'src/a.ts cached');
        assert.ok(wb._documentSymbolCache.has('src/b.ts'), 'src/b.ts cached');

        // Keep cache when file is closed in one split group but still open in another
        wb.splitEditor('horizontal', 'src/a.ts');
        wb.closeTab('src/a.ts', 'secondary');
        assert.ok(
          wb._documentSymbolCache.has('src/a.ts'),
          'src/a.ts stays cached while still open in primary group'
        );

        // Evict when closed in last remaining group
        wb.closeTab('src/a.ts', 'primary');
        assert.equal(
          wb._documentSymbolCache.has('src/a.ts'),
          false,
          'src/a.ts evicted when closed in all groups'
        );

        // Evict on renameFile
        wb.renameFile('src/b.ts', 'src/b-renamed.ts');
        assert.equal(
          wb._documentSymbolCache.has('src/b.ts'),
          false,
          'Old path evicted on renameFile'
        );

        // Evict on deleteFile
        wb._getDocumentSymbols('src/b-renamed.ts', wb.files['src/b-renamed.ts']);
        assert.ok(wb._documentSymbolCache.has('src/b-renamed.ts'));
        wb.deleteFile('src/b-renamed.ts');
        assert.equal(
          wb._documentSymbolCache.has('src/b-renamed.ts'),
          false,
          'Deleted file evicted from symbol cache'
        );

        // Verify LRU cap at 64 entries
        wb._documentSymbolCache.clear();
        for (let i = 0; i < 80; i++) {
          wb._getDocumentSymbols(`src/file-${i}.ts`, `export function fn${i}() { return ${i}; }\n`);
        }
        assert.equal(
          wb._documentSymbolCache.size,
          64,
          `Expected cache size capped at 64, got ${wb._documentSymbolCache.size}`
        );
        assert.equal(
          wb._documentSymbolCache.has('src/file-0.ts'),
          false,
          'Oldest entry should be evicted'
        );
        assert.equal(
          wb._documentSymbolCache.has('src/file-79.ts'),
          true,
          'Newest entry should be retained'
        );
      } finally {
        wb.destroy();
      }
    }
  );

  await runTest(
    '8. Redundant innerHTML writes are skipped when Outline, Timeline, and Breadcrumbs state is unchanged',
    () => {
      const { wb } = createWorkbench({ 'src/alpha.ts': SAMPLE_TS });
      try {
        wb.openFile('src/alpha.ts');
        wb.splitEditor('horizontal', 'src/alpha.ts');
        wb._renderExplorerOutlineAndTimeline();
        wb._renderBreadcrumbs();

        const outlineBody = wb.container.querySelector('#cl-explorer-outline-body');
        const timelineBody = wb.container.querySelector('#cl-explorer-timeline-body');
        const bc = wb.container.querySelector('#cl-breadcrumbs');
        const secBc = wb.container.querySelector('#cl-breadcrumbs-secondary');

        const outlineSpy = spyInnerHtmlWrites(outlineBody);
        const timelineSpy = spyInnerHtmlWrites(timelineBody);
        const bcSpy = spyInnerHtmlWrites(bc);
        const secBcSpy = spyInnerHtmlWrites(secBc);

        try {
          wb._renderExplorerOutlineAndTimeline();
          wb._renderBreadcrumbs();
          wb._renderSecondaryBreadcrumbs();

          assert.equal(outlineSpy.count, 0, 'Outline should skip redundant innerHTML write');
          assert.equal(timelineSpy.count, 0, 'Timeline should skip redundant innerHTML write');
          assert.equal(bcSpy.count, 0, 'Breadcrumbs should skip redundant innerHTML write');
          assert.equal(
            secBcSpy.count,
            0,
            'Secondary Breadcrumbs should skip redundant innerHTML write'
          );
        } finally {
          outlineSpy.restore();
          timelineSpy.restore();
          bcSpy.restore();
          secBcSpy.restore();
        }
      } finally {
        wb.destroy();
      }
    }
  );

  await runTest(
    '9. destroy() cancels pending Outline and Breadcrumbs debounce timers with no post-destroy callbacks',
    async () => {
      const { wb } = createWorkbench({ 'src/alpha.ts': SAMPLE_TS });
      wb.activeSidebarView = 'explorer';
      wb.openFile('src/alpha.ts');

      let outlineCallsAfterDestroy = 0;
      let breadcrumbsCallsAfterDestroy = 0;
      const origOutline = wb._renderExplorerOutline.bind(wb);
      const origBreadcrumbs = wb._renderBreadcrumbs.bind(wb);

      const nextCode = SAMPLE_TS + '\nexport function afterDestroy() {}\n';
      wb.files['src/alpha.ts'] = nextCode;
      wb._notifyCodeChange('src/alpha.ts', nextCode);

      assert.ok(wb._outlineDebounceTimer, 'Outline debounce timer should be armed');
      assert.ok(wb._breadcrumbsDebounceTimer, 'Breadcrumbs debounce timer should be armed');

      wb._renderExplorerOutline = () => {
        outlineCallsAfterDestroy++;
        return origOutline();
      };
      wb._renderBreadcrumbs = () => {
        breadcrumbsCallsAfterDestroy++;
        return origBreadcrumbs();
      };

      wb.destroy();

      assert.equal(wb._outlineDebounceTimer, null, 'Outline debounce timer cleared on destroy()');
      assert.equal(
        wb._breadcrumbsDebounceTimer,
        null,
        'Breadcrumbs debounce timer cleared on destroy()'
      );
      assert.equal(wb._documentSymbolCache.size, 0, 'Symbol cache cleared on destroy()');

      await sleep(220);

      assert.equal(outlineCallsAfterDestroy, 0, 'No Outline callback after destroy()');
      assert.equal(breadcrumbsCallsAfterDestroy, 0, 'No Breadcrumbs callback after destroy()');
    }
  );

  console.log('\n════════════════════════════════════════════════════════════════════════════');
  console.log(`Symbol Cache & Debounce Suite Complete: ${passed} passed, ${failed} failed`);
  console.log('════════════════════════════════════════════════════════════════════════════\n');

  if (failed > 0) {
    process.exit(1);
  }
})();
