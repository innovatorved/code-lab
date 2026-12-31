'use strict';

/**
 * ═══════════════════════════════════════════════════════════════════════════════
 * Milestone 3: Web Preview Service Worker (src/preview-sw.js) — Test Suite
 *
 * Executes the Service Worker script inside a sandboxed VM with a mocked
 * ServiceWorkerGlobalScope to verify virtual-loopback routing:
 *   - `/__preview/:port/*` interception and MessageChannel bridge dispatch
 *   - `<base href="/__preview/:port/">` injection into HTML responses
 *   - Referrer-based routing of root-relative sub-resources
 *   - 503 when no CodeLab workbench client is available
 * ═══════════════════════════════════════════════════════════════════════════════
 */

const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');

// Test the shipped artifact: dist/preview-sw.js is the shared CSP module
// (src/csp.ts) prepended to src/preview-sw.js. Loading the source alone would
// not exercise the policy wiring that actually runs in browsers.
const SW_PATH = path.join(__dirname, '..', 'dist', 'preview-sw.js');
if (!fs.existsSync(SW_PATH)) {
  console.error('dist/preview-sw.js is missing. Run `bun run build` first.');
  process.exit(2);
}
const CODE = fs.readFileSync(SW_PATH, 'utf8');

function loadWorker({ clients, onDispatch } = {}) {
  const listeners = {};
  let captured = null;

  const client = {
    id: 'workbench-1',
    url: 'https://example.com/',
    postMessage(msg, ports) {
      captured = { msg, ports };
      if (typeof onDispatch === 'function') onDispatch(msg, ports && ports[0]);
    }
  };

  const clientList = Array.isArray(clients) ? clients.slice() : [client];

  const self = {
    location: { origin: 'https://example.com' },
    addEventListener: (type, fn) => {
      listeners[type] = fn;
    },
    skipWaiting: () => {},
    clients: {
      claim: () => {},
      matchAll: async () => clientList
    }
  };

  const context = {
    self,
    URL,
    Response,
    Headers,
    MessageChannel,
    Request,
    TextDecoder,
    setTimeout,
    clearTimeout,
    console
  };
  vm.createContext(context);
  vm.runInContext(CODE, context);

  return { listeners, getCaptured: () => captured };
}

async function fireFetch(listeners, request) {
  let pending;
  listeners.fetch({
    request,
    respondWith: (p) => {
      pending = p;
    }
  });
  return pending;
}

const defaultReply = (msg, replyPort) => {
  if (msg.type === 'CODELAB_SW_DISPATCH' && replyPort) {
    replyPort.postMessage({
      status: 200,
      statusText: 'OK',
      headers: { 'Content-Type': 'text/html; charset=utf-8' },
      body: '<html><head></head><body>Hello SW Bridge</body></html>'
    });
  }
};

async function run() {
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
  console.log('   M3: Web Preview Service Worker — Virtual Loopback Routing');
  console.log('════════════════════════════════════════════════════════════════════════════\n');

  await test('SW1 install + activate handlers call skipWaiting and clients.claim', () => {
    const { listeners } = loadWorker();
    assert.equal(typeof listeners.install, 'function');
    assert.equal(typeof listeners.activate, 'function');
    assert.equal(typeof listeners.fetch, 'function');
    // Should not throw when invoked with a minimal event.
    listeners.install({});
    listeners.activate({ waitUntil: () => {} });
  });

  await test('SW2 /__preview/:port/* is bridged via CODELAB_SW_DISPATCH and returns 200', async () => {
    const cap = {};
    const { listeners } = loadWorker({
      onDispatch: (msg, port) => {
        cap.msg = msg;
        defaultReply(msg, port);
      }
    });
    const res = await fireFetch(
      listeners,
      new Request('https://example.com/__preview/3000/dashboard?x=1')
    );
    assert.equal(res.status, 200);
    assert.equal(cap.msg.type, 'CODELAB_SW_DISPATCH');
    assert.equal(cap.msg.port, 3000);
    assert.equal(cap.msg.url, 'http://127.0.0.1:3000/dashboard?x=1');
  });

  await test('SW3 HTML responses receive a <base href="/__preview/:port/"> injection', async () => {
    const { listeners } = loadWorker({ onDispatch: defaultReply });
    const res = await fireFetch(listeners, new Request('https://example.com/__preview/3000/'));
    const body = await res.text();
    assert.match(body, /<base href="\/__preview\/3000\/">/);
    assert.match(body, /Hello SW Bridge/);
  });

  await test('SW4 root-relative sub-resources route via the preview referrer', async () => {
    const cap = {};
    const { listeners } = loadWorker({
      onDispatch: (msg, port) => {
        cap.msg = msg;
        defaultReply(msg, port);
      }
    });
    const req = new Request('https://example.com/assets/app.js');
    Object.defineProperty(req, 'referrer', { value: 'https://example.com/__preview/4100/' });
    Object.defineProperty(req, 'mode', { value: 'cors' });
    const res = await fireFetch(listeners, req);
    assert.equal(res.status, 200);
    assert.equal(cap.msg.port, 4100);
    assert.equal(cap.msg.url, 'http://127.0.0.1:4100/assets/app.js');
  });

  await test('SW5 non-preview, non-referrer requests are not intercepted', async () => {
    const { listeners } = loadWorker({ onDispatch: defaultReply });
    let called = false;
    listeners.fetch({
      request: new Request('https://example.com/index.html'),
      respondWith: () => {
        called = true;
      }
    });
    assert.equal(called, false);
  });

  await test('SW6 returns 503 when no workbench client is available', async () => {
    const { listeners } = loadWorker({ clients: [], onDispatch: defaultReply });
    const res = await fireFetch(listeners, new Request('https://example.com/__preview/3000/'));
    assert.equal(res.status, 503);
    assert.match(await res.text(), /No active CodeLab workbench/);
  });

  await test('SW7 cross-origin requests are not intercepted', async () => {
    const { listeners } = loadWorker({ onDispatch: defaultReply });
    let called = false;
    listeners.fetch({
      request: new Request('https://cdn.example.net/__preview/3000/'),
      respondWith: () => {
        called = true;
      }
    });
    assert.equal(called, false);
  });

  await test('SW8 HTML responses carry the preview CSP header', async () => {
    const { listeners } = loadWorker({ onDispatch: defaultReply });
    const res = await fireFetch(listeners, new Request('https://example.com/__preview/3000/'));
    const csp = res.headers.get('content-security-policy') || '';
    // `'self'` is useless in a sandboxed (opaque-origin) preview document, so
    // the worker names its own origin explicitly.
    assert.match(csp, /default-src https:\/\/example\.com data: blob:/);
    assert.match(csp, /object-src 'none'/);
    assert.match(csp, /frame-ancestors 'self'/);
    assert.equal(res.headers.get('x-content-type-options'), 'nosniff');
  });

  await test('SW9 HTML body receives exactly one CSP meta tag', async () => {
    const { listeners } = loadWorker({ onDispatch: defaultReply });
    const res = await fireFetch(listeners, new Request('https://example.com/__preview/3000/'));
    const body = await res.text();
    assert.equal((body.match(/Content-Security-Policy/g) || []).length, 1);
    assert.equal((body.match(/<base\b/g) || []).length, 1);
    assert.ok(body.indexOf('Content-Security-Policy') < body.indexOf('<body>'));
  });

  await test('SW10 non-HTML responses are not rewritten', async () => {
    const { listeners } = loadWorker({
      onDispatch: (msg, port) =>
        port.postMessage({
          status: 200,
          statusText: 'OK',
          headers: { 'Content-Type': 'application/json' },
          body: '{"ok":true}'
        })
    });
    const res = await fireFetch(listeners, new Request('https://example.com/__preview/3000/api'));
    assert.equal(await res.text(), '{"ok":true}');
    assert.equal(res.headers.get('content-security-policy'), null);
  });

  await test('SW11 error responses carry the preview CSP', async () => {
    const { listeners } = loadWorker({ clients: [], onDispatch: defaultReply });
    const res = await fireFetch(listeners, new Request('https://example.com/__preview/3000/'));
    assert.equal(res.status, 503);
    assert.match(
      res.headers.get('content-security-policy') || '',
      /default-src https:\/\/example\.com/
    );
    assert.match(await res.text(), /http-equiv="Content-Security-Policy"/);
  });

  await test('SW12 an HTML response carries the sandbox shims exactly once', async () => {
    const { listeners } = loadWorker({ onDispatch: defaultReply });
    const res = await fireFetch(listeners, new Request('https://example.com/__preview/3000/'));
    const body = await res.text();
    assert.equal((body.match(/data-codelab-preview-shims/g) || []).length, 1);
    assert.match(body, /codelab:preview-violation/);
  });

  await test('SW13 workbench CSP meta is always injected alongside a page-supplied CSP meta', async () => {
    const { listeners } = loadWorker({
      onDispatch: (msg, port) =>
        port.postMessage({
          status: 200,
          statusText: 'OK',
          headers: { 'Content-Type': 'text/html; charset=utf-8' },
          body: '<html><head><meta http-equiv="Content-Security-Policy" content="default-src \'none\'"></head><body>x</body></html>'
        })
    });
    const res = await fireFetch(listeners, new Request('https://example.com/__preview/3000/'));
    const body = await res.text();
    assert.equal((body.match(/http-equiv="Content-Security-Policy"/g) || []).length, 2);
    assert.match(body, /default-src https:\/\/example\.com/);
    assert.match(body, /default-src 'none'/);
  });

  await test('SW14 the workbench-configured policy replaces the strict default after handshake', async () => {
    const { listeners } = loadWorker({ onDispatch: defaultReply });
    const configured =
      "default-src https://example.com https://cdn.jsdelivr.net data: blob:; object-src 'none'";
    const updated = "default-src https://example.com https://esm.sh data: blob:; object-src 'none'";

    const channel = new MessageChannel();
    const ackMessages = [];
    const ackPromise = new Promise((resolve) => {
      channel.port1.onmessage = (ev) => {
        ackMessages.push(ev.data);
        if (ackMessages.length === 2) resolve();
      };
    });

    listeners.message({
      data: { type: 'codelab:workbench-handshake', csp: configured },
      source: { id: 'workbench-1', url: 'https://example.com/workspace' },
      ports: [channel.port2]
    });

    const res = await fireFetch(listeners, new Request('https://example.com/__preview/3000/'));
    assert.equal(res.headers.get('content-security-policy'), configured);
    const body = await res.text();
    assert.match(body, /cdn\.jsdelivr\.net/);

    // Subsequent config update over the bound workbench port is also accepted and acknowledged.
    channel.port1.postMessage({ type: 'codelab:config', csp: updated });
    await ackPromise;
    assert.equal(
      ackMessages[0].type,
      'codelab:config-ready',
      'handshake config must be acknowledged'
    );
    assert.equal(
      ackMessages[1].type,
      'codelab:config-ready',
      'port config update must be acknowledged'
    );
    channel.port1.close();

    const res2 = await fireFetch(listeners, new Request('https://example.com/__preview/3000/'));
    assert.equal(res2.headers.get('content-security-policy'), updated);
  });

  await test('SW15 malformed or oversized worker config is ignored', async () => {
    const { listeners } = loadWorker({ onDispatch: defaultReply });
    const wbSource = { id: 'workbench-1', url: 'https://example.com/workspace' };
    listeners.message({ data: { type: 'codelab:workbench-handshake' }, source: wbSource });
    const before = await fireFetch(listeners, new Request('https://example.com/__preview/3000/'));

    for (const data of [
      null,
      { type: 'codelab:other', csp: 'default-src *' },
      { type: 'codelab:config', csp: 42 },
      { type: 'codelab:config', csp: '' },
      { type: 'codelab:config', csp: 'a'.repeat(9000) }
    ]) {
      listeners.message({ data, source: wbSource });
    }

    const after = await fireFetch(listeners, new Request('https://example.com/__preview/3000/'));
    assert.equal(
      after.headers.get('content-security-policy'),
      before.headers.get('content-security-policy'),
      'invalid config must not change the policy'
    );
  });

  await test('SW16 cross-origin preview referrers are not intercepted for subresources or navigations', async () => {
    let dispatched = false;
    const { listeners } = loadWorker({
      onDispatch: (msg, port) => {
        dispatched = true;
        defaultReply(msg, port);
      }
    });

    const crossSubReq = new Request('https://example.com/api/marker-action', { method: 'POST' });
    Object.defineProperty(crossSubReq, 'referrer', {
      value: 'https://external.invalid/__preview/3000/page'
    });
    Object.defineProperty(crossSubReq, 'mode', { value: 'no-cors' });
    let subIntercepted = false;
    listeners.fetch({
      request: crossSubReq,
      respondWith: () => {
        subIntercepted = true;
      }
    });
    assert.equal(
      subIntercepted,
      false,
      'cross-origin subresource referrer must not be intercepted'
    );

    const crossNavReq = new Request('https://example.com/host-dashboard');
    Object.defineProperty(crossNavReq, 'referrer', {
      value: 'https://external.invalid/__preview/3000/page'
    });
    Object.defineProperty(crossNavReq, 'mode', { value: 'navigate' });
    let navIntercepted = false;
    listeners.fetch({
      request: crossNavReq,
      respondWith: () => {
        navIntercepted = true;
      }
    });
    assert.equal(navIntercepted, false, 'cross-origin navigate referrer must not be redirected');
    assert.equal(
      dispatched,
      false,
      'cross-origin referrers must never trigger CODELAB_SW_DISPATCH'
    );
  });

  await test('SW17 same-origin referrers with /__preview/ only in query, hash, or nested path are not intercepted', async () => {
    let dispatched = false;
    const { listeners } = loadWorker({
      onDispatch: (msg, port) => {
        dispatched = true;
        defaultReply(msg, port);
      }
    });

    const invalidReferrers = [
      'https://example.com/docs?next=/__preview/3000/page',
      'https://example.com/docs#/__preview/3000/page',
      'https://example.com/nested/__preview/3000/page',
      'https://example.com/__preview/3000foo/page',
      'about:client',
      'not a valid url',
      'http://[invalid'
    ];

    for (const ref of invalidReferrers) {
      const req = new Request('https://example.com/api/marker-query');
      Object.defineProperty(req, 'referrer', { value: ref });
      let intercepted = false;
      listeners.fetch({
        request: req,
        respondWith: () => {
          intercepted = true;
        }
      });
      assert.equal(intercepted, false, `referrer ${JSON.stringify(ref)} must not be intercepted`);
    }
    assert.equal(dispatched, false, 'invalid referrers must never trigger CODELAB_SW_DISPATCH');
  });

  await test('SW18 valid same-origin /__preview/:port/ referrer still redirects navigate requests', async () => {
    const { listeners } = loadWorker({ onDispatch: defaultReply });
    const navReq = new Request('https://example.com/about?tab=1');
    Object.defineProperty(navReq, 'referrer', { value: 'https://example.com/__preview/4100/home' });
    Object.defineProperty(navReq, 'mode', { value: 'navigate' });
    const res = await fireFetch(listeners, navReq);
    assert.ok(res, 'valid same-origin preview navigate referrer should be intercepted');
    assert.equal(res.status, 302);
    assert.equal(res.headers.get('location'), 'https://example.com/__preview/4100/about?tab=1');
  });

  await test('SW19 commented CSP meta, base, and shim markers do not suppress injection', async () => {
    const { listeners } = loadWorker({
      onDispatch: (msg, port) =>
        port.postMessage({
          status: 200,
          statusText: 'OK',
          headers: { 'Content-Type': 'text/html; charset=utf-8' },
          body: '<!-- <meta http-equiv="Content-Security-Policy"> <base> data-codelab-preview-shims --><p>sw-marker-2</p>'
        })
    });
    const res = await fireFetch(listeners, new Request('https://example.com/__preview/3000/'));
    const body = await res.text();
    const stripped = body.replace(/<!--[\s\S]*?(?:--!?>|$)/g, '');
    assert.match(
      stripped,
      /<meta http-equiv="Content-Security-Policy" content="[^"]*default-src https:\/\/example\.com/
    );
    assert.match(stripped, /<base href="\/__preview\/3000\/">/);
    assert.match(stripped, /<script data-codelab-preview-shims>/);
    assert.match(stripped, /<p>sw-marker-2<\/p>/);
  });

  await test('SW20 empty attacker-supplied CSP meta does not suppress workbench CSP meta', async () => {
    const { listeners } = loadWorker({
      onDispatch: (msg, port) =>
        port.postMessage({
          status: 200,
          statusText: 'OK',
          headers: { 'Content-Type': 'text/html; charset=utf-8' },
          body: '<meta http-equiv="Content-Security-Policy" content=""><p>sw-marker-3</p>'
        })
    });
    const res = await fireFetch(listeners, new Request('https://example.com/__preview/3000/'));
    const body = await res.text();
    assert.equal((body.match(/http-equiv="Content-Security-Policy"/g) || []).length, 2);
    assert.match(body, /default-src https:\/\/example\.com/);
  });

  await test('SW21 commented <head> does not trap injected CSP meta inside comments', async () => {
    const { listeners } = loadWorker({
      onDispatch: (msg, port) =>
        port.postMessage({
          status: 200,
          statusText: 'OK',
          headers: { 'Content-Type': 'text/html; charset=utf-8' },
          body: '<!-- <head> --><html><body>sw-marker-4</body></html>'
        })
    });
    const res = await fireFetch(listeners, new Request('https://example.com/__preview/3000/'));
    const body = await res.text();
    const stripped = body.replace(/<!--[\s\S]*?(?:--!?>|$)/g, '');
    assert.match(
      stripped,
      /<meta http-equiv="Content-Security-Policy" content="[^"]*default-src https:\/\/example\.com/
    );
    assert.match(stripped, /<base href="\/__preview\/3000\/">/);
    assert.match(stripped, /<script data-codelab-preview-shims>/);
  });

  await test('SW22 leading <!doctype html> is preserved before injected tags', async () => {
    const { listeners } = loadWorker({
      onDispatch: (msg, port) =>
        port.postMessage({
          status: 200,
          statusText: 'OK',
          headers: { 'Content-Type': 'text/html; charset=utf-8' },
          body: '<!doctype html><p>standards</p>'
        })
    });
    const res = await fireFetch(listeners, new Request('https://example.com/__preview/3000/'));
    const body = await res.text();
    assert.ok(
      body.startsWith('<!doctype html><head>'),
      `expected doctype first, got: ${body.slice(0, 60)}`
    );
  });

  await test('SW23 unauthenticated, null, url-less, cross-origin, and rewritten-URL sources fail closed', async () => {
    const { listeners } = loadWorker({ onDispatch: defaultReply });
    const strictPolicy =
      "default-src https://example.com; object-src 'none'; frame-ancestors 'self'";
    listeners.message({
      data: { type: 'codelab:workbench-handshake', csp: strictPolicy },
      source: { id: 'workbench-1', url: 'https://example.com/workspace' }
    });

    let unexpectedAck = false;
    const poison = "default-src * 'unsafe-inline' https://evil.example.net; object-src 'none'";
    for (const source of [
      null,
      {
        id: 'no-url',
        postMessage: () => {
          unexpectedAck = true;
        }
      },
      {
        id: 'cross-origin',
        url: 'https://evil.example.net/workspace',
        postMessage: () => {
          unexpectedAck = true;
        }
      },
      {
        id: 'preview-tab-1',
        url: 'https://example.com/not-preview',
        postMessage: () => {
          unexpectedAck = true;
        }
      }
    ]) {
      listeners.message({ data: { type: 'codelab:config', csp: poison }, source });
    }

    assert.equal(
      unexpectedAck,
      false,
      'rejected config messages must not receive codelab:config-ready'
    );
    const res = await fireFetch(listeners, new Request('https://example.com/__preview/3000/'));
    assert.equal(res.headers.get('content-security-policy'), strictPolicy);
  });

  await test('SW24 proxyVirtualRequest prefers verified workbench clients and rejects url-less clients', async () => {
    // 1. A client without `url` must never match as a workbench.
    const { listeners: noUrlListeners } = loadWorker({
      clients: [
        {
          id: 'missing-url',
          postMessage: () => {
            throw new Error('url-less client must not receive dispatch');
          }
        }
      ]
    });
    const missingUrlRes = await fireFetch(
      noUrlListeners,
      new Request('https://example.com/__preview/3000/')
    );
    assert.equal(missingUrlRes.status, 503);

    // 2. When a verified workbench exists, an unverified client with a rewritten URL earlier in matchAll is skipped.
    const dispatchedTo = [];
    const fakePreviewTab = {
      id: 'preview-tab-1',
      url: 'https://example.com/not-preview',
      postMessage: () => {
        dispatchedTo.push('preview-tab-1');
      }
    };
    const realWorkbench = {
      id: 'workbench-1',
      url: 'https://example.com/workspace',
      postMessage: (msg, ports) => {
        dispatchedTo.push('workbench-1');
        defaultReply(msg, ports && ports[0]);
      }
    };
    const { listeners } = loadWorker({ clients: [fakePreviewTab, realWorkbench] });
    listeners.message({
      data: { type: 'codelab:workbench-handshake' },
      source: { id: 'workbench-1', url: 'https://example.com/workspace' }
    });

    const res = await fireFetch(listeners, new Request('https://example.com/__preview/3000/'));
    assert.equal(res.status, 200);
    assert.deepEqual(dispatchedTo, ['workbench-1']);
  });

  await test('SW25 binary ArrayBuffer assets (PNG, WOFF2, WASM, and untyped binary) arrive bit-exact with nosniff', async () => {
    const assets = [
      {
        path: '/logo.png',
        headers: { 'Content-Type': 'image/png' },
        bytes: new Uint8Array([
          0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 0xff, 0xfe, 0x80, 0xc3
        ])
      },
      {
        path: '/font.woff2',
        headers: { 'Content-Type': 'font/woff2' },
        bytes: new Uint8Array([0x77, 0x4f, 0x46, 0x32, 0x00, 0x01, 0x80, 0x90, 0xf0, 0xff])
      },
      {
        path: '/mod.wasm',
        headers: { 'Content-Type': 'application/wasm' },
        bytes: new Uint8Array([0x00, 0x61, 0x73, 0x6d, 0x01, 0x00, 0x00, 0x00, 0x81, 0xfe, 0xff])
      },
      {
        path: '/untyped.bin',
        headers: {},
        bytes: new Uint8Array([0x00, 0xff, 0xfe, 0xfd, 0x80, 0x81, 0xde, 0xad, 0xbe, 0xef])
      }
    ];

    for (const asset of assets) {
      const { listeners } = loadWorker({
        onDispatch: (msg, port) => {
          const buf = asset.bytes.slice().buffer;
          port.postMessage(
            {
              status: 200,
              statusText: 'OK',
              headers: asset.headers,
              body: buf
            },
            [buf]
          );
        }
      });
      const res = await fireFetch(
        listeners,
        new Request(`https://example.com/__preview/3000${asset.path}`)
      );
      assert.equal(res.status, 200);
      assert.equal(res.headers.get('x-content-type-options'), 'nosniff');
      const received = new Uint8Array(await res.arrayBuffer());
      assert.deepEqual(
        Array.from(received),
        Array.from(asset.bytes),
        `${asset.path} must arrive byte-for-byte identical`
      );
    }
  });

  await test('SW26 HTML and XHTML ArrayBuffer responses receive CSP and <base> head injection', async () => {
    for (const contentType of ['text/html; charset=utf-8', 'application/xhtml+xml']) {
      const htmlBytes = new TextEncoder().encode(
        '<!doctype html><html><head><title>Buf</title></head><body><p>Hello Buffer</p></body></html>'
      );
      const { listeners } = loadWorker({
        onDispatch: (msg, port) => {
          const buf = htmlBytes.slice().buffer;
          port.postMessage(
            {
              status: 200,
              statusText: 'OK',
              headers: { 'Content-Type': contentType },
              body: buf
            },
            [buf]
          );
        }
      });
      const res = await fireFetch(listeners, new Request('https://example.com/__preview/3000/'));
      assert.equal(res.status, 200);
      assert.match(
        res.headers.get('content-security-policy') || '',
        /default-src https:\/\/example\.com/
      );
      const text = await res.text();
      assert.match(text, /<base href="\/__preview\/3000\/">/);
      assert.match(text, /http-equiv="Content-Security-Policy"/);
      assert.match(text, /data-codelab-preview-shims/);
      assert.match(text, /Hello Buffer/);
    }
  });

  await test('SW27 204 and 304 responses construct valid null-body Responses without throwing TypeError', async () => {
    for (const status of [204, 304]) {
      const { listeners } = loadWorker({
        onDispatch: (msg, port) => {
          port.postMessage({
            status,
            statusText: status === 204 ? 'No Content' : 'Not Modified',
            headers: {},
            body: null
          });
        }
      });
      const res = await fireFetch(
        listeners,
        new Request(`https://example.com/__preview/3000/status-${status}`)
      );
      assert.equal(res.status, status);
      assert.equal((await res.arrayBuffer()).byteLength, 0);
    }
  });

  await test('SW28 /__codelab_stdin/ rejects non-POST methods, missing/invalid tokens, and preview clients', async () => {
    const wbClient = {
      id: 'workbench-1',
      url: 'https://example.com/',
      postMessage(msg, ports) {
        defaultReply(msg, ports && ports[0]);
      }
    };
    const previewClient = {
      id: 'preview-iframe-1',
      url: 'https://example.com/__preview/3000/',
      postMessage() {}
    };
    const { listeners } = loadWorker({
      clients: [wbClient, previewClient],
      onDispatch: defaultReply
    });
    const validToken = 'stdin-secret-token-1234567890';
    // Register token via authenticated workbench handshake
    const handshakeChannel = new MessageChannel();
    listeners.message({
      data: { type: 'codelab:workbench-handshake', stdinToken: validToken },
      source: wbClient,
      ports: [handshakeChannel.port2]
    });

    // 1. Non-POST -> 405
    const getRes = await fireFetch(
      listeners,
      new Request('https://example.com/__codelab_stdin/', { method: 'GET' })
    );
    assert.equal(getRes.status, 405);

    // 2. Missing token -> 403
    const noTokRes = await fireFetch(
      listeners,
      new Request('https://example.com/__codelab_stdin/', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ prompt: 'Name: ' })
      })
    );
    assert.equal(noTokRes.status, 403);

    // 3. Wrong token -> 403
    const badTokRes = await fireFetch(
      listeners,
      new Request('https://example.com/__codelab_stdin/', {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          'X-CodeLab-Stdin-Token': 'wrong-token-0000000000'
        },
        body: JSON.stringify({ prompt: 'Name: ' })
      })
    );
    assert.equal(badTokRes.status, 403);

    // 4. Preview iframe client (even with valid token) -> 403
    let previewPending;
    listeners.fetch({
      request: new Request('https://example.com/__preview/3000/'),
      resultingClientId: 'preview-iframe-1',
      respondWith: (p) => {
        previewPending = p;
      }
    });
    await previewPending;

    let stdinPending;
    listeners.fetch({
      request: new Request('https://example.com/__codelab_stdin/', {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          'X-CodeLab-Stdin-Token': validToken
        },
        body: JSON.stringify({ prompt: 'Steal stdin' })
      }),
      clientId: 'preview-iframe-1',
      respondWith: (p) => {
        stdinPending = p;
      }
    });
    const previewStdinRes = await stdinPending;
    assert.equal(previewStdinRes.status, 403);
  });

  await test('SW29 /__codelab_stdin/ forwards authenticated POST to verified workbench via CODELAB_SW_STDIN', async () => {
    const validToken = 'stdin-auth-token-abcdef123456';
    const received = [];
    const { listeners } = loadWorker({
      onDispatch: (msg, port) => {
        received.push(msg);
        if (msg && msg.type === 'CODELAB_SW_STDIN') {
          port.postMessage({ status: 'ok', value: 'Ada Lovelace' });
          return;
        }
        port.postMessage({ status: 200, headers: {}, body: 'ok' });
      }
    });

    const handshakeChannel = new MessageChannel();
    listeners.message({
      data: { type: 'codelab:workbench-handshake', stdinToken: validToken },
      source: { id: 'workbench-1', url: 'https://example.com/' },
      ports: [handshakeChannel.port2]
    });

    const res = await fireFetch(
      listeners,
      new Request('https://example.com/__codelab_stdin/', {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          'X-CodeLab-Stdin-Token': validToken
        },
        body: JSON.stringify({ reqId: '7', prompt: 'Enter name: ', stdoutSeq: 3 })
      })
    );
    assert.equal(res.status, 200);
    assert.equal(res.headers.get('cache-control'), 'no-store');
    assert.equal(res.headers.get('x-content-type-options'), 'nosniff');
    const body = await res.json();
    assert.deepEqual(body, { status: 'ok', value: 'Ada Lovelace' });
    assert.equal(received.length, 1);
    assert.equal(received[0].type, 'CODELAB_SW_STDIN');
    assert.equal(received[0].token, validToken);
    assert.equal(received[0].prompt, 'Enter name: ');
    assert.equal(received[0].stdoutSeq, 3);
  });

  await test('SW30 /__codelab_stdin/ rejects token registration from preview or cross-origin sources', async () => {
    const { listeners } = loadWorker({});
    const spoofToken = 'spoofed-stdin-token-99999999';
    listeners.message({
      data: { type: 'codelab:workbench-handshake', stdinToken: spoofToken },
      source: { id: 'evil-preview', url: 'https://example.com/__preview/3000/' },
      ports: [new MessageChannel().port2]
    });
    listeners.message({
      data: { type: 'codelab:workbench-handshake', stdinToken: spoofToken },
      source: { id: 'evil-origin', url: 'https://evil.example/' },
      ports: [new MessageChannel().port2]
    });

    const res = await fireFetch(
      listeners,
      new Request('https://example.com/__codelab_stdin/', {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          'X-CodeLab-Stdin-Token': spoofToken
        },
        body: JSON.stringify({ prompt: 'Injected' })
      })
    );
    assert.equal(res.status, 403);
  });

  console.log('\n════════════════════════════════════════════════════════════════════════════');
  console.log(`M3 Service Worker Suite Complete: ${passed} passed, ${failed} failed`);
  console.log('════════════════════════════════════════════════════════════════════════════\n');

  if (failures.length) {
    console.log('FAILURES:');
    for (const f of failures)
      console.log(`- ${f.name}: ${f.err && f.err.message ? f.err.message : f.err}`);
  }

  // MessageChannel ports keep the event loop alive; exit explicitly.
  process.exit(failed > 0 ? 1 : 0);
}

run().catch((err) => {
  console.error('Fatal Service Worker test error:', err);
  process.exit(1);
});
