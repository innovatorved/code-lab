#!/usr/bin/env node
'use strict';

/**
 * Regression suite for per-file symbol caching and in-place Quick Open
 * palette selection (ArrowDown / ArrowUp).
 */

const assert = require('node:assert/strict');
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

function mountWorkbench(files, extraOptions = {}) {
  const host = doc.createElement('div');
  doc.body.appendChild(host);
  const wb = CodeLab.create(host, {
    labId: `sym-cache-${Date.now()}-${Math.random().toString(36).slice(2, 7)}`,
    persistState: false,
    files,
    ...extraOptions
  });
  return {
    host,
    wb,
    cleanup() {
      try {
        wb.destroy();
      } catch (_e) {
        void _e;
      }
      if (host.parentNode) {
        host.parentNode.removeChild(host);
      }
    }
  };
}

function spyExtractDocumentSymbols(wb) {
  assert.equal(typeof wb._extractDocumentSymbols, 'function');
  const orig = wb._extractDocumentSymbols;
  const calls = [];
  wb._extractDocumentSymbols = function wrappedExtractDocumentSymbols(filePath, content) {
    calls.push({ filePath, content });
    return orig.call(this, filePath, content);
  };
  return {
    calls,
    reset() {
      calls.length = 0;
    },
    restore() {
      wb._extractDocumentSymbols = orig;
    }
  };
}

function dispatchInput(input, value) {
  input.value = value;
  input.dispatchEvent(new DOMEvent('input'));
}

function dispatchKey(input, key) {
  input.dispatchEvent(new DOMEvent('keydown', { key }));
}

async function main() {
  console.log('\n════════════════════════════════════════════════════════════════════════════');
  console.log('   Per-File Symbol Cache & In-Place Palette Selection Regression Suite');
  console.log('════════════════════════════════════════════════════════════════════════════\n');

  await runTest(
    'Quick Open # caches per-file symbols across repeated keystrokes and only re-parses modified/added files',
    () => {
      const files = {
        'src/alpha.js': 'export function alphaWorker() { return 1; }\nexport class AlphaStore {}\n',
        'src/beta.js': 'export function betaHelper() { return 2; }\n',
        'src/gamma.js': 'export function gammaRunner() { return 3; }\n'
      };
      const { host, wb, cleanup } = mountWorkbench(files);
      const spy = spyExtractDocumentSymbols(wb);
      try {
        // Clear any cache entries populated during initial mount (breadcrumbs/outline)
        wb._symbolCache.clear();
        spy.reset();

        wb.openCommandPalette('files');
        const input = host.querySelector('#cl-palette-input');
        assert.ok(input, 'palette input must exist');

        // First '#' query parses every non-excluded file once
        dispatchInput(input, '#');
        assert.equal(spy.calls.length, 3, 'first # query must parse each of the 3 files once');
        assert.equal(wb._symbolCache.size, 3, 'cache must hold 3 entries');

        // Subsequent keystrokes filter cached symbols with ZERO re-parses
        spy.reset();
        dispatchInput(input, '#a');
        dispatchInput(input, '#al');
        dispatchInput(input, '#alpha');
        assert.equal(
          spy.calls.length,
          0,
          'warm # keystrokes must invoke extractDocumentSymbols 0 times'
        );
        const alphaItems = (wb._currentPaletteItems || []).map((i) => i.label);
        assert.ok(
          alphaItems.some((l) => l.includes('alphaWorker')),
          'filtered results must include alphaWorker'
        );

        // Modify a single file: only that file is re-parsed and old symbol is replaced
        wb.files['src/beta.js'] = 'export function betaRenamedFn() { return 20; }\n';
        spy.reset();
        dispatchInput(input, '#beta');
        assert.equal(spy.calls.length, 1, 'editing one file must re-parse only that file');
        assert.equal(spy.calls[0].filePath, 'src/beta.js');
        const betaItems = (wb._currentPaletteItems || []).map((i) => i.label);
        assert.ok(
          betaItems.some((l) => l.includes('betaRenamedFn')),
          'updated symbol must appear immediately'
        );
        assert.ok(
          !betaItems.some((l) => l.includes('betaHelper')),
          'stale symbol must not be returned'
        );

        // Add a new file: only the new file is parsed
        wb.files['src/delta.js'] = 'export function deltaAdded() { return 4; }\n';
        spy.reset();
        dispatchInput(input, '#delta');
        assert.equal(spy.calls.length, 1, 'adding one file must parse only the new file');
        assert.equal(spy.calls[0].filePath, 'src/delta.js');
        assert.equal(wb._symbolCache.size, 4);
        assert.ok(
          (wb._currentPaletteItems || []).some((i) => i.label.includes('deltaAdded')),
          'new file symbol must appear'
        );

        // Delete a file: evicted from cache, 0 re-parses, symbols removed
        delete wb.files['src/gamma.js'];
        spy.reset();
        dispatchInput(input, '#gamma');
        assert.equal(spy.calls.length, 0, 'deleting a file must not re-parse unchanged files');
        assert.equal(wb._symbolCache.has('src/gamma.js'), false, 'deleted file must be evicted');
        assert.equal(wb._symbolCache.size, 3);
        assert.equal((wb._currentPaletteItems || []).length, 0, 'deleted file symbols must vanish');
      } finally {
        spy.restore();
        cleanup();
      }
    }
  );

  await runTest(
    'Quick Open # evicts files excluded by _isPathExcluded from the symbol cache',
    () => {
      const files = {
        'src/main.js': 'export function mainEntry() {}\n',
        'generated/bundle.js': 'export function generatedSymbol() {}\n'
      };
      const { host, wb, cleanup } = mountWorkbench(files);
      const spy = spyExtractDocumentSymbols(wb);
      try {
        wb._symbolCache.clear();
        spy.reset();

        wb.openCommandPalette('files');
        const input = host.querySelector('#cl-palette-input');
        dispatchInput(input, '#');
        assert.equal(wb._symbolCache.has('generated/bundle.js'), true);

        // Now exclude generated/**
        const origIsExcluded = wb._isPathExcluded.bind(wb);
        wb._isPathExcluded = (p) => p.startsWith('generated/') || origIsExcluded(p);

        spy.reset();
        dispatchInput(input, '#generated');
        assert.equal(spy.calls.length, 0, 'excluding a file must not re-parse unchanged files');
        assert.equal(
          wb._symbolCache.has('generated/bundle.js'),
          false,
          'excluded file must be evicted from _symbolCache'
        );
        assert.equal((wb._currentPaletteItems || []).length, 0);
      } finally {
        spy.restore();
        cleanup();
      }
    }
  );

  await runTest(
    'Breadcrumbs, Explorer Outline, and @ document symbols share the same per-file cache',
    () => {
      const files = {
        'src/shared.js':
          'export function sharedOne() {\n  return 1;\n}\nexport function sharedTwo() {\n  return 2;\n}\n'
      };
      const { host, wb, cleanup } = mountWorkbench(files);
      const spy = spyExtractDocumentSymbols(wb);
      try {
        wb.openFile('src/shared.js');
        wb._symbolCache.clear();
        spy.reset();

        // 1. Breadcrumbs call populates cache
        wb.cursorPos = { lineNumber: 2, column: 1 };
        const activeSym = wb._detectActiveSymbol('src/shared.js');
        assert.equal(activeSym, 'sharedOne');
        assert.equal(spy.calls.length, 1, 'breadcrumbs should parse once on cold cache');

        // 2. Explorer Outline hits cache (0 new calls)
        wb._renderExplorerOutlineAndTimeline();
        assert.equal(spy.calls.length, 1, 'Explorer Outline must reuse cached symbols');

        // 3. Quick Open @ document symbol mode hits cache (0 new calls)
        wb.openCommandPalette('files');
        const input = host.querySelector('#cl-palette-input');
        dispatchInput(input, '@');
        assert.equal(spy.calls.length, 1, '@ document symbol mode must reuse cached symbols');
        assert.ok(
          (wb._currentPaletteItems || []).some((i) => i.label.includes('sharedTwo')),
          '@ mode must display cached symbols'
        );

        // 4. Quick Open # workspace symbol mode also hits cache (0 new calls)
        dispatchInput(input, '#shared');
        assert.equal(spy.calls.length, 1, '# workspace symbol mode must reuse cached symbols');
      } finally {
        spy.restore();
        cleanup();
      }
    }
  );

  await runTest(
    'ArrowDown and ArrowUp update palette selection in place without rebuilding DOM or re-parsing symbols',
    () => {
      const files = {
        'src/a.js':
          'export function fnOne() {}\nexport function fnTwo() {}\nexport function fnThree() {}\n',
        'src/b.js': 'export function fnFour() {}\n'
      };
      const { host, wb, cleanup } = mountWorkbench(files);
      const spy = spyExtractDocumentSymbols(wb);
      try {
        wb.openCommandPalette('files');
        const input = host.querySelector('#cl-palette-input');
        const listEl = host.querySelector('#cl-palette-list');

        for (const query of ['#', '@', '>', '']) {
          dispatchInput(input, query);
          const itemCount = (wb._currentPaletteItems || []).length;
          assert.ok(itemCount >= 2, `mode "${query}" must have at least 2 items`);

          const initialButtons = Array.from(listEl.querySelectorAll('[data-palette-idx]'));
          assert.equal(initialButtons.length, itemCount);
          assert.equal(wb.paletteSelectedIndex, 0);
          assert.equal(initialButtons[0].classList.contains('is-selected'), true);
          assert.equal(initialButtons[0].getAttribute('aria-selected'), 'true');
          assert.equal(input.getAttribute('aria-activedescendant'), 'cl-palette-opt-0');

          let renderCalls = 0;
          const origRender = wb._renderPaletteList;
          wb._renderPaletteList = function wrappedRender(...args) {
            renderCalls++;
            return origRender.apply(this, args);
          };
          spy.reset();

          try {
            // ArrowDown -> index 1
            dispatchKey(input, 'ArrowDown');
            assert.equal(
              renderCalls,
              0,
              `ArrowDown in "${query}" must not call _renderPaletteList`
            );
            assert.equal(
              spy.calls.length,
              0,
              `ArrowDown in "${query}" must not call extractDocumentSymbols`
            );
            assert.equal(wb.paletteSelectedIndex, 1);
            assert.equal(initialButtons[0].classList.contains('is-selected'), false);
            assert.equal(initialButtons[0].getAttribute('aria-selected'), 'false');
            assert.equal(initialButtons[1].classList.contains('is-selected'), true);
            assert.equal(initialButtons[1].getAttribute('aria-selected'), 'true');
            assert.equal(input.getAttribute('aria-activedescendant'), 'cl-palette-opt-1');

            // DOM identity preserved (no innerHTML rebuild)
            const afterDownButtons = Array.from(listEl.querySelectorAll('[data-palette-idx]'));
            assert.strictEqual(
              afterDownButtons[1],
              initialButtons[1],
              `ArrowDown in "${query}" must update DOM buttons in place`
            );

            // ArrowUp -> index 0
            dispatchKey(input, 'ArrowUp');
            assert.equal(wb.paletteSelectedIndex, 0);
            assert.equal(initialButtons[1].classList.contains('is-selected'), false);
            assert.equal(initialButtons[1].getAttribute('aria-selected'), 'false');
            assert.equal(initialButtons[0].classList.contains('is-selected'), true);
            assert.equal(initialButtons[0].getAttribute('aria-selected'), 'true');
            assert.equal(input.getAttribute('aria-activedescendant'), 'cl-palette-opt-0');

            // ArrowUp wraps to last item
            dispatchKey(input, 'ArrowUp');
            const lastIdx = itemCount - 1;
            assert.equal(wb.paletteSelectedIndex, lastIdx);
            assert.equal(initialButtons[0].classList.contains('is-selected'), false);
            assert.equal(initialButtons[0].getAttribute('aria-selected'), 'false');
            assert.equal(initialButtons[lastIdx].classList.contains('is-selected'), true);
            assert.equal(initialButtons[lastIdx].getAttribute('aria-selected'), 'true');
            assert.equal(input.getAttribute('aria-activedescendant'), `cl-palette-opt-${lastIdx}`);
            assert.equal(renderCalls, 0, `ArrowUp in "${query}" must not call _renderPaletteList`);
            assert.equal(
              spy.calls.length,
              0,
              `ArrowUp in "${query}" must not call extractDocumentSymbols`
            );
          } finally {
            wb._renderPaletteList = origRender;
          }
        }
      } finally {
        spy.restore();
        cleanup();
      }
    }
  );

  console.log(`\n──────────────────────────────────────────────────────────────────────────────`);
  console.log(`Symbol Cache & Palette Suite Complete: ${passed} passed, ${failed} failed\n`);
  if (failed > 0) {
    for (const f of failures) {
      console.error(`FAILED: ${f.name}\n${f.err && f.err.stack ? f.err.stack : f.err}`);
    }
    process.exit(1);
  }
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});
