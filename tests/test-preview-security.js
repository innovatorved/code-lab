#!/usr/bin/env node
'use strict';

/**
 * Web Preview hardening regression suite.
 *
 * Covers the P0-3 / N-01 contract:
 *   - Previews are sandboxed WITHOUT `allow-same-origin` (opaque origin), so
 *     preview code cannot reach host DOM or host storage.
 *   - Every preview document (iframe srcdoc fallback) carries the shared CSP,
 *     which names the host origin literally because `'self'` matches nothing in
 *     an opaque-origin document.
 *   - `previewCsp` selects strict/balanced/custom and is surfaced in the toolbar.
 *   - CSP violations from the preview are reported to the host and shown to the
 *     user; the host can subscribe via `on('preview-violation')`.
 *   - `previewOrigin` is validated, and *ignored with a warning* until the relay
 *     ships (a 503 would otherwise look like a broken preview).
 *
 * Service-worker responses are covered in tests/test-preview-sw.js.
 */

const assert = require('node:assert/strict');
const { doc, localStorageStore } = require('./helpers/mock-dom.js');
const { defineGlobal } = require('./helpers/globals.js');
const { CodeLabWorkbench } = require('./helpers/load').workbench;

const HOST_ORIGIN = 'https://host.example';

function makeContainer() {
  localStorageStore.clear();
  const container = doc.createElement('div');
  container.setAttribute('id', 'preview-security-root');
  return container;
}

function makeWorkbench(options = {}) {
  const wb = new CodeLabWorkbench(makeContainer(), {
    labId: `preview-sec-${Math.random().toString(36).slice(2)}`,
    files: { 'index.js': '' },
    ...options
  });
  return wb;
}

function withServer(wb, port = 3000) {
  wb.portTable.registerServer(port, {
    name: 'http-server',
    pid: 7,
    fetch: () =>
      new Response(
        '<!doctype html><html><head><title>App</title></head><body>Hello Preview</body></html>',
        { headers: { 'Content-Type': 'text/html; charset=utf-8' } }
      )
  });
  return wb;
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
  console.log('   P0-3: Web Preview Hardening (CSP, previewOrigin, sandbox)');
  console.log('════════════════════════════════════════════════════════════════════════════\n');

  console.log('--- previewOrigin plumbing ---');

  await test('P1 default preview URL stays on the host origin', () => {
    const wb = makeWorkbench();
    assert.equal(wb.previewOrigin, null);
    assert.equal(wb._previewFrameUrl(3000, '/'), '/__preview/3000/');
    assert.equal(wb._previewFrameUrl(4100, '/app?x=1'), '/__preview/4100/app?x=1');
  });

  await test('P2 previewOrigin is normalized but not used until the relay ships', () => {
    const wb = makeWorkbench({ previewOrigin: 'https://preview.example.com/some/path' });
    assert.equal(wb.previewOrigin, 'https://preview.example.com');
    // Cross-origin previews need a relay page + worker on that origin. Pointing
    // the iframe at it today yields a 503, which looks like a product bug.
    assert.equal(wb._previewFrameUrl(3000, '/app?x=1'), '/__preview/3000/app?x=1');
  });

  await test('P3 invalid previewOrigin is rejected without crashing', () => {
    const warnings = [];
    const prevWarn = console.warn;
    console.warn = (...args) => warnings.push(args.join(' '));
    try {
      for (const bad of ['javascript:alert(1)', 'ftp://preview.example.com', 'not a url', '']) {
        const wb = makeWorkbench({ previewOrigin: bad });
        assert.equal(wb.previewOrigin, null, `previewOrigin ${bad} must be rejected`);
        assert.equal(wb._previewFrameUrl(3000, '/'), '/__preview/3000/');
      }
    } finally {
      console.warn = prevWarn;
    }
    assert.ok(
      warnings.some((w) => w.includes('previewOrigin')),
      'invalid values should warn'
    );
  });

  await test('P4 the default preview does not warn: the sandbox already isolates it', async () => {
    const warnings = [];
    const prevWarn = console.warn;
    console.warn = (...args) => warnings.push(args.join(' '));
    try {
      const wb = withServer(makeWorkbench());
      await wb._openWebPreview(3000);
      await wb._openWebPreview(3000);
    } finally {
      console.warn = prevWarn;
    }
    assert.deepEqual(warnings, [], `unexpected warnings: ${warnings.join(' | ')}`);
  });

  await test('P5 an unusable previewOrigin warns exactly once per workbench', async () => {
    const warnings = [];
    const prevWarn = console.warn;
    console.warn = (...args) => warnings.push(args.join(' '));
    try {
      const wb = withServer(makeWorkbench({ previewOrigin: 'https://preview.example.com' }));
      await wb._openWebPreview(3000);
      await wb._openWebPreview(3000);
      assert.equal(wb._previewFrameUrl(3000, '/'), '/__preview/3000/');
    } finally {
      console.warn = prevWarn;
    }
    const ignored = warnings.filter((w) => w.includes('previewOrigin') && w.includes('ignored'));
    assert.equal(
      ignored.length,
      1,
      `expected one warning, got ${ignored.length}: ${warnings.join(' | ')}`
    );
  });

  console.log('\n--- iframe hardening ---');

  await test('P6 preview iframe is sandboxed and denies powerful features', async () => {
    const wb = withServer(makeWorkbench());
    await wb._openWebPreview(3000);
    const iframe = wb.container.querySelector('#cl-preview-iframe');
    assert.ok(iframe, 'preview iframe must exist');

    const sandbox = iframe.getAttribute('sandbox') || '';
    for (const token of ['allow-scripts', 'allow-forms', 'allow-modals']) {
      assert.ok(sandbox.includes(token), `sandbox must include ${token}`);
    }
    // `allow-scripts` + `allow-same-origin` lets a preview remove its own sandbox
    // and reach `parent.document` / host localStorage. Never ship both.
    assert.ok(
      !sandbox.includes('allow-same-origin'),
      'sandbox must NOT include allow-same-origin (preview isolation depends on an opaque origin)'
    );

    const allow = iframe.getAttribute('allow') || '';
    for (const feature of ['camera', 'microphone', 'geolocation', 'payment', 'usb']) {
      assert.ok(allow.includes(feature), `permissions policy must mention ${feature}`);
    }

    // Root-relative sub-resources are attributed to their preview by the service
    // worker via the request referrer, which needs a non-empty referrer.
    assert.equal(iframe.getAttribute('referrerpolicy'), 'no-referrer-when-downgrade');
  });

  await test('P7 srcdoc fallback injects the shared CSP, <base> and storage shims', async () => {
    const restoreLocation = defineGlobal('location', { origin: HOST_ORIGIN });
    let srcdoc;
    try {
      const wb = withServer(makeWorkbench());
      await wb._openWebPreview(3000);
      const iframe = wb.container.querySelector('#cl-preview-iframe');
      srcdoc = iframe.getAttribute('srcdoc') || '';
    } finally {
      restoreLocation();
    }

    assert.match(srcdoc, /http-equiv="Content-Security-Policy"/);
    // `'self'` matches nothing inside an opaque-origin (sandboxed) document, so
    // the host origin must appear literally or the app's own assets are blocked.
    assert.match(srcdoc, new RegExp(`default-src ${HOST_ORIGIN} data: blob:`));
    assert.ok(!/script-src 'self'/.test(srcdoc), "script-src must not rely on 'self'");
    assert.match(srcdoc, /object-src 'none'/);
    assert.match(srcdoc, /frame-ancestors 'self'/);
    assert.match(srcdoc, /<base href="\/__preview\/3000\/">/);
    assert.match(srcdoc, /Hello Preview/);
    assert.match(srcdoc, /data-codelab-preview-shims/);
    assert.equal((srcdoc.match(/Content-Security-Policy/g) || []).length, 1);
    assert.equal((srcdoc.match(/<base\b/g) || []).length, 1);
    assert.equal((srcdoc.match(/data-codelab-preview-shims/g) || []).length, 1);
  });

  await test('P8 workbench CSP meta is always injected alongside an existing page CSP meta', () => {
    const wb = makeWorkbench();
    const html =
      '<!doctype html><html><head><meta http-equiv="Content-Security-Policy" content="default-src \'none\'"></head><body>x</body></html>';
    const out = wb._injectPreviewCsp(html, 3000);
    assert.equal((out.match(/http-equiv="Content-Security-Policy"/g) || []).length, 2);
    assert.match(out, /data-codelab-http-policy=/);
    assert.match(out, /default-src 'none'/);
  });

  await test('P9 CSP is still injected when the document has no <head>', () => {
    const wb = makeWorkbench();
    const out = wb._injectPreviewCsp('<body>bare</body>', 3000);
    assert.match(out, /Content-Security-Policy/);
    assert.match(out, /<base href="\/__preview\/3000\/">/);
  });

  await test('P10 pop-out stays same-origin until the relay ships', async () => {
    const wb = withServer(makeWorkbench({ previewOrigin: 'https://preview.example.com' }));
    let opened = null;
    const prevOpen = globalThis.window.open;
    globalThis.window.open = (url) => {
      opened = url;
    };
    try {
      wb._previewSwReady = true;
      await wb._openWebPreview(3000);
      const popout = wb._popoutPreview();
      assert.equal(popout, '/__preview/3000/');
      assert.equal(opened, '/__preview/3000/');
    } finally {
      globalThis.window.open = prevOpen;
    }
  });

  console.log('\n--- previewCsp option ---');

  await test('P11 balanced (default) allows the import-map CDNs; strict blocks them', async () => {
    const balanced = withServer(makeWorkbench());
    const balancedPolicy = balanced._previewPolicy();
    assert.match(balancedPolicy, /https:\/\/cdn\.jsdelivr\.net/);
    assert.match(balancedPolicy, /https:\/\/esm\.sh/);
    assert.deepEqual(balanced._previewNetworkHosts().sort(), [
      'cdn.jsdelivr.net',
      'esm.sh',
      'fonts.googleapis.com',
      'fonts.gstatic.com'
    ]);

    const strict = withServer(makeWorkbench({ previewCsp: 'strict' }));
    assert.equal(strict.previewCsp.mode, 'strict');
    assert.ok(!strict._previewPolicy().includes('jsdelivr'), 'strict must not allow jsDelivr');
    assert.deepEqual(strict._previewNetworkHosts(), []);
  });

  await test('P12 custom previewCsp extends the strict baseline with named hosts', async () => {
    const wb = withServer(
      makeWorkbench({
        previewCsp: {
          mode: 'custom',
          connectSrc: ['https://api.example.com'],
          imgSrc: ['https://images.example.com']
        }
      })
    );
    const policy = wb._previewPolicy();
    assert.match(policy, /connect-src[^;]*https:\/\/api\.example\.com/);
    assert.match(policy, /img-src[^;]*https:\/\/images\.example\.com/);
    assert.ok(!policy.includes('jsdelivr'), 'custom must not inherit the balanced preset');
    assert.deepEqual(wb._previewNetworkHosts().sort(), ['api.example.com', 'images.example.com']);
  });

  await test('P13 a CSP violation updates the toolbar chip and emits preview-violation', async () => {
    const wb = withServer(makeWorkbench());
    const events = [];
    wb.on('preview-violation', (detail) => events.push(detail));

    const toasts = [];
    const prevToast = wb._showToast;
    wb._showToast = (message, kind) => {
      toasts.push({ message, kind });
    };
    const listeners = [];
    const prevAdd = globalThis.window.addEventListener;
    globalThis.window.addEventListener = (type, handler) => {
      if (type === 'message') listeners.push(handler);
    };
    try {
      await wb._openWebPreview(3000);
      await wb._openWebPreview(3000);
      assert.equal(listeners.length, 1, 'exactly one message listener per workbench');

      const iframe = wb.container.querySelector('#cl-preview-iframe');
      iframe.contentWindow = { marker: 'preview-frame' };
      const handler = listeners[0];

      // Forged message from another window must be ignored.
      handler({
        source: { marker: 'attacker' },
        data: {
          type: 'codelab:preview-violation',
          directive: 'script-src-elem',
          blockedURI: 'https://evil.example/x.js'
        }
      });
      assert.equal(events.length, 0, 'messages from other windows must be ignored');

      handler({
        source: iframe.contentWindow,
        data: {
          type: 'codelab:preview-violation',
          directive: 'script-src-elem',
          blockedURI: 'https://evil.example/x.js'
        }
      });
      assert.equal(events.length, 1);
      assert.equal(events[0].directive, 'script-src-elem');
      assert.equal(events[0].blockedURI, 'https://evil.example/x.js');
      assert.equal(wb.previewState.violations.length, 1);
      assert.equal(toasts.length, 1);
      assert.match(toasts[0].message, /Blocked by Content-Security-Policy: evil\.example\/x\.js/);

      const chip = wb.container.querySelector('#cl-preview-csp-status');
      assert.ok(chip, 'CSP status chip must exist in the preview toolbar');
      assert.equal(chip.hidden, false);
      assert.match(chip.textContent, /evil\.example/);

      // Duplicates do not spam the user or the host.
      handler({
        source: iframe.contentWindow,
        data: {
          type: 'codelab:preview-violation',
          directive: 'script-src-elem',
          blockedURI: 'https://evil.example/x.js'
        }
      });
      assert.equal(events.length, 1);
      assert.equal(toasts.length, 1);
    } finally {
      globalThis.window.addEventListener = prevAdd;
      wb._showToast = prevToast;
      wb.destroy();
    }
  });

  await test('P14 destroy() removes the preview message listener', async () => {
    const wb = withServer(makeWorkbench());
    const removed = [];
    const prevAdd = globalThis.window.addEventListener;
    const prevRemove = globalThis.window.removeEventListener;
    globalThis.window.addEventListener = () => {};
    globalThis.window.removeEventListener = (type, handler) => removed.push({ type, handler });
    try {
      await wb._openWebPreview(3000);
      const handler = wb._previewViolationHandler;
      assert.ok(handler, 'listener must be installed');
      wb.destroy();
      const messageRemovals = removed.filter((r) => r.type === 'message');
      assert.equal(messageRemovals.length, 1);
      assert.equal(messageRemovals[0].handler, handler);
      assert.equal(wb._previewViolationHandler, null);
    } finally {
      globalThis.window.addEventListener = prevAdd;
      globalThis.window.removeEventListener = prevRemove;
    }
  });

  console.log('\n--- preview-navigate loopback restriction ---');

  await test('P15 codelab:preview-navigate allows valid loopback targets without calling window.open', async () => {
    const wb = withServer(makeWorkbench());
    const listeners = [];
    const opened = [];
    const prevAdd = globalThis.window.addEventListener;
    const prevOpen = globalThis.window.open;
    globalThis.window.addEventListener = (type, handler) => {
      if (type === 'message') listeners.push(handler);
    };
    globalThis.window.open = (...args) => {
      opened.push(args);
      return {};
    };
    try {
      await wb._openWebPreview(3000);
      const iframe = wb.container.querySelector('#cl-preview-iframe');
      iframe.contentWindow = { marker: 'preview-frame' };
      const handler = listeners[0];
      assert.ok(handler, 'preview message handler must be installed');

      handler({
        source: iframe.contentWindow,
        origin: 'null',
        data: { type: 'codelab:preview-navigate', port: 3000, path: '/ok' }
      });
      assert.equal(wb.previewState.port, 3000);
      assert.equal(wb.previewState.path, '/ok');

      handler({
        source: iframe.contentWindow,
        origin: 'null',
        data: { type: 'codelab:preview-navigate', path: '/about?tab=1#top' }
      });
      assert.equal(wb.previewState.port, 3000);
      assert.equal(wb.previewState.path, '/about?tab=1#top');

      handler({
        source: iframe.contentWindow,
        origin: 'null',
        data: { type: 'codelab:preview-navigate', href: 'http://127.0.0.1:3000/loopback' }
      });
      assert.equal(wb.previewState.port, 3000);
      assert.equal(wb.previewState.path, '/loopback');

      assert.equal(opened.length, 0, 'loopback navigation must never call window.open');
    } finally {
      globalThis.window.addEventListener = prevAdd;
      globalThis.window.open = prevOpen;
      wb.destroy();
    }
  });

  await test('P16 codelab:preview-navigate drops external, bare-domain, protocol-relative, and userinfo payloads', async () => {
    const wb = withServer(makeWorkbench());
    const listeners = [];
    const opened = [];
    const prevAdd = globalThis.window.addEventListener;
    const prevOpen = globalThis.window.open;
    globalThis.window.addEventListener = (type, handler) => {
      if (type === 'message') listeners.push(handler);
    };
    globalThis.window.open = (...args) => {
      opened.push(args);
      return {};
    };
    try {
      await wb._openWebPreview(3000, '/initial');
      const iframe = wb.container.querySelector('#cl-preview-iframe');
      iframe.contentWindow = { marker: 'preview-frame' };
      const handler = listeners[0];

      const maliciousPayloads = [
        { type: 'codelab:preview-navigate', href: 'https://example.invalid/marker' },
        {
          type: 'codelab:preview-navigate',
          href: 'http://127.0.0.1:3000@example.invalid/userinfo'
        },
        { type: 'codelab:preview-navigate', href: '//example.invalid/protocol-relative' },
        { type: 'codelab:preview-navigate', href: '/\\example.invalid/backslash-relative' },
        { type: 'codelab:preview-navigate', href: 'javascript:alert(1)' },
        { type: 'codelab:preview-navigate', href: 'data:text/html,<script>alert(1)</script>' },
        { type: 'codelab:preview-navigate', path: 'example.invalid/bare-marker' },
        { type: 'codelab:preview-navigate', path: '//example.invalid/x' },
        { type: 'codelab:preview-navigate', path: '/\\example.invalid/x' },
        { type: 'codelab:preview-navigate', port: '3000@example.invalid', path: '/port-marker' },
        { type: 'codelab:preview-navigate', port: 0, path: '/zero-port' },
        { type: 'codelab:preview-navigate', port: 65536, path: '/overflow-port' },
        { type: 'codelab:preview-navigate', port: -1, path: '/negative-port' }
      ];

      for (const data of maliciousPayloads) {
        handler({ source: iframe.contentWindow, origin: 'null', data });
      }

      assert.equal(
        opened.length,
        0,
        'untrusted preview-navigate payloads must never call window.open'
      );
      assert.equal(
        wb.previewState.port,
        3000,
        'rejected payloads must not mutate previewState.port'
      );
      assert.equal(
        wb.previewState.path,
        '/initial',
        'rejected payloads must not mutate previewState.path'
      );

      // Valid loopback target still works after rejected messages.
      handler({
        source: iframe.contentWindow,
        origin: 'null',
        data: { type: 'codelab:preview-navigate', port: 3000, path: '/ok' }
      });
      assert.equal(wb.previewState.path, '/ok');
      assert.equal(opened.length, 0);
    } finally {
      globalThis.window.addEventListener = prevAdd;
      globalThis.window.open = prevOpen;
      wb.destroy();
    }
  });

  await test('P17 user-initiated _previewGo opens external URLs with noopener,noreferrer and respects allowExternal', async () => {
    const wb = withServer(makeWorkbench());
    const opened = [];
    const prevOpen = globalThis.window.open;
    globalThis.window.open = (url, target, features) => {
      opened.push({ url, target, features });
      return {};
    };
    try {
      await wb._openWebPreview(3000, '/start');

      // Guarded call must not open external URLs.
      await wb._previewGo('https://example.invalid/blocked', { allowExternal: false });
      await wb._previewGo('example.invalid/bare', { allowExternal: false });
      assert.equal(opened.length, 0, 'allowExternal: false must block window.open');
      assert.equal(wb.previewState.path, '/start');

      // User-initiated call (default allowExternal: true) opens with noopener,noreferrer.
      await wb._previewGo('https://example.com/docs');
      assert.equal(opened.length, 1);
      assert.equal(opened[0].url, 'https://example.com/docs');
      assert.equal(opened[0].target, '_blank');
      assert.equal(opened[0].features, 'noopener,noreferrer');
    } finally {
      globalThis.window.open = prevOpen;
      wb.destroy();
    }
  });

  console.log('\n--- Network panel method class allowlist & attribute escaping ---');

  await test('P18 codelab:preview-fetch with crafted method cannot inject attributes into Network panel badges', async () => {
    const wb = withServer(makeWorkbench());
    const listeners = [];
    const prevAdd = globalThis.window.addEventListener;
    globalThis.window.addEventListener = (type, handler) => {
      if (type === 'message') listeners.push(handler);
    };
    try {
      await wb._openWebPreview(3000);
      wb.lastHttpTrace = [];
      const iframe = wb.container.querySelector('#cl-preview-iframe');
      const fakeIframeWindow = { marker: 'preview-frame', postMessage() {} };
      iframe.contentWindow = fakeIframeWindow;
      const listener = listeners[0];
      assert.ok(listener, 'preview message listener must be installed');

      const markerMethod = 'GET" data-injected-marker="codelab-test';
      listener({
        type: 'message',
        source: fakeIframeWindow,
        data: {
          type: 'codelab:preview-fetch',
          reqId: 'verify-req-1',
          port: 3000,
          path: '/api/verify',
          method: markerMethod
        }
      });

      // Wait for async _dispatchPreviewRequest to record the trace in lastHttpTrace.
      for (let i = 0; i < 20 && wb.lastHttpTrace.length === 0; i++) {
        await new Promise((resolve) => setTimeout(resolve, 5));
      }
      assert.equal(wb.lastHttpTrace.length, 1, 'expected one recorded HTTP trace');

      // Select the recorded trace so both the table row and the detail header render badges.
      wb.networkFilter.selectedTraceId = wb.lastHttpTrace[0].id;
      const panelEl = doc.createElement('div');
      wb._renderNetworkPanel(panelEl);

      const badgesAfterRender = panelEl.querySelectorAll('.codelab-method-badge');
      assert.equal(badgesAfterRender.length, 2, 'expected row and detail header method badges');
      const injectedAfterRender = badgesAfterRender.filter(
        (el) => el.getAttribute('data-injected-marker') !== null
      );
      assert.equal(
        injectedAfterRender.length,
        0,
        'no badge may receive an injected attribute after _renderNetworkPanel'
      );
      for (const badge of badgesAfterRender) {
        assert.ok(
          badge.classList.contains('codelab-method-other'),
          `expected codelab-method-other, got ${badge.className}`
        );
        assert.ok(
          !badge.classList.contains('codelab-method-get'),
          `must not keep codelab-method-get for crafted method`
        );
      }

      wb._updateNetworkRowsInPlace(panelEl);
      const badgesAfterInPlace = panelEl.querySelectorAll('.codelab-method-badge');
      assert.equal(
        badgesAfterInPlace.length,
        2,
        'expected row and detail header method badges after in-place update'
      );
      const injectedAfterInPlace = badgesAfterInPlace.filter(
        (el) => el.getAttribute('data-injected-marker') !== null
      );
      assert.equal(
        injectedAfterInPlace.length,
        0,
        'no badge may receive an injected attribute after _updateNetworkRowsInPlace'
      );
      for (const badge of badgesAfterInPlace) {
        assert.ok(
          badge.classList.contains('codelab-method-other'),
          `expected codelab-method-other after in-place update, got ${badge.className}`
        );
      }
    } finally {
      globalThis.window.addEventListener = prevAdd;
      wb.destroy();
    }
  });

  await test('P19 Network panel allowlists standard method classes, falls back for custom/empty methods, and escapes detail fields', () => {
    const wb = makeWorkbench();
    wb.lastHttpTrace = [
      {
        id: 't-get',
        method: 'GET',
        url: '/get',
        port: 3000,
        status: 200,
        statusText: 'OK',
        durationMs: 1.2,
        size: 10
      },
      {
        id: 't-post',
        method: 'POST',
        url: '/post',
        port: 3000,
        status: 201,
        statusText: 'Created',
        durationMs: 2.3,
        size: 20
      },
      {
        id: 't-put',
        method: 'PUT',
        url: '/put',
        port: 3000,
        status: 200,
        statusText: 'OK',
        durationMs: 1.5,
        size: 12
      },
      {
        id: 't-patch',
        method: 'PATCH',
        url: '/patch',
        port: 3000,
        status: 200,
        statusText: 'OK',
        durationMs: 1.1,
        size: 8
      },
      {
        id: 't-delete',
        method: 'DELETE',
        url: '/del',
        port: 3000,
        status: 204,
        statusText: 'No Content',
        durationMs: 0.9,
        size: 0
      },
      {
        id: 't-custom',
        method: 'PROPFIND',
        url: '/dav',
        port: 3000,
        status: 207,
        statusText: 'Multi-Status',
        durationMs: 3.0,
        size: 50
      },
      {
        id: 't-empty',
        method: '',
        url: '/empty',
        port: 3000,
        status: 200,
        statusText: 'OK',
        durationMs: 0.5,
        size: 0
      },
      {
        id: 't-nonstring',
        method: 42,
        url: '/detail',
        port: '3000<img src=x onerror=1>',
        fromPort: '4000<svg onload=1>',
        status: '200<b class="injected-status">x</b>',
        statusText: 'OK',
        durationMs: 1.0,
        size: '12<span class="injected-size">x</span>'
      }
    ];
    wb.networkFilter.selectedTraceId = 't-nonstring';

    const panelEl = doc.createElement('div');
    wb._renderNetworkPanel(panelEl);

    const rowBadges = panelEl.querySelectorAll('#cl-net-tbody .codelab-method-badge');
    assert.equal(rowBadges.length, 8);
    assert.ok(rowBadges[0].classList.contains('codelab-method-get'));
    assert.ok(rowBadges[1].classList.contains('codelab-method-post'));
    assert.ok(rowBadges[2].classList.contains('codelab-method-put'));
    assert.ok(rowBadges[3].classList.contains('codelab-method-patch'));
    assert.ok(rowBadges[4].classList.contains('codelab-method-delete'));
    assert.ok(rowBadges[5].classList.contains('codelab-method-other'));
    assert.equal(rowBadges[5].textContent, 'PROPFIND');
    assert.ok(rowBadges[6].classList.contains('codelab-method-get'));
    assert.equal(rowBadges[6].textContent, 'GET');
    assert.ok(rowBadges[7].classList.contains('codelab-method-get'));
    assert.equal(rowBadges[7].textContent, 'GET');

    // Numeric-expected detail fields must be HTML-escaped (no injected elements).
    assert.equal(panelEl.querySelectorAll('img').length, 0, 'port must not inject <img>');
    assert.equal(panelEl.querySelectorAll('svg').length, 0, 'fromPort must not inject <svg>');
    assert.equal(
      panelEl.querySelectorAll('.injected-status').length,
      0,
      'status must not inject HTML'
    );
    assert.equal(panelEl.querySelectorAll('.injected-size').length, 0, 'size must not inject HTML');

    wb.destroy();
  });

  console.log('\n--- Unconditional preview CSP enforcement ---');

  await test('P20 non-HTML (text/plain and missing Content-Type) responses are escaped inside <pre> and carry workbench CSP', async () => {
    const restoreLocation = defineGlobal('location', { origin: HOST_ORIGIN });
    try {
      for (const headers of [{ 'Content-Type': 'text/plain' }, {}]) {
        const wb = makeWorkbench({ previewCsp: 'strict' });
        wb.portTable.registerServer(3000, {
          name: 'text-server',
          pid: 8,
          fetch: () =>
            new Response(
              '<!doctype html><html><body><script>alert(1)</script>preview-marker-1</body></html>',
              { headers }
            )
        });
        await wb._openWebPreview(3000);
        const iframe = wb.container.querySelector('#cl-preview-iframe');
        const srcdoc = iframe.getAttribute('srcdoc') || '';
        assert.match(srcdoc, /http-equiv="Content-Security-Policy"/);
        assert.match(srcdoc, /data-codelab-http-policy=/);
        assert.match(
          srcdoc,
          /<pre\b[^>]*>&lt;!doctype html&gt;&lt;html&gt;&lt;body&gt;&lt;script&gt;alert\(1\)&lt;\/script&gt;preview-marker-1&lt;\/body&gt;&lt;\/html&gt;<\/pre>/
        );
        assert.ok(!srcdoc.includes('<script>alert(1)</script>'), 'raw script tag must be escaped');
        wb.destroy();
      }
    } finally {
      restoreLocation();
    }
  });

  await test('P21 application/xhtml+xml and uppercase TEXT/HTML are treated as HTML and receive workbench CSP', async () => {
    const restoreLocation = defineGlobal('location', { origin: HOST_ORIGIN });
    try {
      for (const contentType of ['application/xhtml+xml', 'TEXT/HTML; charset=UTF-8']) {
        const wb = makeWorkbench({ previewCsp: 'strict' });
        wb.portTable.registerServer(3000, {
          name: 'xhtml-server',
          pid: 9,
          fetch: () =>
            new Response(
              '<!doctype html><html><head><title>X</title></head><body><p>ok-markup</p></body></html>',
              { headers: { 'CONTENT-TYPE': contentType } }
            )
        });
        await wb._openWebPreview(3000);
        const iframe = wb.container.querySelector('#cl-preview-iframe');
        const srcdoc = iframe.getAttribute('srcdoc') || '';
        assert.match(srcdoc, /http-equiv="Content-Security-Policy"/);
        assert.match(srcdoc, /<p>ok-markup<\/p>/);
        assert.ok(!srcdoc.includes('&lt;p&gt;ok-markup'), 'HTML/XHTML must not be escaped');
        wb.destroy();
      }
    } finally {
      restoreLocation();
    }
  });

  await test('P22 commented CSP meta, base, and shim markers do not suppress injection', () => {
    const wb = makeWorkbench({ previewCsp: 'strict' });
    const html =
      '<!-- <meta http-equiv="Content-Security-Policy"> <base> data-codelab-preview-shims --><p>preview-marker-2</p>';
    const out = wb._injectPreviewCsp(html, 3000);
    const stripped = out.replace(/<!--[\s\S]*?(?:--!?>|$)/g, '');
    assert.match(
      stripped,
      /<meta http-equiv="Content-Security-Policy"[^>]*data-codelab-http-policy=/
    );
    assert.match(stripped, /<base href="\/__preview\/3000\/">/);
    assert.match(stripped, /<script data-codelab-preview-shims>/);
    assert.match(stripped, /<p>preview-marker-2<\/p>/);
  });

  await test('P23 empty attacker-supplied CSP meta does not suppress workbench CSP meta', () => {
    const wb = makeWorkbench({ previewCsp: 'strict' });
    const html = '<meta http-equiv="Content-Security-Policy" content=""><p>preview-marker-3</p>';
    const out = wb._injectPreviewCsp(html, 3000);
    assert.equal((out.match(/http-equiv="Content-Security-Policy"/g) || []).length, 2);
    assert.match(
      out,
      /<meta http-equiv="Content-Security-Policy" content="[^"]*object-src 'none'[^"]*" data-codelab-http-policy=/
    );
  });

  await test('P24 commented <head> and unclosed comments do not trap injected CSP meta inside comments', () => {
    const wb = makeWorkbench({ previewCsp: 'strict' });
    const commentedHead = '<!-- <head> --><html><body>preview-marker-4</body></html>';
    const out1 = wb._injectPreviewCsp(commentedHead, 3000);
    const stripped1 = out1.replace(/<!--[\s\S]*?(?:--!?>|$)/g, '');
    assert.match(
      stripped1,
      /<meta http-equiv="Content-Security-Policy"[^>]*data-codelab-http-policy=/
    );
    assert.match(stripped1, /<base href="\/__preview\/3000\/">/);
    assert.match(stripped1, /<script data-codelab-preview-shims>/);

    const unclosedComment = '<!-- <head> <meta http-equiv="Content-Security-Policy">';
    const out2 = wb._injectPreviewCsp(unclosedComment, 3000);
    const stripped2 = out2.replace(/<!--[\s\S]*?(?:--!?>|$)/g, '');
    assert.match(
      stripped2,
      /<meta http-equiv="Content-Security-Policy"[^>]*data-codelab-http-policy=/
    );
  });

  await test('P25 leading <!doctype html> and BOM are preserved before injected tags', () => {
    const wb = makeWorkbench({ previewCsp: 'strict' });
    const out1 = wb._injectPreviewCsp('<!doctype html><p>standards</p>', 3000);
    assert.ok(
      out1.startsWith('<!doctype html><head>'),
      `expected doctype first, got: ${out1.slice(0, 60)}`
    );

    const out2 = wb._injectPreviewCsp('\uFEFF<!DOCTYPE html><p>bom</p>', 3000);
    assert.ok(
      out2.startsWith('\uFEFF<!DOCTYPE html><head>'),
      `expected BOM + doctype first, got: ${out2.slice(0, 60)}`
    );
  });

  console.log('\n════════════════════════════════════════════════════════════════════════════');
  console.log(`P0-3 Preview Security Suite Complete: ${passed} passed, ${failed} failed`);
  console.log('════════════════════════════════════════════════════════════════════════════\n');

  if (failures.length) {
    console.log('FAILURES:');
    for (const f of failures) {
      console.log(`- ${f.name}: ${f.err && f.err.stack ? f.err.stack : f.err}`);
    }
  }

  process.exit(failed > 0 ? 1 : 0);
}

runSuite().catch((err) => {
  console.error('Fatal preview security test error:', err);
  process.exit(1);
});
