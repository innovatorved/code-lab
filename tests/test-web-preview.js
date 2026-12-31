'use strict';

/**
 * ═══════════════════════════════════════════════════════════════════════════════
 * Milestone 3: Dual In-Browser Web Preview & Virtual Port Access — Test Suite
 *
 * Verifies:
 *   A. VirtualPortTable pub/sub: on / off / emit, listen & close events,
 *      unregister alias, killProcess single-close semantics, duplicate guard.
 *   B. Port toast notifications: "Open Web Preview" action, dismissal.
 *   C. Embedded Web Preview pane: simulated browser chrome, URL bar, port
 *      selector, device frame modes, iframe fallback loading via the virtual
 *      port table with <base> injection, pop-out to /__preview/:port/.
 *   D. Service Worker bridge: CODELAB_SW_DISPATCH message -> dispatched response.
 * ═══════════════════════════════════════════════════════════════════════════════
 */

const assert = require('node:assert/strict');

// Shared DOM/browser mock (installs globalThis.document/window/localStorage/Event).
const { DOMEvent, DOMDocument, doc, localStorageStore } = require('./helpers/mock-dom.js');

const runtime = require('./helpers/load').runtime;
const CodeLabSDK = require('./helpers/load').workbench;
const { CodeLabWorkbench } = CodeLabSDK;

function makeContainer() {
  localStorageStore.clear();
  const container = doc.createElement('div');
  container.setAttribute('id', 'preview-test-root');
  return container;
}

async function runSuite() {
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

  console.log('\n════════════════════════════════════════════════════════════════════════════');
  console.log('   M3: Dual In-Browser Web Preview & Virtual Port Access');
  console.log('════════════════════════════════════════════════════════════════════════════\n');

  console.log('--- Suite A: Virtual Port Table Pub/Sub ---');

  await test('A1 createVirtualPortTable exposes on/off/emit and unregister alias', () => {
    const pt = runtime.createVirtualPortTable();
    assert.equal(typeof pt.on, 'function');
    assert.equal(typeof pt.off, 'function');
    assert.equal(typeof pt.emit, 'function');
    assert.equal(typeof pt.unregister, 'function');
    assert.equal(typeof pt.unregisterServer, 'function');
  });

  await test('A2 registerServer emits "listen" with the server entry', () => {
    const pt = runtime.createVirtualPortTable();
    const seen = [];
    pt.on('listen', (entry) => seen.push(entry));
    const entry = pt.registerServer(3000, { name: 'http-server', pid: 42 });
    assert.equal(seen.length, 1);
    assert.equal(seen[0].port, 3000);
    assert.equal(seen[0].name, 'http-server');
    assert.equal(entry.port, 3000);
    assert.ok(seen[0].registeredAt > 0);
  });

  await test('A3 unregister alias removes the server and emits "close"', () => {
    const pt = runtime.createVirtualPortTable();
    const closes = [];
    pt.on('close', (port, entry) => closes.push([port, entry && entry.name]));
    pt.registerServer(4001, { name: 'bun' });
    assert.equal(pt.listServers().length, 1);
    const removed = pt.unregister(4001);
    assert.equal(removed, true);
    assert.equal(pt.listServers().length, 0);
    assert.deepEqual(closes, [[4001, 'bun']]);
  });

  await test('A4 off() and the returned unsubscribe both detach listeners', () => {
    const pt = runtime.createVirtualPortTable();
    let count = 0;
    const listener = () => {
      count++;
    };
    const unsub = pt.on('listen', listener);
    pt.on('listen', () => {
      count++;
    });
    pt.off('listen', listener);
    pt.registerServer(4002);
    assert.equal(count, 1, 'off() should remove the first listener');
    unsub();
    pt.registerServer(4003);
    assert.equal(count, 2, 'returned unsubscribe should be a no-op for already-removed listener');
  });

  await test('A5 killProcess emits exactly one "close" (no double emit)', () => {
    const pt = runtime.createVirtualPortTable();
    const closes = [];
    pt.on('close', (port) => closes.push(port));
    let closed = false;
    pt.registerServer(4100, {
      pid: 7,
      server: {
        close: () => {
          closed = true;
          pt.unregisterServer(4100);
        }
      }
    });
    const found = pt.killProcess(7);
    assert.equal(found, true);
    assert.equal(closed, true);
    assert.equal(
      closes.length,
      1,
      'close should be emitted once even though server.close() unregisters'
    );
    assert.equal(pt.listServers().length, 0);
  });

  await test('A6 duplicate port registration throws EADDRINUSE-style error', () => {
    const pt = runtime.createVirtualPortTable();
    pt.registerServer(4200);
    assert.throws(() => pt.registerServer(4200), /already in use/);
  });

  console.log('\n--- Suite B: Port Toast Notifications ---');

  await test('B1 registering a port shows a toast with an Open Web Preview action', () => {
    const wb = new CodeLabWorkbench(makeContainer(), {
      labId: 'm3-toast',
      files: { 'index.js': '' }
    });
    wb.portTable.registerServer(3000, { name: 'http-server', pid: 5 });
    const toastHost = wb.container.querySelector('#cl-toast-container');
    const toast = toastHost.querySelector('.codelab-toast');
    assert.ok(toast, 'toast element should be rendered');
    assert.match(toast.innerHTML, /Server listening on port 3000/);
    const action = toast.querySelector('[data-cl-action="open-web-preview"]');
    assert.ok(action, 'Open Web Preview button should be present');
    assert.equal(action.getAttribute('data-port'), '3000');
  });

  await test('B2 dismissing a toast removes it from the DOM', () => {
    const wb = new CodeLabWorkbench(makeContainer(), {
      labId: 'm3-toast-dismiss',
      files: { 'index.js': '' }
    });
    wb.portTable.registerServer(3001, { name: 'srv' });
    assert.equal(wb.container.querySelectorAll('.codelab-toast').length, 1);
    wb._dismissPortToast(3001);
    assert.equal(wb.container.querySelectorAll('.codelab-toast').length, 0);
  });

  await test('B3 closing a listening port dismisses its toast', () => {
    const wb = new CodeLabWorkbench(makeContainer(), {
      labId: 'm3-toast-close',
      files: { 'index.js': '' }
    });
    wb.portTable.registerServer(3002, { name: 'srv' });
    assert.equal(wb.container.querySelectorAll('.codelab-toast').length, 1);
    wb.portTable.unregister(3002);
    assert.equal(wb.container.querySelectorAll('.codelab-toast').length, 0);
  });

  await test('B4 previewApp() suppresses port toast while opening Web Preview', async () => {
    const wb = new CodeLabWorkbench(makeContainer(), {
      labId: 'm3-toast-preview-app',
      files: {
        'index.html': '<!doctype html><html><head></head><body><h1>Hello</h1></body></html>'
      }
    });
    const port = await wb.previewApp();
    assert.ok(port, 'previewApp should start server and return listening port');
    assert.equal(wb.drawerTab, 'preview', 'previewApp should switch to preview tab');
    assert.equal(
      wb._openingWebPreview,
      false,
      '_openingWebPreview flag should be reset after previewApp'
    );
    assert.equal(
      wb.container.querySelectorAll('.codelab-toast').length,
      0,
      'previewApp should not show a redundant port toast'
    );
  });

  await test('B5 port toast is suppressed when Web Preview is already open or split-docked', async () => {
    const wb = new CodeLabWorkbench(makeContainer(), {
      labId: 'm3-toast-preview-open',
      files: { 'index.js': '' }
    });
    wb.panelVisible = true;
    wb.drawerTab = 'preview';
    wb.portTable.registerServer(3010, { name: 'srv-tab' });
    assert.equal(
      wb.container.querySelectorAll('.codelab-toast').length,
      0,
      'no toast when preview tab is visible'
    );

    const wbSplit = new CodeLabWorkbench(makeContainer(), {
      labId: 'm3-toast-preview-split',
      files: { 'index.js': '' },
      previewDock: 'split'
    });
    wbSplit.drawerTab = 'terminal';
    wbSplit.portTable.registerServer(3011, { name: 'srv-split' });
    assert.equal(
      wbSplit.container.querySelectorAll('.codelab-toast').length,
      0,
      'no toast when preview is split-docked'
    );
  });

  await test('B6 _openWebPreview dismisses active port toast and manual servers still show toasts when preview is closed', async () => {
    const wb = new CodeLabWorkbench(makeContainer(), {
      labId: 'm3-toast-manual',
      files: { 'index.js': '' }
    });
    wb.panelVisible = true;
    wb.drawerTab = 'terminal';
    wb.portTable.registerServer(3012, {
      name: 'manual-srv',
      fetch: () =>
        new Response('<html><body>ok</body></html>', { headers: { 'Content-Type': 'text/html' } })
    });
    assert.equal(
      wb.container.querySelectorAll('.codelab-toast').length,
      1,
      'manual server shows toast when preview is not open'
    );
    await wb._openWebPreview(3012);
    assert.equal(
      wb.container.querySelectorAll('.codelab-toast').length,
      0,
      '_openWebPreview dismisses active toast for that port'
    );

    // Collapsed drawer with preview tab selected still shows toast for a new manual server.
    wb.panelVisible = false;
    wb.portTable.registerServer(3013, { name: 'manual-srv-2' });
    assert.equal(
      wb.container.querySelectorAll('.codelab-toast').length,
      1,
      'toast still shows when drawer panel is hidden'
    );
    wb.destroy();
  });

  await test('B8 concurrent ports coalesce into one compact summary toast with Open Web Preview and View Ports', () => {
    const wb = new CodeLabWorkbench(makeContainer(), {
      labId: 'm3-toast-coalesce',
      files: { 'cluster.js': '' }
    });
    try {
      wb.portTable.registerServer(3001, { name: 'worker-1' });
      wb.portTable.registerServer(3002, { name: 'worker-2' });
      wb.portTable.registerServer(3003, { name: 'worker-3' });
      wb.portTable.registerServer(3000, { name: 'load-balancer' });

      const toasts = wb.container.querySelectorAll('.codelab-toast');
      assert.equal(toasts.length, 1, 'should render exactly one coalesced toast card');
      const toast = toasts[0];
      assert.match(toast.innerHTML, /4 servers listening/);
      assert.match(toast.innerHTML, /Ports 3000, 3001, 3002, 3003/);

      const previewBtn = toast.querySelector('[data-cl-action="open-web-preview"]');
      assert.ok(previewBtn, 'Open Web Preview button should be present');
      assert.equal(
        previewBtn.getAttribute('data-port'),
        '3000',
        'primary port should target lowest port 3000'
      );

      const viewPortsBtn = toast.querySelector('[data-cl-action="open-ports-panel"]');
      assert.ok(viewPortsBtn, 'View Ports button should be present');

      const closeBtns = toast.querySelectorAll('[data-cl-action="dismiss-toast"]');
      assert.equal(closeBtns.length, 1, 'summary toast should have a single close button');
      assert.equal(closeBtns[0].getAttribute('data-port'), 'all');
    } finally {
      wb.destroy();
    }
  });

  await test('B9 status bar ports badge stays synchronized with #cl-ports-pill and opens Ports tab', () => {
    const wb = new CodeLabWorkbench(makeContainer(), {
      labId: 'm3-statusbar-ports',
      files: { 'cluster.js': '' }
    });
    try {
      const badge = wb.container.querySelector('#cl-status-ports');
      const pill = wb.container.querySelector('#cl-ports-pill');
      assert.ok(badge, '#cl-status-ports badge should exist in #cl-statusbar');
      assert.match(
        String(badge.getAttribute('style') || ''),
        /display:\s*none/,
        'badge should be hidden when 0 ports listen'
      );

      wb.portTable.registerServer(3001, { name: 'worker-1' });
      assert.equal(badge.style.display, 'inline-flex', 'badge should show when 1 port listens');
      assert.match(badge.textContent, /1 port\b/);
      assert.equal(pill.textContent, '1 open');
      assert.equal(pill.style.display, 'inline-flex');

      wb.portTable.registerServer(3002, { name: 'worker-2' });
      wb.portTable.registerServer(3003, { name: 'worker-3' });
      wb.portTable.registerServer(3000, { name: 'lb' });
      assert.match(badge.textContent, /4 ports/);
      assert.equal(pill.textContent, '4 open');

      // Clicking openPortsPanel opens the Ports drawer tab.
      wb.panelVisible = false;
      wb.drawerTab = 'terminal';
      wb.openPortsPanel();
      assert.equal(wb.panelVisible, true, 'openPortsPanel should show drawer panel');
      assert.equal(wb.drawerTab, 'ports', 'openPortsPanel should switch to ports tab');

      // Stopping all servers hides both badge and pill and dismisses the summary toast.
      wb.portTable.unregister(3000);
      wb.portTable.unregister(3001);
      wb.portTable.unregister(3002);
      wb.portTable.unregister(3003);
      assert.equal(badge.style.display, 'none', 'badge should hide when all servers stop');
      assert.equal(pill.style.display, 'none', 'pill should hide when all servers stop');
      assert.equal(
        wb.container.querySelectorAll('.codelab-toast').length,
        0,
        'summary toast should dismiss when all listed ports close'
      );
    } finally {
      wb.destroy();
    }
  });

  await test('B10 merging a new port into active summary toast resets timer and single close dismisses immediately', () => {
    const wb = new CodeLabWorkbench(makeContainer(), {
      labId: 'm3-toast-timer-close',
      files: { 'cluster.js': '' }
    });
    try {
      wb.portTable.registerServer(3001, { name: 'w1' });
      const firstTimer = wb._portToastState && wb._portToastState.timer;
      assert.ok(firstTimer, 'auto-dismiss timer should be set');

      wb.portTable.registerServer(3002, { name: 'w2' });
      const secondTimer = wb._portToastState && wb._portToastState.timer;
      assert.ok(secondTimer, 'auto-dismiss timer should remain active');
      assert.notEqual(
        secondTimer,
        firstTimer,
        'merging a new port should reset the 8s auto-dismiss timer'
      );

      // Closing one port updates the toast back to the remaining port.
      wb.portTable.unregister(3002);
      assert.equal(wb.container.querySelectorAll('.codelab-toast').length, 1);
      assert.match(
        wb.container.querySelector('.codelab-toast').innerHTML,
        /Server listening on port 3001/
      );

      // Re-add second port and dismiss all via dismiss-toast('all').
      wb.portTable.registerServer(3003, { name: 'w3' });
      assert.equal(wb.container.querySelectorAll('.codelab-toast').length, 1);
      wb._dismissPortToast('all');
      assert.equal(wb.container.querySelectorAll('.codelab-toast').length, 0);
      assert.equal(wb._portToastState, null, 'state and timer should be cleared on dismiss');
    } finally {
      wb.destroy();
    }
  });

  await test('B7 previewApp() resets _openingWebPreview when serve fails so later manual servers still show toasts', async () => {
    const wb = new CodeLabWorkbench(makeContainer(), {
      labId: 'm3-toast-serve-fail',
      files: {
        'index.html': '<!doctype html><html><head></head><body><h1>Hello</h1></body></html>'
      }
    });
    wb.shell.execute = async () => {
      throw new Error('serve failed');
    };
    const port = await wb.previewApp();
    assert.equal(port, null);
    assert.equal(
      wb._openingWebPreview,
      false,
      '_openingWebPreview should reset in finally on error'
    );
    wb.panelVisible = true;
    wb.drawerTab = 'terminal';
    wb.portTable.registerServer(3014, { name: 'manual-after-fail' });
    assert.equal(
      wb.container.querySelectorAll('.codelab-toast').length,
      1,
      'manual server still shows toast after failed previewApp'
    );
  });

  console.log('\n--- Suite C: Embedded Web Preview Pane ---');

  function workbenchWithServer(labId, port, body, contentType = 'text/html') {
    const wb = new CodeLabWorkbench(makeContainer(), { labId, files: { 'index.js': '' } });
    wb.portTable.registerServer(port, {
      name: 'http-server',
      pid: 9,
      fetch: () => new Response(body, { headers: { 'Content-Type': contentType } })
    });
    return wb;
  }

  await test('C1 preview drawer tab exists in the drawer tab bar', () => {
    const wb = new CodeLabWorkbench(makeContainer(), {
      labId: 'm3-tab',
      files: { 'index.js': '' }
    });
    const tab = wb.container.querySelector('[data-cl-drawertab="preview"]');
    assert.ok(tab, 'Web Preview drawer tab should exist');
    assert.match(tab.innerHTML, /Preview/);
  });

  await test('C2 Open Web Preview switches to the preview tab and renders browser chrome', async () => {
    const wb = workbenchWithServer(
      'm3-open',
      3000,
      '<html><head><title>Hi</title></head><body>Hello Preview</body></html>'
    );
    await wb._openWebPreview(3000);
    assert.equal(wb.drawerTab, 'preview');
    const chrome = wb.container.querySelector('.codelab-preview-chrome');
    assert.ok(chrome, 'browser chrome should render');
    assert.ok(wb.container.querySelector('[data-cl-action="preview-back"]'), 'back button');
    assert.ok(wb.container.querySelector('[data-cl-action="preview-forward"]'), 'forward button');
    assert.ok(wb.container.querySelector('[data-cl-action="preview-reload"]'), 'reload button');
    assert.ok(wb.container.querySelector('#cl-preview-url-input'), 'url bar');
    assert.ok(wb.container.querySelector('[data-cl-action="preview-popout"]'), 'pop-out button');
  });

  await test('C3 fallback iframe loads virtual server HTML and injects <base>', async () => {
    const wb = workbenchWithServer(
      'm3-iframe',
      3000,
      '<html><head><title>App</title></head><body>Hello Preview</body></html>'
    );
    await wb._openWebPreview(3000);
    const iframe = wb.container.querySelector('#cl-preview-iframe');
    assert.ok(iframe, 'preview iframe should exist');
    const srcdoc = iframe.getAttribute('srcdoc') || '';
    assert.match(srcdoc, /Hello Preview/);
    assert.match(srcdoc, /<base href="\/__preview\/3000\/">/);
  });

  await test('C4 device frame modes toggle the viewport class', async () => {
    const wb = workbenchWithServer('m3-modes', 3000, '<html><head></head><body>x</body></html>');
    await wb._openWebPreview(3000);
    wb._previewSetFrameMode('mobile');
    let viewport = wb.container.querySelector('#cl-preview-viewport');
    assert.ok(viewport.classList.contains('codelab-preview-viewport--mobile'));
    wb._previewSetFrameMode('tablet');
    viewport = wb.container.querySelector('#cl-preview-viewport');
    assert.ok(viewport.classList.contains('codelab-preview-viewport--tablet'));
  });

  await test('C4b scaled viewport presets, custom clamping, rotation, auto-fit, and zoom update in place', async () => {
    const wb = workbenchWithServer(
      'm3-stage',
      3000,
      '<html><head></head><body>stage</body></html>'
    );
    await wb._openWebPreview(3000);

    const initialIframe = wb.container.querySelector('#cl-preview-iframe');
    const viewport = wb.container.querySelector('#cl-preview-viewport');
    const stage = wb.container.querySelector('#cl-preview-stage');
    const widthInput = wb.container.querySelector('#cl-preview-width-input');
    const heightInput = wb.container.querySelector('#cl-preview-height-input');
    const rotateBtn = wb.container.querySelector('[data-cl-action="preview-rotate"]');
    const zoomSelect = wb.container.querySelector('#cl-preview-zoom-select');

    assert.ok(initialIframe && viewport && stage, 'viewport, stage, and iframe should exist');
    assert.ok(
      widthInput && heightInput && rotateBtn && zoomSelect,
      'viewport controls should exist'
    );

    // Fluid desktop mode defaults
    assert.equal(wb.previewState.frameMode, 'desktop');
    assert.equal(initialIframe.style.transform, 'none');
    assert.equal(stage.style.width, '100%');
    assert.equal(rotateBtn.disabled, true);

    // Preset: tablet (768x1024), mock DOM has 0 clientWidth so scale falls back to 1
    wb._previewSetFrameMode('tablet');
    assert.equal(wb.previewState.viewportWidth, 768);
    assert.equal(wb.previewState.viewportHeight, 1024);
    assert.equal(wb.previewState.orientation, 'portrait');
    assert.equal(wb.previewState.computedScale, 1);
    assert.equal(widthInput.value, '768');
    assert.equal(heightInput.value, '1024');
    assert.equal(rotateBtn.disabled, false);
    assert.equal(initialIframe.style.width, '768px');
    assert.equal(initialIframe.style.height, '1024px');
    assert.equal(initialIframe.style.transform, 'scale(1)');
    assert.equal(initialIframe.style.transformOrigin, 'top left');
    assert.strictEqual(
      wb.container.querySelector('#cl-preview-iframe'),
      initialIframe,
      'switching mode must not reload/replace iframe'
    );

    // Auto-fit scale calculation inside a 420x800 pane
    viewport.clientWidth = 420;
    viewport.clientHeight = 800;
    const expectedTabletScale = Math.min(1, 420 / 768, 800 / 1024);
    wb._updatePreviewViewportScale();
    assert.ok(
      Math.abs(wb.previewState.computedScale - expectedTabletScale) < 1e-6,
      'auto-fit scale should fit narrow pane'
    );
    assert.equal(initialIframe.style.width, '768px');
    assert.equal(stage.style.width, `${Math.floor(768 * expectedTabletScale * 100) / 100}px`);

    // Auto-fit floor at 0.25 for ultra-narrow container
    viewport.clientWidth = 100;
    viewport.clientHeight = 100;
    wb._updatePreviewViewportScale();
    assert.equal(wb.previewState.computedScale, 0.25);

    // Explicit zoom levels
    wb._previewSetZoom(0.5);
    assert.equal(wb.previewState.zoomMode, 0.5);
    assert.equal(wb.previewState.computedScale, 0.5);
    assert.equal(zoomSelect.value, '0.5');
    assert.equal(initialIframe.style.transform, 'scale(0.5)');
    assert.equal(stage.style.width, '384px');
    assert.equal(stage.style.height, '512px');

    wb._previewSetZoom('1.25');
    assert.equal(wb.previewState.zoomMode, 1.25);
    assert.equal(wb.previewState.computedScale, 1.25);
    assert.equal(stage.style.width, '960px');

    // Rotation swaps width & height and toggles orientation
    wb._previewRotateViewport();
    assert.equal(wb.previewState.viewportWidth, 1024);
    assert.equal(wb.previewState.viewportHeight, 768);
    assert.equal(wb.previewState.orientation, 'landscape');
    assert.equal(widthInput.value, '1024');
    assert.equal(heightInput.value, '768');

    // Custom dimension clamping (240..2560) and invalid/zero guard
    wb._previewSetCustomDimensions(100, 5000);
    assert.equal(wb.previewState.frameMode, 'custom');
    assert.ok(viewport.classList.contains('codelab-preview-viewport--custom'));
    assert.equal(wb.previewState.viewportWidth, 240);
    assert.equal(wb.previewState.viewportHeight, 2560);

    wb._previewSetCustomDimensions(0, 'abc');
    assert.equal(wb.previewState.viewportWidth, 240, 'invalid/zero inputs should be ignored');
    assert.equal(wb.previewState.viewportHeight, 2560, 'invalid/zero inputs should be ignored');

    // Mobile preset resets to 375x667 portrait
    wb._previewSetFrameMode('mobile');
    assert.equal(wb.previewState.viewportWidth, 375);
    assert.equal(wb.previewState.viewportHeight, 667);
    assert.equal(wb.previewState.orientation, 'portrait');

    // Return to desktop fluid mode
    wb._previewSetFrameMode('desktop');
    assert.equal(wb.previewState.viewportWidth, null);
    assert.equal(wb.previewState.viewportHeight, null);
    assert.equal(initialIframe.style.transform, 'none');
    assert.equal(stage.style.width, '100%');
    assert.strictEqual(
      wb.container.querySelector('#cl-preview-iframe'),
      initialIframe,
      'all viewport mutations must preserve iframe instance'
    );
  });

  await test('C4c destroy disconnects preview viewport ResizeObserver', async () => {
    let disconnected = false;
    const prevRO = globalThis.ResizeObserver;
    globalThis.ResizeObserver = class MockResizeObserver {
      constructor(cb) {
        this._cb = cb;
      }
      observe() {}
      disconnect() {
        disconnected = true;
      }
    };
    try {
      const wb = workbenchWithServer('m3-ro', 3000, '<html><head></head><body>ro</body></html>');
      await wb._openWebPreview(3000);
      assert.ok(wb._previewViewportResizeObserver, 'ResizeObserver should be attached');
      wb.destroy();
      assert.equal(disconnected, true, 'destroy() should disconnect preview ResizeObserver');
      assert.equal(wb._previewViewportResizeObserver, null);
    } finally {
      globalThis.ResizeObserver = prevRO;
    }
  });

  await test('C5 URL navigation updates preview state and re-dispatches', async () => {
    let lastUrl = '';
    const wb = new CodeLabWorkbench(makeContainer(), {
      labId: 'm3-nav',
      files: { 'index.js': '' }
    });
    wb.portTable.registerServer(3000, {
      name: 'http-server',
      fetch: (req) => {
        lastUrl = req.url;
        return new Response('<html><head></head><body>ok</body></html>', {
          headers: { 'Content-Type': 'text/html' }
        });
      }
    });
    await wb._previewGo('http://127.0.0.1:3000/status');
    assert.equal(wb.previewState.port, 3000);
    assert.equal(wb.previewState.path, '/status');
    assert.equal(lastUrl, 'http://127.0.0.1:3000/status');
  });

  await test('C6 pop-out is guarded by _previewSwReady and opens /__preview/:port/ only when ready', async () => {
    const wb = workbenchWithServer('m3-popout', 3000, '<html><head></head><body>x</body></html>');
    let opened = null;
    const prevOpen = globalThis.window.open;
    globalThis.window.open = (url) => {
      opened = url;
    };
    try {
      wb._previewSwReady = false;
      await wb._openWebPreview(3000);
      const popoutBtn = wb.container.querySelector('[data-cl-action="preview-popout"]');
      assert.ok(popoutBtn, 'pop-out button should exist');
      assert.equal(
        popoutBtn.disabled,
        true,
        'pop-out button should be disabled when SW is not ready'
      );
      assert.match(
        popoutBtn.getAttribute('title') || '',
        /service worker/i,
        'disabled tooltip explains service worker requirement'
      );
      const hint = wb.container.querySelector('#cl-preview-hint');
      assert.ok(
        hint && /service worker/i.test(hint.textContent || ''),
        'status hint explains disabled pop-out'
      );

      const blocked = wb._popoutPreview();
      assert.equal(blocked, null, '_popoutPreview returns null when SW is not ready');
      assert.equal(opened, null, 'window.open must not be called when SW is not ready');

      wb._previewSwReady = true;
      wb._updatePreviewPopoutUI();
      assert.equal(popoutBtn.disabled, false, 'pop-out button enables once SW is ready');
      const popout = wb._popoutPreview();
      assert.equal(popout, '/__preview/3000/');
      assert.equal(opened, '/__preview/3000/');
    } finally {
      globalThis.window.open = prevOpen;
    }
  });

  await test('C7 ports panel exposes a Preview action per listening port', () => {
    const wb = workbenchWithServer(
      'm3-portspanel',
      3000,
      '<html><head></head><body>x</body></html>'
    );
    wb.switchDrawerTab('ports');
    const previewBtn = wb.container.querySelector(
      '[data-cl-action="open-web-preview"][data-port="3000"]'
    );
    assert.ok(previewBtn, 'ports panel should include a Preview button');
  });

  await test('C8 external URLs open in a new tab instead of the virtual frame', async () => {
    const wb = workbenchWithServer('m3-external', 3000, '<html><head></head><body>x</body></html>');
    await wb._openWebPreview(3000);
    const opened = [];
    const prevOpen = globalThis.window.open;
    globalThis.window.open = (url, target) => {
      opened.push({ url, target });
      return {};
    };
    try {
      await wb._previewGo('https://google.com');
      await wb._previewGo('example.com/docs');
      await wb._previewGo('www.github.com');
      // Loopback navigation must NOT spawn a new tab.
      await wb._previewGo('http://127.0.0.1:3000/status');
    } finally {
      globalThis.window.open = prevOpen;
    }
    assert.equal(opened.length, 3, 'each external URL should open exactly one tab');
    assert.equal(opened[0].url, 'https://google.com');
    assert.equal(opened[0].target, '_blank');
    assert.equal(opened[1].url, 'https://example.com/docs');
    assert.equal(opened[2].url, 'https://www.github.com');
    assert.equal(
      wb.previewState.port,
      3000,
      'external navigation leaves the virtual port untouched'
    );
    assert.equal(wb.previewState.path, '/status', 'loopback navigation still loads in-frame');
  });

  await test('C9 previewApp() boots the built-in preview server for a project and opens it', async () => {
    const wb = new CodeLabWorkbench(makeContainer(), {
      labId: 'm3-preview-app',
      files: {
        'index.html':
          '<!doctype html><html><head></head><body><div id="root"></div><script type="module" src="/main.jsx"></script></body></html>',
        'main.jsx': 'import React from "react";\nconsole.log(<h1>hi</h1>);\n'
      }
    });
    assert.equal(wb.portTable.listServers().length, 0, 'nothing listening initially');
    const port = await wb.previewApp();
    assert.ok(port, 'previewApp resolves with a port');
    const servers = wb.portTable.listServers();
    assert.ok(
      servers.some((s) => Number(s.port) === Number(port)),
      'built-in preview server is listening'
    );
    assert.equal(wb.drawerTab, 'preview', 'drawer switches to the preview tab');

    const res = await wb.portTable.dispatchRequest(`http://127.0.0.1:${port}/`);
    const html = await res.text();
    assert.ok(html.includes('<script type="importmap">'), 'served HTML carries the import map');
  });

  await test('C10 previewApp() with no index.html explains how to preview instead of crashing', async () => {
    const wb = new CodeLabWorkbench(makeContainer(), {
      labId: 'm3-preview-empty',
      files: { 'demo.js': 'console.log(1);' }
    });
    const port = await wb.previewApp();
    assert.equal(port, null);
    assert.equal(wb.portTable.listServers().length, 0);
    assert.equal(wb.drawerTab, 'terminal');
    assert.ok(
      wb.terminalLogs.some((l) => /No index\.html found/.test(l.text)),
      'shows guidance'
    );
  });

  await test('C11 hardcoded CDN URLs are aliased to the project-resolved version', async () => {
    const wb = new CodeLabWorkbench(makeContainer(), {
      labId: 'm3-preview-pinned-cdn',
      files: {
        'package.json': JSON.stringify({
          dependencies: { react: '^19.0.0', 'react-dom': '^19.0.0' }
        }),
        'index.html':
          '<!doctype html><html><head></head><body>' +
          '<script type="module">' +
          'import React from "https://cdn.jsdelivr.net/npm/react@19.3.1/+esm";' +
          'import { createRoot } from "https://esm.sh/react-dom@19.3.1/client";' +
          'console.log(React, createRoot);' +
          '</script></body></html>'
      }
    });
    const port = await wb.previewApp();
    const res = await wb.portTable.dispatchRequest(`http://127.0.0.1:${port}/`);
    const html = await res.text();

    const importMapMatch = /<script type="importmap">\n([\s\S]*?)\n<\/script>/.exec(html);
    assert.ok(importMapMatch, 'served HTML carries an import map');
    const imports = JSON.parse(importMapMatch[1]).imports;

    // A pinned URL must resolve through the import map, otherwise it bypasses the
    // project's declared version and the multi-CDN fallback.
    assert.equal(
      imports['https://cdn.jsdelivr.net/npm/react@19.3.1/+esm'],
      'https://cdn.jsdelivr.net/npm/react@19.0.0/+esm',
      'pinned React URL resolves to the declared version'
    );
    assert.equal(
      imports['https://esm.sh/react-dom@19.3.1/client'],
      'https://cdn.jsdelivr.net/npm/react-dom@19.0.0/client/+esm',
      'pinned esm.sh subpath resolves to the declared version'
    );
  });

  await test('C12 without a package.json a pinned CDN URL keeps its pinned version', async () => {
    const wb = new CodeLabWorkbench(makeContainer(), {
      labId: 'm3-preview-pinned-cdn-bare',
      files: {
        'index.html':
          '<!doctype html><html><head></head><body>' +
          '<script type="module">import React from "https://cdn.jsdelivr.net/npm/react@19.3.1/+esm";</script>' +
          '</body></html>'
      }
    });
    const port = await wb.previewApp();
    const res = await wb.portTable.dispatchRequest(`http://127.0.0.1:${port}/`);
    const html = await res.text();
    const importMapMatch = /<script type="importmap">\n([\s\S]*?)\n<\/script>/.exec(html);
    const imports = JSON.parse(importMapMatch[1]).imports;
    const mapped = imports['https://cdn.jsdelivr.net/npm/react@19.3.1/+esm'];
    assert.ok(
      mapped === undefined || mapped === 'https://cdn.jsdelivr.net/npm/react@19.3.1/+esm',
      `a pinned version must not be rewritten to @latest (got ${mapped})`
    );
  });

  await test('C13 responsive dockMode defaults to split on >= 1024px and bottom on < 1024px while honoring overrides & saved prefs', async () => {
    const prevInnerWidth = globalThis.window.innerWidth;
    try {
      // Desktop container >= 1024px -> split, terminal stays active
      globalThis.window.innerWidth = 1280;
      const desktopContainer = makeContainer();
      desktopContainer.clientWidth = 1280;
      const desktopWb = new CodeLabWorkbench(desktopContainer, {
        labId: 'm3-resp-desktop',
        files: { 'index.js': '' }
      });
      assert.equal(desktopWb.previewState.dockMode, 'split', '1280px defaults to split');
      desktopWb.portTable.registerServer(3000, {
        name: 'http-server',
        fetch: () =>
          new Response('<html><body>Desktop</body></html>', {
            headers: { 'Content-Type': 'text/html' }
          })
      });
      await desktopWb._openWebPreview(3000);
      assert.equal(
        desktopWb.drawerTab,
        'terminal',
        'terminal tab remains visible when docked to split'
      );
      assert.ok(
        desktopWb.container
          .querySelector('.codelab-workspace')
          .classList.contains('has-preview-split')
      );
      const splitToggle = desktopWb.container.querySelector(
        '[data-cl-action="preview-dock-toggle"]'
      );
      assert.match(splitToggle.textContent || '', /Dock Bottom/);

      // Toggle to bottom -> updates label to Dock Right and persists saved dock preference
      desktopWb._togglePreviewDock();
      assert.equal(desktopWb.previewState.dockMode, 'bottom');
      assert.equal(desktopWb.drawerTab, 'preview');
      const bottomToggle = desktopWb.container.querySelector(
        '[data-cl-action="preview-dock-toggle"]'
      );
      assert.match(bottomToggle.textContent || '', /Dock Right/);
      desktopWb._saveState();

      // Reloading same labId on 1280px respects saved 'bottom' user preference
      const reloadedContainer = doc.createElement('div');
      reloadedContainer.clientWidth = 1280;
      const reloadedWb = new CodeLabWorkbench(reloadedContainer, {
        labId: 'm3-resp-desktop',
        files: { 'index.js': '' }
      });
      assert.equal(
        reloadedWb.previewState.dockMode,
        'bottom',
        'saved user dock preference overrides responsive default'
      );

      // Explicit options.previewDock overrides both viewport and saved preference
      const overrideContainer = makeContainer();
      overrideContainer.clientWidth = 1280;
      const overrideBottomWb = new CodeLabWorkbench(overrideContainer, {
        labId: 'm3-resp-override',
        previewDock: 'bottom',
        files: { 'index.js': '' }
      });
      assert.equal(
        overrideBottomWb.previewState.dockMode,
        'bottom',
        'explicit previewDock: bottom respected on desktop'
      );

      // Narrow viewport < 1024px -> bottom
      globalThis.window.innerWidth = 768;
      const narrowContainer = makeContainer();
      narrowContainer.clientWidth = 768;
      const narrowWb = new CodeLabWorkbench(narrowContainer, {
        labId: 'm3-resp-narrow',
        files: { 'index.js': '' }
      });
      assert.equal(narrowWb.previewState.dockMode, 'bottom', '768px defaults to bottom');

      // Explicit previewDock: split respected on narrow viewport
      const narrowSplitContainer = makeContainer();
      narrowSplitContainer.clientWidth = 768;
      const narrowSplitWb = new CodeLabWorkbench(narrowSplitContainer, {
        labId: 'm3-resp-narrow-split',
        previewDock: 'split',
        files: { 'index.js': '' }
      });
      assert.equal(
        narrowSplitWb.previewState.dockMode,
        'split',
        'explicit previewDock: split respected on 768px'
      );
    } finally {
      globalThis.window.innerWidth = prevInnerWidth;
    }
  });

  await test('C14 Auto-Reload toolbar toggle pauses 300ms reload, shows pending badge, and clears on Reload or resume', async () => {
    let fetchCount = 0;
    const wb = new CodeLabWorkbench(makeContainer(), {
      labId: 'm3-autoreload-toggle',
      files: { 'index.html': '<h1>v1</h1>' }
    });
    wb.portTable.registerServer(3000, {
      name: 'http-server',
      fetch: () => {
        fetchCount++;
        return new Response(`<html><body>render #${fetchCount}</body></html>`, {
          headers: { 'Content-Type': 'text/html' }
        });
      }
    });
    await wb._openWebPreview(3000);
    assert.equal(fetchCount, 1);

    const toggleBtn = wb.container.querySelector('[data-cl-action="preview-auto-reload-toggle"]');
    const reloadBtn = wb.container.querySelector('[data-cl-action="preview-reload"]');
    const badge = wb.container.querySelector('#cl-preview-reload-badge');
    assert.ok(toggleBtn, 'Auto-Reload toggle button should exist');
    assert.equal(toggleBtn.getAttribute('aria-pressed'), 'true');
    assert.equal(badge.hasAttribute('hidden'), true, 'pending badge hidden initially');

    // Pause Auto-Reload
    wb._togglePreviewAutoReload();
    assert.equal(wb.configuration.get('preview.autoReload'), false);
    assert.equal(toggleBtn.getAttribute('aria-pressed'), 'false');

    // Edit a file -> should NOT auto-reload after 350ms, should mark Reload button stale
    wb._notifyCodeChange('index.html', '<h1>v2</h1>');
    await new Promise((r) => setTimeout(r, 380));
    assert.equal(fetchCount, 1, 'paused Auto-Reload must suppress 300ms reload');
    assert.equal(wb.previewState.stale, true);
    assert.ok(
      reloadBtn.classList.contains('has-pending-changes'),
      'Reload button highlighted when stale'
    );
    assert.equal(badge.hasAttribute('hidden'), false, 'pending badge visible when stale');

    // Manual Reload clears pending badge and fetches latest
    await wb._previewReload();
    assert.equal(fetchCount, 2, 'manual Reload fetches fresh preview');
    assert.equal(wb.previewState.stale, false);
    assert.equal(reloadBtn.classList.contains('has-pending-changes'), false);
    assert.equal(badge.hasAttribute('hidden'), true);

    // Edit again while paused, then resume Auto-Reload -> triggers reload and clears stale
    wb._notifyCodeChange('index.html', '<h1>v3</h1>');
    assert.equal(wb.previewState.stale, true);
    wb._togglePreviewAutoReload();
    await (wb._previewLoadPromise || Promise.resolve());
    assert.equal(wb.configuration.get('preview.autoReload'), true);
    assert.equal(fetchCount, 3, 'resuming Auto-Reload with pending edits triggers reload');
    assert.equal(wb.previewState.stale, false);
  });

  console.log('\n--- Suite D: Service Worker Bridge ---');

  await test('D1 _handleServiceWorkerMessage dispatches via the port table and replies with transferable ArrayBuffer', async () => {
    const wb = workbenchWithServer(
      'm3-sw',
      3000,
      '<html><head><title>SW</title></head><body>Served via SW</body></html>'
    );
    let reply = null;
    let replyTransfer = null;
    const replyPort = {
      postMessage: (data, transfer) => {
        reply = data;
        replyTransfer = transfer;
      }
    };
    await wb._handleServiceWorkerMessage({
      data: {
        type: 'CODELAB_SW_DISPATCH',
        port: 3000,
        url: 'http://127.0.0.1:3000/',
        method: 'GET',
        headers: {}
      },
      ports: [replyPort]
    });
    await new Promise((r) => setTimeout(r, 20));
    assert.ok(reply, 'the workbench should reply on the message channel');
    assert.equal(reply.status, 200);
    assert.ok(reply.body instanceof ArrayBuffer, 'reply.body should be an ArrayBuffer');
    assert.deepEqual(
      replyTransfer,
      [reply.body],
      'replyPort.postMessage should transfer [res.body]'
    );
    const decoded = new TextDecoder('utf-8').decode(reply.body);
    assert.match(decoded, /Served via SW/);
    assert.ok(
      reply.headers &&
        /text\/html/i.test(reply.headers['content-type'] || reply.headers['Content-Type'] || ''),
      'content-type header should round-trip'
    );
  });

  await test('D2 _handleServiceWorkerMessage ignores unrelated messages', async () => {
    const wb = new CodeLabWorkbench(makeContainer(), {
      labId: 'm3-sw-ignore',
      files: { 'index.js': '' }
    });
    let replied = false;
    await wb._handleServiceWorkerMessage({
      data: { type: 'SOMETHING_ELSE' },
      ports: [
        {
          postMessage: () => {
            replied = true;
          }
        }
      ]
    });
    assert.equal(replied, false);
  });

  await test('D3 preview falls back gracefully when the port has no listener', async () => {
    const wb = new CodeLabWorkbench(makeContainer(), {
      labId: 'm3-fallback',
      files: { 'index.js': '' }
    });
    // No server registered on 3999.
    await wb._openWebPreview(3999);
    const iframe = wb.container.querySelector('#cl-preview-iframe');
    const srcdoc = iframe.getAttribute('srcdoc') || '';
    assert.match(srcdoc, /Preview unavailable/i);
  });

  // Binary fixture payloads with non-UTF-8 byte sequences (0x80..0xff) that would
  // be silently corrupted to U+FFFD if decoded as UTF-8 text.
  const PNG_BYTES = new Uint8Array([
    0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 0x00, 0x00, 0x00, 0x0d, 0xff, 0xfe, 0x80, 0xc3
  ]);
  const WOFF2_BYTES = new Uint8Array([
    0x77, 0x4f, 0x46, 0x32, 0x00, 0x01, 0x00, 0x00, 0x80, 0x90, 0xa0, 0xb0, 0xf0, 0xff, 0xfe, 0x01
  ]);
  const WASM_BYTES = new Uint8Array([
    0x00, 0x61, 0x73, 0x6d, 0x01, 0x00, 0x00, 0x00, 0x81, 0x82, 0xfe, 0xff
  ]);
  const UNTYPED_BIN_BYTES = new Uint8Array([
    0x00, 0xff, 0xfe, 0xfd, 0x80, 0x81, 0xc0, 0xc1, 0xde, 0xad, 0xbe, 0xef
  ]);

  await test('D4 binary assets (PNG, WOFF2, WASM, untyped) round-trip bit-exact from virtual and static servers', async () => {
    // 1. Virtual HTTP server via portTable (including untyped binary without Content-Type).
    const wb = new CodeLabWorkbench(makeContainer(), {
      labId: 'm3-binary-virtual',
      files: { 'index.html': '<!doctype html><html><body>hi</body></html>' }
    });
    const routes = {
      '/logo.png': { bytes: PNG_BYTES, headers: { 'Content-Type': 'image/png' } },
      '/font.woff2': { bytes: WOFF2_BYTES, headers: { 'Content-Type': 'font/woff2' } },
      '/mod.wasm': { bytes: WASM_BYTES, headers: { 'Content-Type': 'application/wasm' } },
      '/raw.bin': { bytes: UNTYPED_BIN_BYTES, headers: {} }
    };
    wb.portTable.registerServer(3200, {
      name: 'binary-virtual-server',
      fetch: (req) => {
        const u = new URL(req.url);
        const entry = routes[u.pathname];
        if (!entry) return new Response('not found', { status: 404 });
        return new Response(entry.bytes, { status: 200, headers: entry.headers });
      }
    });

    for (const [assetPath, entry] of Object.entries(routes)) {
      let reply = null;
      let transfer = null;
      await wb._handleServiceWorkerMessage({
        data: {
          type: 'CODELAB_SW_DISPATCH',
          port: 3200,
          url: `http://127.0.0.1:3200${assetPath}`,
          method: 'GET',
          headers: {}
        },
        ports: [
          {
            postMessage: (data, xfer) => {
              reply = data;
              transfer = xfer;
            }
          }
        ]
      });
      await new Promise((r) => setTimeout(r, 15));
      assert.ok(reply && reply.body instanceof ArrayBuffer, `${assetPath} returns ArrayBuffer`);
      assert.deepEqual(transfer, [reply.body], `${assetPath} transfers [res.body]`);
      assert.deepEqual(
        Array.from(new Uint8Array(reply.body)),
        Array.from(entry.bytes),
        `${assetPath} bytes match source bit-for-bit`
      );
    }

    // 2. Built-in static preview server (src/shell.ts) serving binary VFS files.
    const wbStatic = new CodeLabWorkbench(makeContainer(), {
      labId: 'm3-binary-static',
      files: { 'index.html': '<!doctype html><html><head></head><body>static</body></html>' }
    });
    wbStatic.shell.vfs.writeFileSync('/workspace/logo.png', PNG_BYTES);
    wbStatic.shell.vfs.writeFileSync('/workspace/font.woff2', WOFF2_BYTES);
    wbStatic.shell.vfs.writeFileSync('/workspace/mod.wasm', WASM_BYTES);
    const staticPort = await wbStatic.previewApp();
    assert.ok(staticPort, 'static preview server should start');

    for (const [assetPath, expectedBytes] of [
      ['/logo.png', PNG_BYTES],
      ['/font.woff2', WOFF2_BYTES],
      ['/mod.wasm', WASM_BYTES]
    ]) {
      const dispatched = await wbStatic._dispatchPreviewRequest({
        port: staticPort,
        url: `http://127.0.0.1:${staticPort}${assetPath}`,
        method: 'GET'
      });
      assert.equal(dispatched.status, 200, `static ${assetPath} returns 200`);
      assert.ok(dispatched.body instanceof ArrayBuffer, `static ${assetPath} returns ArrayBuffer`);
      assert.deepEqual(
        Array.from(new Uint8Array(dispatched.body)),
        Array.from(expectedBytes),
        `static ${assetPath} bytes match source bit-for-bit`
      );
    }
    wb.destroy();
    wbStatic.destroy();
  });

  await test('D5 codelab:preview-fetch preserves binary, empty ArrayBuffer, and null bodies with postMessage transfer list', async () => {
    const wb = new CodeLabWorkbench(makeContainer(), {
      labId: 'm3-preview-fetch-bin',
      files: { 'index.html': '<html><body>fetch</body></html>' }
    });
    wb.portTable.registerServer(3201, {
      name: 'fetch-bridge-server',
      fetch: (req) => {
        const u = new URL(req.url);
        if (u.pathname === '/wasm') {
          return new Response(WASM_BYTES, { headers: { 'Content-Type': 'application/wasm' } });
        }
        if (u.pathname === '/empty') {
          return new Response(new Uint8Array(0), {
            headers: { 'Content-Type': 'application/octet-stream' }
          });
        }
        if (u.pathname === '/nocontent') {
          return new Response(null, { status: 204, statusText: 'No Content' });
        }
        if (u.pathname === '/notmodified') {
          return new Response(null, { status: 304, statusText: 'Not Modified' });
        }
        return new Response('<html><body>ok</body></html>', {
          headers: { 'Content-Type': 'text/html' }
        });
      }
    });

    const listeners = [];
    const prevAdd = globalThis.window.addEventListener;
    globalThis.window.addEventListener = (type, handler) => {
      if (type === 'message') listeners.push(handler);
    };
    try {
      await wb._openWebPreview(3201);
      const iframe = wb.container.querySelector('#cl-preview-iframe');
      const posted = [];
      const fakeIframeWin = {
        marker: 'fetch-bin-frame',
        postMessage: (msg, origin, transfer) => {
          posted.push({ msg, origin, transfer });
        }
      };
      iframe.contentWindow = fakeIframeWin;
      const listener = listeners[0];
      assert.ok(listener, 'preview message listener should be installed');

      const sendFetch = async (reqId, reqPath) => {
        const before = posted.length;
        listener({
          source: fakeIframeWin,
          data: { type: 'codelab:preview-fetch', reqId, port: 3201, path: reqPath, method: 'GET' }
        });
        for (let i = 0; i < 40 && posted.length === before; i++) {
          await new Promise((r) => setTimeout(r, 5));
        }
        return posted[posted.length - 1];
      };

      const wasmRes = await sendFetch('r-wasm', '/wasm');
      assert.equal(wasmRes.msg.type, 'codelab:preview-fetch-res');
      assert.ok(wasmRes.msg.body instanceof ArrayBuffer);
      assert.deepEqual(wasmRes.transfer, [wasmRes.msg.body]);
      assert.deepEqual(Array.from(new Uint8Array(wasmRes.msg.body)), Array.from(WASM_BYTES));

      const emptyRes = await sendFetch('r-empty', '/empty');
      assert.ok(
        emptyRes.msg.body instanceof ArrayBuffer,
        'empty ArrayBuffer must be preserved instead of falling back to empty string'
      );
      assert.equal(emptyRes.msg.body.byteLength, 0);
      assert.deepEqual(emptyRes.transfer, [emptyRes.msg.body]);

      const noContentRes = await sendFetch('r-204', '/nocontent');
      assert.equal(noContentRes.msg.status, 204);
      assert.equal(noContentRes.msg.body, null);
      assert.equal(noContentRes.transfer, undefined, 'null body must not pass a transfer list');

      const notModRes = await sendFetch('r-304', '/notmodified');
      assert.equal(notModRes.msg.status, 304);
      assert.equal(notModRes.msg.body, null);
      assert.equal(notModRes.transfer, undefined, 'null body must not pass a transfer list');
    } finally {
      globalThis.window.addEventListener = prevAdd;
      wb.destroy();
    }
  });

  await test('D6 iframe codelab:preview-fetch-res shim preserves ArrayBuffer/Uint8Array, null-body statuses, and fallback Response methods', async () => {
    const vm = require('node:vm');
    const wb = new CodeLabWorkbench(makeContainer(), {
      labId: 'm3-shim-test',
      files: { 'index.html': '<html><head></head><body>x</body></html>' }
    });
    const injected = wb._injectPreviewCsp('<html><head></head><body>x</body></html>', 3202);
    const match = /<script data-codelab-preview-shims>([\s\S]*?)<\/script>/.exec(injected);
    assert.ok(match, 'preview shim script should be injected');
    const shimCode = match[1];

    function bootShim({ ResponseCtor = Response } = {}) {
      const msgListeners = [];
      let lastPosted = null;
      const win = {
        location: { origin: 'null', protocol: 'about:', href: 'about:srcdoc', pathname: '/' },
        addEventListener: (type, fn) => {
          if (type === 'message') msgListeners.push(fn);
        },
        fetch: () => Promise.reject(new Error('origFetch should not be called')),
        history: { pushState: () => {}, replaceState: () => {} },
        parent: null
      };
      const parentWin = {
        postMessage: (msg) => {
          lastPosted = msg;
        }
      };
      win.parent = parentWin;
      const context = {
        window: win,
        parent: parentWin,
        document: {
          addEventListener: () => {},
          createElement: () => ({}),
          head: null
        },
        URL,
        Response: ResponseCtor,
        Headers,
        TextDecoder,
        TextEncoder,
        ArrayBuffer,
        Uint8Array,
        Promise,
        Map,
        Set,
        TypeError,
        setTimeout,
        clearTimeout,
        console
      };
      vm.createContext(context);
      vm.runInContext(shimCode, context);
      return {
        fetch: win.fetch,
        respond: (payload) => {
          for (const fn of msgListeners) {
            fn({
              data: { type: 'codelab:preview-fetch-res', reqId: lastPosted.reqId, ...payload }
            });
          }
        }
      };
    }

    // 1. Standard Response path: ArrayBuffer, Uint8Array, and 204/304 null bodies.
    const standard = bootShim();
    const pBin = standard.fetch('http://127.0.0.1:3202/logo.png');
    standard.respond({
      status: 200,
      statusText: 'OK',
      headers: { 'content-type': 'image/png' },
      body: PNG_BYTES.slice().buffer
    });
    const resBin = await pBin;
    assert.deepEqual(
      Array.from(new Uint8Array(await resBin.clone().arrayBuffer())),
      Array.from(PNG_BYTES),
      'response.arrayBuffer() returns bit-exact bytes'
    );
    const blobBytes = new Uint8Array(await (await resBin.blob()).arrayBuffer());
    assert.deepEqual(
      Array.from(blobBytes),
      Array.from(PNG_BYTES),
      'response.blob() returns bit-exact bytes'
    );

    const pView = standard.fetch('http://127.0.0.1:3202/raw.bin');
    standard.respond({
      status: 200,
      statusText: 'OK',
      headers: {},
      body: UNTYPED_BIN_BYTES
    });
    const resView = await pView;
    assert.deepEqual(
      Array.from(new Uint8Array(await resView.arrayBuffer())),
      Array.from(UNTYPED_BIN_BYTES),
      'Uint8Array (ArrayBuffer.isView) payload is passed directly without String() coercion'
    );

    const p204 = standard.fetch('http://127.0.0.1:3202/empty');
    standard.respond({ status: 204, statusText: 'No Content', headers: {}, body: null });
    const res204 = await p204;
    assert.equal(res204.status, 204);
    assert.equal((await res204.arrayBuffer()).byteLength, 0);

    // 2. Fallback response object path when Response constructor throws.
    const fallback = bootShim({
      ResponseCtor: function BrokenResponse() {
        throw new Error('Response unavailable');
      }
    });
    const jsonBuf = new TextEncoder().encode('{"ok":true,"n":42}').buffer;
    const pFallback = fallback.fetch('http://127.0.0.1:3202/api');
    fallback.respond({
      status: 200,
      statusText: 'OK',
      headers: { 'content-type': 'application/json' },
      body: jsonBuf
    });
    const resFallback = await pFallback;
    assert.equal(resFallback.ok, true);
    assert.equal(resFallback.status, 200);
    assert.equal(await resFallback.text(), '{"ok":true,"n":42}');
    const parsedJson = await resFallback.json();
    assert.equal(parsedJson.ok, true);
    assert.equal(parsedJson.n, 42);
    assert.deepEqual(
      Array.from(new Uint8Array(await resFallback.arrayBuffer())),
      Array.from(new Uint8Array(jsonBuf))
    );
    wb.destroy();
  });

  await test('D7 srcdoc fallback decodes UTF-8 text/HTML ArrayBuffers and shows safe binary notice for binary assets', async () => {
    const wb = new CodeLabWorkbench(makeContainer(), {
      labId: 'm3-srcdoc-binary',
      files: { 'index.js': '' }
    });
    wb.portTable.registerServer(3203, {
      name: 'srcdoc-binary-server',
      fetch: (req) => {
        const u = new URL(req.url);
        if (u.pathname === '/logo.png') {
          return new Response(PNG_BYTES, { headers: { 'Content-Type': 'image/png' } });
        }
        if (u.pathname === '/data.json') {
          return new Response('{"greeting":"héllo"}', {
            headers: { 'Content-Type': 'application/json; charset=utf-8' }
          });
        }
        return new Response(
          '<!doctype html><html><head></head><body><h1>UTF-8 café</h1></body></html>',
          {
            headers: { 'Content-Type': 'text/html; charset=utf-8' }
          }
        );
      }
    });

    await wb._openWebPreview(3203, '/');
    let srcdoc = wb.container.querySelector('#cl-preview-iframe').getAttribute('srcdoc') || '';
    assert.match(srcdoc, /UTF-8 café/);
    assert.match(srcdoc, /<base href="\/__preview\/3203\/">/);

    const stripShims = (html) =>
      html.replace(/<script data-codelab-preview-shims>[\s\S]*?<\/script>/g, '');

    await wb._previewGo('http://127.0.0.1:3203/data.json');
    srcdoc = wb.container.querySelector('#cl-preview-iframe').getAttribute('srcdoc') || '';
    assert.match(srcdoc, /héllo/);
    assert.ok(!stripShims(srcdoc).includes('[object ArrayBuffer]'));

    await wb._previewGo('http://127.0.0.1:3203/logo.png');
    srcdoc = wb.container.querySelector('#cl-preview-iframe').getAttribute('srcdoc') || '';
    assert.ok(
      !stripShims(srcdoc).includes('[object ArrayBuffer]'),
      'must never render [object ArrayBuffer]'
    );
    assert.match(srcdoc, /Binary asset \(image\/png, 16 bytes\)/);
    assert.match(srcdoc, /http-equiv="Content-Security-Policy"/);
    wb.destroy();
  });

  await test('D8 _dispatchPreviewRequest returns null body for 204, 205, and 304 status codes', async () => {
    const wb = new CodeLabWorkbench(makeContainer(), {
      labId: 'm3-null-body-statuses',
      files: { 'index.js': '' }
    });
    wb.portTable.registerServer(3204, {
      name: 'null-body-server',
      fetch: (req) => {
        const code = Number(new URL(req.url).pathname.slice(1)) || 204;
        return new Response(null, { status: code });
      }
    });
    for (const status of [204, 205, 304]) {
      const dispatched = await wb._dispatchPreviewRequest({
        port: 3204,
        url: `http://127.0.0.1:3204/${status}`,
        method: 'GET'
      });
      assert.equal(dispatched.status, status);
      assert.equal(dispatched.body, null, `status ${status} must return null body`);
    }
    wb.destroy();
  });

  console.log('\n════════════════════════════════════════════════════════════════════════════');
  console.log(`M3 Web Preview Suite Complete: ${passed} passed, ${failed} failed`);
  console.log('════════════════════════════════════════════════════════════════════════════\n');

  if (failures.length) {
    console.log('FAILURES:');
    for (const f of failures) {
      console.log(`- ${f.name}: ${f.err && f.err.message ? f.err.message : f.err}`);
    }
  }

  // The suite leaves a virtual server registration behind. Node exits anyway,
  // but Bun keeps the event loop alive, so the runner would hang after a green
  // run. Exit explicitly once the summary is written.
  process.exit(failed > 0 ? 1 : 0);
}

runSuite().catch((err) => {
  console.error('Fatal test error:', err);
  process.exit(1);
});
