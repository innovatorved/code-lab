#!/usr/bin/env node
'use strict';

/**
 * Regression suite for shared PanelFocusGuard, LiveLogController, and Web Preview
 * WCAG 2.2 accessibility conformance (SC 2.4.3, SC 4.1.2, SC 4.1.3).
 */

const assert = require('node:assert/strict');
const { doc, DOMElement, DOMEvent } = require('./helpers/mock-dom.js');
const loader = require('./helpers/load.js');

const CodeLab = loader.loadCodeLab();
const Modular = CodeLab.Modular;
const { CodeLabWorkbench } = CodeLab;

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

/**
 * Temporarily enables real `activeElement` tracking on `DOMElement.prototype.focus`
 * for mock-dom tests so `PanelFocusGuard` and focus-return assertions verify
 * actual `doc.activeElement` transitions.
 */
function withTrackedFocus(fn) {
  const origFocus = DOMElement.prototype.focus;
  const origActive = doc.activeElement;
  DOMElement.prototype.focus = function trackedFocus() {
    doc.activeElement = this;
  };
  doc.activeElement = doc.body;
  const cleanup = () => {
    DOMElement.prototype.focus = origFocus;
    doc.activeElement = origActive;
  };
  try {
    const result = fn();
    if (result && typeof result.then === 'function') {
      return result.finally(cleanup);
    }
    cleanup();
    return result;
  } catch (err) {
    cleanup();
    throw err;
  }
}

async function setupPreviewWorkbench(extraOpts = {}) {
  const host = doc.createElement('div');
  host.clientWidth = 1280;
  doc.body.appendChild(host);
  const wb = new CodeLabWorkbench(host, {
    labId: `panel-a11y-${Date.now()}-${Math.random().toString(36).slice(2, 7)}`,
    persistState: false,
    previewDock: 'bottom',
    files: {
      'index.html': '<!doctype html><html><body><h1>Preview</h1></body></html>',
      'src/app.js': 'console.log("hello");\n'
    },
    ...extraOpts
  });
  let fetches3000 = 0;
  let fetches4000 = 0;
  wb.portTable.registerServer(3000, {
    name: 'web-3000',
    fetch: () => {
      fetches3000++;
      return new Response(`<html><body>Port 3000 #${fetches3000}</body></html>`, {
        headers: { 'Content-Type': 'text/html' }
      });
    }
  });
  wb.portTable.registerServer(4000, {
    name: 'api-4000',
    fetch: () => {
      fetches4000++;
      return new Response(`<html><body>Port 4000 #${fetches4000}</body></html>`, {
        headers: { 'Content-Type': 'text/html' }
      });
    }
  });
  await wb._openWebPreview(3000);
  return {
    host,
    wb,
    getFetchCounts: () => ({ fetches3000, fetches4000 }),
    cleanup() {
      try {
        wb.destroy();
      } catch (err) {
        void err;
      }
      try {
        host.remove();
      } catch (err) {
        void err;
      }
    }
  };
}

async function main() {
  console.log('\n════════════════════════════════════════════════════════════════════════════');
  console.log('   Shared PanelFocusGuard, LiveLogController & Web Preview A11y Suite');
  console.log('════════════════════════════════════════════════════════════════════════════\n');

  await runTest('1. PanelFocusGuard and LiveLogController are exported via Modular kernel', () => {
    assert.ok(Modular, 'CodeLab.Modular must be exposed');
    assert.equal(
      typeof Modular.PanelFocusGuard,
      'function',
      'PanelFocusGuard must be exported from Modular'
    );
    assert.equal(
      typeof Modular.LiveLogController,
      'function',
      'LiveLogController must be exported from Modular'
    );
  });

  await runTest(
    '2. PanelFocusGuard restores focus by id, [data-cl-action]+[data-mode], fallback, and preserves input selection',
    () =>
      withTrackedFocus(() => {
        const { PanelFocusGuard } = Modular;
        const host = doc.createElement('div');
        doc.body.appendChild(host);
        try {
          const guard = new PanelFocusGuard({ document: doc });

          // (a) Match by stable id + preserve text input selection range
          host.innerHTML =
            '<input id="cl-filter" type="text" value="hello world" /><button data-cl-action="mode" data-mode="mobile">Mobile</button>';
          const inputBefore = host.querySelector('#cl-filter');
          inputBefore.selectionStart = 2;
          inputBefore.selectionEnd = 7;
          inputBefore.selectionDirection = 'forward';
          inputBefore.focus();

          let restoredSelection = null;
          guard.run(host, () => {
            host.innerHTML =
              '<input id="cl-filter" type="text" value="hello world" /><button data-cl-action="mode" data-mode="mobile">Mobile</button>';
            const inputAfter = host.querySelector('#cl-filter');
            inputAfter.setSelectionRange = (s, e, d) => {
              restoredSelection = { s, e, d };
            };
          });
          const inputAfter = host.querySelector('#cl-filter');
          assert.equal(doc.activeElement, inputAfter, 'focus must restore to #cl-filter');
          assert.deepEqual(restoredSelection, { s: 2, e: 7, d: 'forward' });

          // (b) Match by [data-cl-action] + [data-mode]
          const modeBtnBefore = host.querySelector('[data-cl-action="mode"][data-mode="mobile"]');
          modeBtnBefore.focus();
          guard.run(host, () => {
            host.innerHTML =
              '<button data-cl-action="mode" data-mode="desktop">Desktop</button><button data-cl-action="mode" data-mode="mobile">Mobile</button>';
          });
          const modeBtnAfter = host.querySelector('[data-cl-action="mode"][data-mode="mobile"]');
          assert.equal(
            doc.activeElement,
            modeBtnAfter,
            'focus must restore to matching [data-cl-action][data-mode]'
          );

          // (c) Fallback to first focusable element when previous control disappears
          modeBtnAfter.focus();
          guard.run(host, () => {
            host.innerHTML =
              '<button id="hidden-btn" hidden>Hidden</button><button id="fallback-btn">First Visible</button>';
          });
          const fallbackBtn = host.querySelector('#fallback-btn');
          assert.equal(
            doc.activeElement,
            fallbackBtn,
            'focus must fall back to first visible focusable element'
          );

          // (d) Ignores focus outside scopeRoot
          const outsideBtn = doc.createElement('button');
          outsideBtn.id = 'outside-btn';
          doc.body.appendChild(outsideBtn);
          outsideBtn.focus();
          const token = guard.capture(host);
          assert.equal(token, null, 'capture must return null when focus is outside scopeRoot');
          outsideBtn.remove();

          // (e) Guard focus({ preventScroll: true }) try/catch fallback
          const throwBtn = host.querySelector('#fallback-btn');
          throwBtn.focus();
          let fallbackCalled = false;
          guard.run(host, () => {
            host.innerHTML = '<button id="fallback-btn">Retry</button>';
            const nextBtn = host.querySelector('#fallback-btn');
            nextBtn.focus = (opts) => {
              if (opts && opts.preventScroll) {
                throw new Error('options not supported');
              }
              fallbackCalled = true;
              doc.activeElement = nextBtn;
            };
          });
          assert.equal(fallbackCalled, true, 'must fall back to focus() when options throw');
          assert.equal(doc.activeElement, host.querySelector('#fallback-btn'));
        } finally {
          host.remove();
        }
      })
  );

  await runTest(
    '3. LiveLogController sets ARIA attributes, appends incrementally, handles ring-buffer eviction, and resets cleanly',
    () => {
      const { LiveLogController } = Modular;
      const el = doc.createElement('div');
      doc.body.appendChild(el);
      try {
        const ctrl = new LiveLogController(el, {
          ariaLabel: 'Preview console output',
          document: doc
        });

        assert.equal(el.getAttribute('role'), 'log');
        assert.equal(el.getAttribute('aria-live'), 'polite');
        assert.equal(el.getAttribute('aria-relevant'), 'additions text');
        assert.equal(el.getAttribute('aria-label'), 'Preview console output');

        const renderEntry = (item) =>
          `<div class="log-row" data-id="${item.id}">${item.text}</div>`;

        // Initial empty state
        const emptyRes = ctrl.sync([], {
          getKey: (item) => item.id,
          renderEntry,
          emptyState: '<div class="empty">Empty</div>',
          filterKey: 'all'
        });
        assert.equal(emptyRes.appended, 0);
        assert.match(el.innerHTML, /Empty/);

        // First two entries
        const firstItems = [
          { id: '1', text: 'first' },
          { id: '2', text: 'second' }
        ];
        ctrl.sync(firstItems, { getKey: (i) => i.id, renderEntry, filterKey: 'all' });
        assert.equal(el.children.length, 2);
        const node1 = el.children[0];
        const node2 = el.children[1];

        // Incremental append of entry 3 must NOT replace node1 or node2
        const nextItems = [...firstItems, { id: '3', text: 'third' }];
        const incRes = ctrl.sync(nextItems, { getKey: (i) => i.id, renderEntry, filterKey: 'all' });
        assert.equal(incRes.reset, false);
        assert.equal(incRes.appended, 1);
        assert.equal(el.children.length, 3);
        assert.equal(el.children[0], node1, 'existing row 1 DOM node must be preserved');
        assert.equal(el.children[1], node2, 'existing row 2 DOM node must be preserved');
        const node3 = el.children[2];
        assert.match(node3.textContent, /third/);

        // Ring-buffer eviction: drop '1', keep '2' and '3', append '4'
        const shiftedItems = [
          { id: '2', text: 'second' },
          { id: '3', text: 'third' },
          { id: '4', text: 'fourth' }
        ];
        const shiftRes = ctrl.sync(shiftedItems, {
          getKey: (i) => i.id,
          renderEntry,
          filterKey: 'all'
        });
        assert.equal(shiftRes.reset, false);
        assert.equal(shiftRes.removed, 1);
        assert.equal(shiftRes.appended, 1);
        assert.equal(el.children.length, 3);
        assert.equal(el.children[0], node2, 'surviving row 2 DOM node must be preserved');
        assert.equal(el.children[1], node3, 'surviving row 3 DOM node must be preserved');

        // Filter change triggers clean reset
        const filterRes = ctrl.sync([{ id: '4', text: 'fourth' }], {
          getKey: (i) => i.id,
          renderEntry,
          filterKey: 'error'
        });
        assert.equal(filterRes.reset, true);
        assert.equal(el.children.length, 1);

        // Clear resets cleanly to empty state
        ctrl.clear('<div class="empty">Cleared</div>');
        assert.equal(ctrl.count, 0);
        assert.match(el.innerHTML, /Cleared/);

        ctrl.dispose();
      } finally {
        el.remove();
      }
    }
  );

  await runTest(
    '4. Web Preview preserves focus across preview-mode, preview-port-change, and preview-dock-toggle',
    () =>
      withTrackedFocus(async () => {
        const { wb, getFetchCounts, cleanup } = await setupPreviewWorkbench();
        try {
          const previewElBefore = wb.container.querySelector('.codelab-preview');
          assert.ok(previewElBefore, '.codelab-preview must be mounted');

          // Open More popover so viewport/port/dock controls are visible
          wb._setPreviewMoreOpen(true);

          // (a) preview-mode (mobile -> tablet -> desktop) updates in place and keeps focus
          for (const mode of ['mobile', 'tablet', 'desktop']) {
            const modeBtn = wb.container.querySelector(
              `[data-cl-action="preview-mode"][data-mode="${mode}"]`
            );
            assert.ok(modeBtn, `mode button ${mode} must exist`);
            modeBtn.focus();
            wb._previewSetFrameMode(mode);
            assert.equal(
              wb.container.querySelector('.codelab-preview'),
              previewElBefore,
              'preview DOM must not be torn down on viewport mode switch'
            );
            assert.equal(
              doc.activeElement,
              modeBtn,
              `focus must stay on preview-mode=${mode} button`
            );
          }

          // (b) preview-port-change updates in place, loads new port, and keeps focus on select
          const portSelect = wb.container.querySelector('#cl-preview-port-select');
          assert.ok(portSelect, '#cl-preview-port-select must exist');
          portSelect.focus();
          portSelect.value = '4000';
          await wb._openWebPreview(4000);
          assert.equal(
            wb.container.querySelector('.codelab-preview'),
            previewElBefore,
            'preview DOM must not be torn down on port switch'
          );
          assert.equal(
            doc.activeElement,
            portSelect,
            'focus must remain on #cl-preview-port-select after port switch'
          );
          assert.equal(getFetchCounts().fetches4000, 1, 'port 4000 must be fetched on switch');

          // (c) preview-dock-toggle moves bottom -> split and restores focus to matching control
          const dockBtnBefore = wb.container.querySelector(
            '[data-cl-action="preview-dock-toggle"]'
          );
          assert.ok(dockBtnBefore, 'dock toggle button must exist');
          dockBtnBefore.focus();
          wb._togglePreviewDock();
          assert.equal(wb.previewState.dockMode, 'split');
          const splitHost = wb.container.querySelector('#cl-preview-split');
          const dockBtnSplit = splitHost.querySelector('[data-cl-action="preview-dock-toggle"]');
          assert.ok(dockBtnSplit, 'dock toggle must exist in split host');
          assert.equal(
            doc.activeElement,
            dockBtnSplit,
            'focus must be restored to preview-dock-toggle in split host'
          );

          // Toggle back split -> bottom and verify focus restored in bottom drawer host
          wb._togglePreviewDock();
          assert.equal(wb.previewState.dockMode, 'bottom');
          const drawerBody = wb.container.querySelector('#cl-drawer-body');
          const dockBtnBottom = drawerBody.querySelector('[data-cl-action="preview-dock-toggle"]');
          assert.ok(dockBtnBottom, 'dock toggle must exist in bottom drawer host');
          assert.equal(
            doc.activeElement,
            dockBtnBottom,
            'focus must be restored to preview-dock-toggle in bottom drawer host'
          );
        } finally {
          cleanup();
        }
      })
  );

  await runTest(
    '5. #cl-preview-console-toggle exposes ARIA name/expanded/controls, hides pill, and Close returns focus',
    () =>
      withTrackedFocus(async () => {
        const { wb, cleanup } = await setupPreviewWorkbench();
        try {
          const toggleBtn = wb.container.querySelector('#cl-preview-console-toggle');
          const pill = wb.container.querySelector('#cl-preview-console-pill');
          assert.ok(toggleBtn, '#cl-preview-console-toggle must exist');
          assert.ok(pill, '#cl-preview-console-pill must exist');

          assert.equal(pill.getAttribute('aria-hidden'), 'true');
          assert.equal(toggleBtn.getAttribute('aria-controls'), 'cl-preview-console');
          assert.equal(toggleBtn.getAttribute('aria-expanded'), 'false');
          assert.match(toggleBtn.getAttribute('aria-label') || '', /Preview Console \(0 logs\)/);

          // Push 2 logs (1 normal, 1 error) and open console
          wb._previewViolationHandler({
            data: { type: 'codelab:preview-console', level: 'log', args: ['ready'] }
          });
          wb._previewViolationHandler({
            data: { type: 'codelab:preview-console', level: 'error', args: ['boom'] }
          });
          wb._togglePreviewConsole();

          assert.equal(toggleBtn.getAttribute('aria-expanded'), 'true');
          assert.match(
            toggleBtn.getAttribute('aria-label') || '',
            /Preview Console \(2 logs, 1 error\)/
          );
          assert.equal(pill.getAttribute('aria-hidden'), 'true');

          // Activate internal Close button inside #cl-preview-console
          const consoleDrawer = wb.container.querySelector('#cl-preview-console');
          const closeBtn = consoleDrawer.querySelector('[data-cl-action="preview-console-toggle"]');
          assert.ok(closeBtn, 'internal console Close button must exist');
          closeBtn.focus();
          closeBtn.dispatchEvent(new DOMEvent('click', { bubbles: true }));

          assert.equal(wb.previewState.consoleOpen, false, 'console drawer must collapse');
          assert.equal(toggleBtn.getAttribute('aria-expanded'), 'false');
          assert.equal(
            doc.activeElement,
            toggleBtn,
            'closing console via internal Close button must return focus to #cl-preview-console-toggle'
          );
        } finally {
          cleanup();
        }
      })
  );

  await runTest(
    '6. #cl-preview-reload-badge is aria-hidden without aria-label; reload button and status live region announce pending changes',
    async () => {
      const { wb, cleanup } = await setupPreviewWorkbench();
      try {
        const reloadBtn = wb.container.querySelector('[data-cl-action="preview-reload"]');
        const badge = wb.container.querySelector('#cl-preview-reload-badge');
        const statusLive = wb.container.querySelector('#cl-preview-status-live');
        assert.ok(reloadBtn, 'reload button must exist');
        assert.ok(badge, '#cl-preview-reload-badge must exist');
        assert.ok(statusLive, '#cl-preview-status-live must exist');

        assert.equal(badge.getAttribute('aria-hidden'), 'true');
        assert.equal(
          badge.getAttribute('aria-label'),
          null,
          '#cl-preview-reload-badge must not carry aria-label on a generic <span>'
        );
        assert.equal(reloadBtn.getAttribute('aria-label'), 'Reload preview');
        assert.equal(statusLive.getAttribute('role'), 'status');
        assert.equal(statusLive.getAttribute('aria-live'), 'polite');
        assert.equal(statusLive.textContent, '');

        // Pause Auto-Reload and trigger file change -> stale transitions false -> true
        wb._togglePreviewAutoReload();
        wb._notifyCodeChange('index.html', '<h1>Updated</h1>');

        assert.equal(wb.previewState.stale, true);
        assert.equal(reloadBtn.getAttribute('aria-label'), 'Reload preview, pending changes');
        assert.equal(badge.getAttribute('aria-hidden'), 'true');
        assert.equal(badge.getAttribute('aria-label'), null);
        assert.equal(statusLive.textContent, 'Preview has pending changes');

        // Reload clears stale -> false -> resets reload label and status live text
        await wb._previewReload();
        assert.equal(wb.previewState.stale, false);
        assert.equal(reloadBtn.getAttribute('aria-label'), 'Reload preview');
        assert.equal(statusLive.textContent, '');
      } finally {
        cleanup();
      }
    }
  );

  await runTest(
    '7. #cl-preview-console-body uses role="log" live region and appends new log rows incrementally',
    async () => {
      const { wb, cleanup } = await setupPreviewWorkbench();
      try {
        wb._togglePreviewConsole();
        const body = wb.container.querySelector('#cl-preview-console-body');
        assert.ok(body, '#cl-preview-console-body must exist');
        assert.equal(body.getAttribute('role'), 'log');
        assert.equal(body.getAttribute('aria-live'), 'polite');
        assert.equal(body.getAttribute('aria-relevant'), 'additions text');
        assert.equal(body.getAttribute('aria-label'), 'Preview console output');

        wb._previewViolationHandler({
          data: { type: 'codelab:preview-console', level: 'log', args: ['alpha'] }
        });
        assert.equal(body.children.length, 1);
        const row1 = body.children[0];
        assert.match(row1.textContent, /alpha/);

        wb._previewViolationHandler({
          data: { type: 'codelab:preview-console', level: 'warn', args: ['beta'] }
        });
        assert.equal(body.children.length, 2);
        assert.equal(
          body.children[0],
          row1,
          'appending a second log entry must preserve the first log row DOM node'
        );
        const row2 = body.children[1];
        assert.match(row2.textContent, /beta/);

        wb._previewViolationHandler({
          data: { type: 'codelab:preview-console', level: 'error', args: ['gamma'] }
        });
        assert.equal(body.children.length, 3);
        assert.equal(body.children[0], row1);
        assert.equal(body.children[1], row2);

        // Clearing resets cleanly to empty state
        wb._clearPreviewConsole();
        assert.match(body.innerHTML, /No console output from preview frame yet/);
      } finally {
        cleanup();
      }
    }
  );

  console.log('\n──────────────────────────────────────────────────────────────────────────────');
  console.log(`Panel Accessibility Suite Complete: ${passed} passed, ${failed} failed\n`);
  if (failed > 0) {
    process.exit(1);
  }
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});
