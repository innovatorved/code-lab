'use strict';

/**
 * Preview CSS Hot-Swap Test Suite:
 *  - HTML preview tagging: data-codelab-css-path alongside data-codelab-css & data-codelab-href
 *  - Preview shim message handling & event.source === window.parent validation
 *  - Linked stylesheet & CSS module in-place hot-swap without _performPreviewLoad()
 *  - Console log & runtime error preservation during hot-swap
 *  - @import and @import 'tailwindcss' fallback to _previewReload()
 *  - Service Worker mode fallback to _previewReload()
 *  - matched: false ack fallback & timeout fallback
 *  - Stale reqId & wrong event.source guard
 *  - Mixed CSS + JS edit within debounce window falls back to full reload
 */

const assert = require('node:assert/strict');
const vm = require('node:vm');
const { doc, localStorageStore } = require('./helpers/mock-dom.js');
const { workbench } = require('./helpers/load');
const { CodeLabWorkbench } = workbench;

function makeContainer() {
  localStorageStore.clear();
  const el = doc.createElement('div');
  el.setAttribute('id', 'preview-css-hotswap-test-root');
  return el;
}

function wait(ms) {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

function extractShimScript(srcdoc) {
  const m = /<script\b[^>]*data-codelab-preview-shims[^>]*>([\s\S]*?)<\/script>/i.exec(
    String(srcdoc || '')
  );
  return m ? m[1] : '';
}

async function setupWorkbenchWithPreview(files) {
  const wb = new CodeLabWorkbench(makeContainer(), {
    labId: 'css-hotswap-' + Math.random().toString(36).slice(2, 8),
    files: files || {
      'index.html':
        '<!doctype html><html><head><link rel="stylesheet" href="./styles.css"></head><body><h1>Hello</h1></body></html>',
      'styles.css': 'body { color: rgb(10, 20, 30); }',
      'src/App.css': '.card { background: white; }',
      'src/main.js': 'import "./App.css"; console.log("boot");'
    }
  });
  wb.portTable.registerServer(3000, {
    name: 'dev',
    fetch: () =>
      new Response(
        '<!doctype html><html><head><style data-codelab-href="./styles.css" data-codelab-css-path="styles.css">body { color: rgb(10, 20, 30); }</style></head><body><h1>Hello</h1></body></html>',
        { headers: { 'Content-Type': 'text/html; charset=utf-8' } }
      )
  });
  await wb._openWebPreview(3000);
  const iframe = wb.container.querySelector('#cl-preview-iframe');
  const posted = [];
  const mockContentWindow = {
    postMessage(msg, targetOrigin) {
      posted.push({ msg, targetOrigin });
    }
  };
  iframe.contentWindow = mockContentWindow;
  return { wb, iframe, posted, mockContentWindow };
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
  console.log('   Preview CSS Hot-Swap Suite (Shell Tagging, Shim, Workbench, Fallbacks)');
  console.log('════════════════════════════════════════════════════════════════════════════\n');

  await test('1. Shell preview server stamps data-codelab-css-path alongside data-codelab-href and data-codelab-css', async () => {
    const wb = new CodeLabWorkbench(makeContainer(), {
      labId: 'css-hotswap-shell-' + Math.random().toString(36).slice(2, 8),
      files: {
        'index.html':
          '<!doctype html><html><head><link rel="stylesheet" href="./styles/main.css?v=1"></head><body><script type="module" src="/src/main.js"></script></body></html>',
        'styles/main.css': 'body { background: #111; }',
        'src/App.css': '.title { color: #0f0; }',
        'src/main.js': 'import "./App.css";'
      }
    });
    const port = await wb.previewApp();
    assert.ok(port, 'preview server should start');
    const dispatched = await wb._dispatchPreviewRequest({
      port,
      url: `http://127.0.0.1:${port}/`,
      method: 'GET'
    });
    assert.equal(dispatched.status, 200);
    const html =
      dispatched.body instanceof ArrayBuffer || ArrayBuffer.isView(dispatched.body)
        ? new TextDecoder('utf-8').decode(dispatched.body)
        : String(dispatched.body || '');

    // Linked stylesheet preserves data-codelab-href AND adds normalized data-codelab-css-path
    assert.match(
      html,
      /<style\s+data-codelab-href="\.\/styles\/main\.css\?v=1"\s+data-codelab-css-path="styles\/main\.css">/
    );
    // CSS module importmap entry preserves data-codelab-css AND adds normalized data-codelab-css-path
    const importMapMatch = /<script type="importmap">([\s\S]*?)<\/script>/i.exec(html);
    assert.ok(importMapMatch, 'importmap should be injected');
    const importMap = JSON.parse(importMapMatch[1]);
    const cssModuleUrl = importMap.imports['@codelab-local/src/App.css'];
    assert.ok(cssModuleUrl, 'CSS module should be in importmap');
    const decodedModule = decodeURIComponent(cssModuleUrl.split(',')[1]);
    assert.ok(
      decodedModule.includes('setAttribute(\'data-codelab-css\',"src/App.css")'),
      'should preserve data-codelab-css'
    );
    assert.ok(
      decodedModule.includes('setAttribute(\'data-codelab-css-path\',"src/App.css")'),
      'should set data-codelab-css-path'
    );
    wb.destroy();
  });

  await test('2. Preview shim handles codelab:preview-css-update, validates event.source, and posts ack', async () => {
    const { wb } = await setupWorkbenchWithPreview();
    const shimCode = extractShimScript(wb.previewState.srcdoc);
    assert.ok(shimCode.length > 0, 'preview shims script should be injected into srcdoc');

    const styleA = {
      attrs: { 'data-codelab-href': './styles.css', 'data-codelab-css-path': 'styles.css' },
      textContent: 'body { color: red; }',
      getAttribute(name) {
        return Object.prototype.hasOwnProperty.call(this.attrs, name) ? this.attrs[name] : null;
      }
    };
    const styleB = {
      attrs: { 'data-codelab-css': 'src/App.css', 'data-codelab-css-path': 'src/App.css' },
      textContent: '.card { padding: 4px; }',
      getAttribute(name) {
        return Object.prototype.hasOwnProperty.call(this.attrs, name) ? this.attrs[name] : null;
      }
    };
    const legacyStyle = {
      attrs: { 'data-codelab-href': './legacy.css?t=2' },
      textContent: '.legacy { opacity: 0.5; }',
      getAttribute(name) {
        return Object.prototype.hasOwnProperty.call(this.attrs, name) ? this.attrs[name] : null;
      }
    };
    const allStyles = [styleA, styleB, legacyStyle];

    const listeners = {};
    const acks = [];
    const parentWindow = {
      postMessage(msg) {
        acks.push(msg);
      }
    };
    const sandboxWindow = {
      parent: parentWindow,
      addEventListener(type, fn) {
        listeners[type] = listeners[type] || [];
        listeners[type].push(fn);
      },
      location: { href: 'about:srcdoc', origin: 'null', pathname: '/' },
      history: { pushState() {}, replaceState() {} },
      console: { log() {}, warn() {}, error() {}, info() {} }
    };
    sandboxWindow.window = sandboxWindow;
    sandboxWindow.self = sandboxWindow;
    sandboxWindow.top = parentWindow;

    const sandboxDoc = {
      querySelectorAll() {
        return allStyles;
      },
      addEventListener() {}
    };

    const ctx = vm.createContext({
      window: sandboxWindow,
      self: sandboxWindow,
      parent: parentWindow,
      document: sandboxDoc,
      console: sandboxWindow.console,
      URL,
      Map,
      Set,
      Promise,
      setTimeout,
      clearTimeout
    });
    vm.runInContext(shimCode, ctx);

    const dispatchMsg = (event) => {
      for (const fn of listeners.message || []) fn(event);
    };

    // Wrong event.source must be rejected
    dispatchMsg({
      source: { notParent: true },
      data: {
        type: 'codelab:preview-css-update',
        reqId: 'req-bad-source',
        path: 'styles.css',
        css: 'body { color: hacked; }'
      }
    });
    assert.equal(styleA.textContent, 'body { color: red; }');
    assert.equal(acks.length, 0);

    // Valid linked stylesheet update
    dispatchMsg({
      source: parentWindow,
      data: {
        type: 'codelab:preview-css-update',
        reqId: 'req-1',
        path: './styles.css',
        css: 'body { color: blue; }'
      }
    });
    assert.equal(styleA.textContent, 'body { color: blue; }');
    assert.equal(acks.length, 1);
    assert.deepEqual(
      { ...acks[0] },
      {
        type: 'codelab:preview-css-update-ack',
        reqId: 'req-1',
        path: 'styles.css',
        matched: true,
        count: 1
      }
    );

    // Valid CSS module update
    dispatchMsg({
      source: parentWindow,
      data: {
        type: 'codelab:preview-css-update',
        reqId: 'req-2',
        path: 'src/App.css',
        css: '.card { padding: 16px; }'
      }
    });
    assert.equal(styleB.textContent, '.card { padding: 16px; }');
    assert.equal(acks[1].matched, true);
    assert.equal(acks[1].count, 1);

    // Fallback match on data-codelab-href when data-codelab-css-path is absent
    dispatchMsg({
      source: parentWindow,
      data: {
        type: 'codelab:preview-css-update',
        reqId: 'req-3',
        path: 'legacy.css',
        css: '.legacy { opacity: 1; }'
      }
    });
    assert.equal(legacyStyle.textContent, '.legacy { opacity: 1; }');
    assert.equal(acks[2].matched, true);

    // Unmatched stylesheet reports matched: false
    dispatchMsg({
      source: parentWindow,
      data: {
        type: 'codelab:preview-css-update',
        reqId: 'req-4',
        path: 'unused.css',
        css: '.unused { display: none; }'
      }
    });
    assert.deepEqual(
      { ...acks[3] },
      {
        type: 'codelab:preview-css-update-ack',
        reqId: 'req-4',
        path: 'unused.css',
        matched: false,
        count: 0
      }
    );

    wb.destroy();
  });

  await test('3. Linked stylesheet and CSS module edits hot-swap without _performPreviewLoad() and preserve console/errors', async () => {
    const { wb, posted, mockContentWindow } = await setupWorkbenchWithPreview();
    let fullLoadCalls = 0;
    const origPerformLoad = wb._performPreviewLoad.bind(wb);
    wb._performPreviewLoad = (...args) => {
      fullLoadCalls++;
      return origPerformLoad(...args);
    };

    // Seed console log and runtime error to verify they are NOT cleared by hot-swap
    wb.previewState.consoleLogs = [{ level: 'log', kind: 'console', text: 'state alive' }];
    wb.previewState.runtimeError = { message: 'existing warning error' };

    const updatedEvents = [];
    wb.on('preview-css-updated', (detail) => updatedEvents.push(detail));

    // Edit linked stylesheet
    const newLinkedCss = 'body { color: rgb(255, 0, 128); }';
    wb.files['styles.css'] = newLinkedCss;
    wb._notifyCodeChange('styles.css', newLinkedCss);
    await wait(360);

    assert.equal(fullLoadCalls, 0, 'linked CSS edit must not call _performPreviewLoad');
    assert.equal(posted.length, 1);
    assert.equal(posted[0].msg.type, 'codelab:preview-css-update');
    assert.equal(posted[0].msg.path, 'styles.css');
    assert.equal(posted[0].msg.css, newLinkedCss);
    assert.equal(
      wb.shell.vfs.readFileSync('/workspace/styles.css', 'utf8'),
      newLinkedCss,
      'edited CSS should be synced to VFS'
    );

    // Acknowledge from iframe
    wb._previewViolationHandler({
      source: mockContentWindow,
      data: {
        type: 'codelab:preview-css-update-ack',
        reqId: posted[0].msg.reqId,
        path: 'styles.css',
        matched: true,
        count: 1
      }
    });

    assert.equal(fullLoadCalls, 0);
    assert.equal(wb.previewState.consoleLogs.length, 1, 'console logs must be preserved');
    assert.equal(wb.previewState.runtimeError.message, 'existing warning error');
    assert.equal(updatedEvents.length, 1);
    assert.equal(updatedEvents[0].path, 'styles.css');

    // Edit CSS module
    const newModCss = '.card { background: rebeccapurple; }';
    wb.files['src/App.css'] = newModCss;
    wb._notifyCodeChange('src/App.css', newModCss);
    await wait(360);

    assert.equal(fullLoadCalls, 0, 'CSS module edit must not call _performPreviewLoad');
    assert.equal(posted.length, 2);
    assert.equal(posted[1].msg.path, 'src/App.css');
    assert.equal(posted[1].msg.css, newModCss);

    wb._previewViolationHandler({
      source: mockContentWindow,
      data: {
        type: 'codelab:preview-css-update-ack',
        reqId: posted[1].msg.reqId,
        path: 'src/App.css',
        matched: true,
        count: 1
      }
    });
    assert.equal(fullLoadCalls, 0);
    wb.destroy();
  });

  await test('4. CSS edits with @import or @import tailwindcss fall back to _previewReload()', async () => {
    const { wb, posted } = await setupWorkbenchWithPreview();
    let reloadCalls = 0;
    wb._previewReload = () => {
      reloadCalls++;
      return Promise.resolve();
    };

    wb._notifyCodeChange('styles.css', "@import './base.css';\nbody { color: red; }");
    await wait(360);
    assert.equal(reloadCalls, 1, '@import local rule must trigger _previewReload');
    assert.equal(posted.length, 0);

    wb._notifyCodeChange('styles.css', "@import 'tailwindcss';\nbody { color: green; }");
    await wait(360);
    assert.equal(reloadCalls, 2, '@import tailwindcss must trigger _previewReload');
    assert.equal(posted.length, 0);

    wb.destroy();
  });

  await test('5. Service Worker preview mode falls back to _previewReload()', async () => {
    const { wb, posted } = await setupWorkbenchWithPreview();
    wb.options.useServiceWorkerForIframe = true;
    wb._previewSwReady = true;

    let reloadCalls = 0;
    wb._previewReload = () => {
      reloadCalls++;
      return Promise.resolve();
    };

    wb._notifyCodeChange('styles.css', 'body { color: orange; }');
    await wait(360);
    assert.equal(reloadCalls, 1, 'SW mode must trigger _previewReload');
    assert.equal(posted.length, 0);

    wb.destroy();
  });

  await test('6. matched: false ack triggers _previewReload(); stale reqId and wrong source are ignored', async () => {
    const { wb, posted, mockContentWindow } = await setupWorkbenchWithPreview();
    let reloadCalls = 0;
    wb._previewReload = () => {
      reloadCalls++;
      return Promise.resolve();
    };

    const reqId = wb._hotSwapPreviewCss('unused.css', '.unused { color: red; }');
    assert.ok(reqId);
    assert.equal(posted.length, 1);

    // Wrong source must be ignored
    wb._previewViolationHandler({
      source: { spoofed: true },
      data: {
        type: 'codelab:preview-css-update-ack',
        reqId,
        path: 'unused.css',
        matched: false,
        count: 0
      }
    });
    assert.equal(reloadCalls, 0);

    // Unknown/stale reqId must be ignored
    wb._previewViolationHandler({
      source: mockContentWindow,
      data: {
        type: 'codelab:preview-css-update-ack',
        reqId: 'cl_css_stale_999',
        path: 'unused.css',
        matched: false,
        count: 0
      }
    });
    assert.equal(reloadCalls, 0);

    // Real ack with matched: false triggers single reload
    wb._previewViolationHandler({
      source: mockContentWindow,
      data: {
        type: 'codelab:preview-css-update-ack',
        reqId,
        path: 'unused.css',
        matched: false,
        count: 0
      }
    });
    assert.equal(reloadCalls, 1);

    // Duplicate ack for same reqId must not trigger a second reload
    wb._previewViolationHandler({
      source: mockContentWindow,
      data: {
        type: 'codelab:preview-css-update-ack',
        reqId,
        path: 'unused.css',
        matched: false,
        count: 0
      }
    });
    assert.equal(reloadCalls, 1);

    wb.destroy();
  });

  await test('7. Unacknowledged CSS hot-swap falls back to _previewReload() after timeout', async () => {
    const { wb, posted } = await setupWorkbenchWithPreview();
    wb._previewCssUpdateTimeoutMs = 40;
    let reloadCalls = 0;
    wb._previewReload = () => {
      reloadCalls++;
      return Promise.resolve();
    };

    const reqId = wb._hotSwapPreviewCss('styles.css', 'body { color: teal; }');
    assert.ok(reqId);
    assert.equal(posted.length, 1);
    assert.equal(reloadCalls, 0);

    await wait(90);
    assert.equal(reloadCalls, 1, 'timeout should trigger _previewReload');
    assert.equal(wb._pendingPreviewCssUpdates.size, 0);

    wb.destroy();
  });

  await test('8. Mixed CSS + JS edits within 300ms debounce window fall back to full _previewReload()', async () => {
    const { wb, posted } = await setupWorkbenchWithPreview();
    let reloadCalls = 0;
    wb._previewReload = () => {
      reloadCalls++;
      return Promise.resolve();
    };

    wb._notifyCodeChange('styles.css', 'body { color: navy; }');
    wb._notifyCodeChange('src/main.js', 'console.log("updated");');
    await wait(360);

    assert.equal(reloadCalls, 1, 'mixed CSS + JS edit must trigger full _previewReload');
    assert.equal(posted.length, 0);

    wb.destroy();
  });

  console.log(`\n  Passed: ${passed}  Failed: ${failed}`);
  if (failed > 0) {
    for (const f of failures) {
      console.error(`FAIL: ${f.name}\n`, f.err);
    }
    process.exit(1);
  }
}

runSuite().catch((err) => {
  console.error(err);
  process.exit(1);
});
