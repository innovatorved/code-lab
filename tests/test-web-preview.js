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

  await test('D1 _handleServiceWorkerMessage dispatches via the port table and replies', async () => {
    const wb = workbenchWithServer(
      'm3-sw',
      3000,
      '<html><head><title>SW</title></head><body>Served via SW</body></html>'
    );
    let reply = null;
    const replyPort = {
      postMessage: (data) => {
        reply = data;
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
    assert.match(reply.body, /Served via SW/);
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
