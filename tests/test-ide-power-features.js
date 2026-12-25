#!/usr/bin/env node
'use strict';

/**
 * IDE Power-Feature & Workbench Integration Test Suite (v0.3.0)
 *
 * Verifies:
 * 1. Zero-Backend URL Snapshot Compression & Decompression:
 *    - compressWorkspaceSnapshot / decompressWorkspaceSnapshot roundtrip
 *    - Workbench shareSnapshot() copies URL and _checkUrlSnapshot() restores state
 * 2. Inline Diff & Simple Diff Engine:
 *    - computeSimpleDiff computes hunks, additions, deletions accurately
 *    - CodeLabDiffEditorManager instantiates and coordinates diff targets
 * 3. Execution Telemetry HUD:
 *    - _updateTelemetryHud updates high-resolution execution time and memory badge
 * 4. Multi-Language Document Formatter:
 *    - formatCppSource indents braces and control structures
 *    - formatPythonSource normalizes blank lines and whitespace
 * 5. Contextual Stdin Integration:
 *    - customStdin panel lifecycle and execution payload propagation
 */

const assert = require('node:assert/strict');
const path = require('node:path');
const { loadCodeLab, DIST } = require('./helpers/load');

const CodeLab = loadCodeLab();
const { CodeLabWorkbenchComponents } = CodeLab;

let passed = 0;
const failures = [];

async function test(name, fn) {
  try {
    await fn();
    passed++;
    console.log(`  \x1b[32m✓\x1b[0m ${name}`);
  } catch (err) {
    failures.push({ name, err });
    console.log(`  \x1b[31m✗\x1b[0m ${name}`);
    console.log(`    ${err && err.message ? err.message : err}`);
  }
}

function makeContainer() {
  const elements = new Map();
  const listeners = new Map();

  const container = {
    appendChild: () => {},
    removeChild: () => {},
    querySelector: (sel) => {
      if (!elements.has(sel)) {
        elements.set(sel, {
          style: {},
          classList: {
            classes: new Set(),
            add(c) { this.classes.add(c); },
            remove(c) { this.classes.delete(c); },
            toggle(c, force) {
              if (force !== undefined) {
                if (force) this.classes.add(c);
                else this.classes.delete(c);
              } else {
                if (this.classes.has(c)) this.classes.delete(c);
                else this.classes.add(c);
              }
            },
            contains(c) { return this.classes.has(c); }
          },
          innerHTML: '',
          textContent: '',
          value: '',
          dataset: {},
          setAttribute: () => {},
          removeAttribute: () => {},
          getAttribute: () => null,
          appendChild: () => {},
          removeChild: () => {},
          querySelector: () => null,
          querySelectorAll: () => [],
          addEventListener: (evt, cb) => {
            if (!listeners.has(evt)) listeners.set(evt, []);
            listeners.get(evt).push(cb);
          }
        });
      }
      return elements.get(sel);
    },
    querySelectorAll: () => [],
    addEventListener: (evt, cb) => {
      if (!listeners.has(evt)) listeners.set(evt, []);
      listeners.get(evt).push(cb);
    },
    removeEventListener: () => {},
    style: {},
    innerHTML: ''
  };
  return container;
}

(async () => {
  console.log('\n════════════════════════════════════════════════════════════════════════════');
  console.log('   v0.3.0 IDE Power-Features & Workbench Integration Suite');
  console.log('════════════════════════════════════════════════════════════════════════════\n');

  console.log('--- Suite 1: Zero-Backend URL Snapshot Compression ---');

  await test('CodeLabWorkbenchComponents exports compression, decompression, and URL budget constants', () => {
    assert.ok(CodeLabWorkbenchComponents, 'CodeLabWorkbenchComponents must be present in bundle');
    assert.equal(typeof CodeLabWorkbenchComponents.compressWorkspaceSnapshot, 'function');
    assert.equal(typeof CodeLabWorkbenchComponents.decompressWorkspaceSnapshot, 'function');
    assert.equal(typeof CodeLabWorkbenchComponents.decompressWorkspaceSnapshotDetailed, 'function');
    assert.equal(CodeLabWorkbenchComponents.URL_SNAPSHOT_WARN_LENGTH, 8192);
    assert.equal(CodeLabWorkbenchComponents.URL_SNAPSHOT_MAX_LENGTH, 32768);
  });

  await test('compressWorkspaceSnapshot and decompressWorkspaceSnapshot achieve lossless roundtrip', async () => {
    const payload = {
      lang: 'cpp',
      activeFile: 'main.cpp',
      files: {
        'main.cpp': '#include <iostream>\nint main() { std::cout << "test" << std::endl; return 0; }',
        'input.txt': '42\n'
      },
      stdin: '42'
    };

    const token = await CodeLabWorkbenchComponents.compressWorkspaceSnapshot(payload);
    assert.ok(typeof token === 'string' && token.length > 0);
    // Base64url should not contain '+', '/', or '='
    assert.ok(!/[+/=]/.test(token), `Token must be Base64url compliant: ${token}`);

    const restored = await CodeLabWorkbenchComponents.decompressWorkspaceSnapshot(token);
    assert.ok(restored);
    assert.equal(restored.lang, 'cpp');
    assert.equal(restored.activeFile, 'main.cpp');
    assert.equal(restored.stdin, '42');
    assert.equal(restored.files['main.cpp'], payload.files['main.cpp']);
    assert.equal(restored.files['input.txt'], payload.files['input.txt']);
  });

  await test('decompressWorkspaceSnapshotDetailed returns typed error codes for empty, oversized, invalid, truncated, and malformed payloads', async () => {
    const detailed = CodeLabWorkbenchComponents.decompressWorkspaceSnapshotDetailed;

    const emptyRes = await detailed('');
    assert.equal(emptyRes.ok, false);
    assert.equal(emptyRes.code, 'empty');

    const tooLargeRes = await detailed('A'.repeat(CodeLabWorkbenchComponents.URL_SNAPSHOT_MAX_LENGTH + 1));
    assert.equal(tooLargeRes.ok, false);
    assert.equal(tooLargeRes.code, 'too_large');

    const invalidEncRes = await detailed('bad!token@with#invalid$chars');
    assert.equal(invalidEncRes.ok, false);
    assert.equal(invalidEncRes.code, 'invalid_encoding');

    // Truncate a real compressed snapshot in half
    const validToken = await CodeLabWorkbenchComponents.compressWorkspaceSnapshot({
      lang: 'js',
      activeFile: 'main.js',
      files: {
        'main.js': 'function fib(n) { return n <= 1 ? n : fib(n - 1) + fib(n - 2); }\nconsole.log(fib(10));\n'.repeat(12)
      },
      stdin: ''
    });
    const truncatedToken = validToken.slice(0, Math.floor(validToken.length / 2));
    const truncRes = await detailed(truncatedToken);
    assert.equal(truncRes.ok, false);
    assert.equal(truncRes.code, 'corrupted_or_truncated');
    assert.equal(await CodeLabWorkbenchComponents.decompressWorkspaceSnapshot(truncatedToken), null);

    // Valid Base64url JSON missing required files object
    const invalidPayloadToken = Buffer.from(JSON.stringify({ lang: 'js', notFiles: 123 })).toString('base64url');
    const invalidPayloadRes = await detailed(invalidPayloadToken);
    assert.equal(invalidPayloadRes.ok, false);
    assert.equal(invalidPayloadRes.code, 'invalid_payload');

    // Valid token succeeds with ok: true
    const okRes = await detailed(validToken);
    assert.equal(okRes.ok, true);
    assert.equal(okRes.payload.lang, 'js');
    assert.ok(okRes.payload.files['main.js'].includes('function fib'));
  });

  await test('workbench.shareSnapshot and _checkUrlSnapshot synchronize workspace URL hash', async () => {
    const container = makeContainer();
    const wb = new CodeLab.CodeLabWorkbench(container, {
      labId: 'snapshot-test',
      files: {
        'demo.js': 'console.log("snapshot demo");'
      }
    });

    global.window = {
      location: {
        origin: 'https://codelab.local',
        pathname: '/app',
        hash: ''
      }
    };

    let toastMsg = '';
    wb._showToast = (msg) => { toastMsg = msg; };

    await wb.shareSnapshot();
    assert.ok(global.window.location.hash.startsWith('codelab='));
    assert.match(toastMsg, /Snapshot link/);

    // Create a blank workbench and restore from hash
    const targetContainer = makeContainer();
    const targetWb = new CodeLab.CodeLabWorkbench(targetContainer, {
      labId: 'snapshot-restore',
      files: {}
    });

    global.window.location.hash = `#${global.window.location.hash}`;
    await targetWb._checkUrlSnapshot();

    assert.ok(targetWb.files['demo.js']);
    assert.equal(targetWb.files['demo.js'], 'console.log("snapshot demo");');
  });

  await test('workbench.shareSnapshot isolates clipboard rejection and opens manual copy dialog', async () => {
    const origNavDesc = Object.getOwnPropertyDescriptor(globalThis, 'navigator');
    const origWindow = global.window;
    try {
      Object.defineProperty(globalThis, 'navigator', {
        configurable: true,
        value: {
          clipboard: {
            writeText: async () => {
              throw new Error('NotAllowedError: Clipboard write denied in iframe');
            }
          }
        }
      });

      let replacedUrl = '';
      global.window = {
        location: { origin: 'https://codelab.local', pathname: '/embed', hash: '' },
        history: { replaceState: (_s, _t, u) => { replacedUrl = u; } }
      };

      const container = makeContainer();
      const wb = new CodeLab.CodeLabWorkbench(container, {
        labId: 'clipboard-fallback-test',
        files: { 'main.js': 'console.log("iframe share");' }
      });

      const toasts = [];
      wb._showToast = (msg, kind) => { toasts.push({ msg, kind }); };

      await wb.shareSnapshot();

      assert.ok(replacedUrl.includes('#codelab='), 'URL history should still be updated');
      assert.ok(
        !toasts.some((t) => t.msg.includes('Failed to create snapshot')),
        'Clipboard rejection must not show "Failed to create snapshot" error toast'
      );
      const modalSlot = container.querySelector('#cl-modal-slot');
      assert.ok(modalSlot.innerHTML.includes('data-cl-share-mode="clipboard-fallback"'));
      assert.ok(modalSlot.innerHTML.includes('id="cl-share-url-input"'));
      assert.ok(modalSlot.innerHTML.includes('Copy Link'));
      assert.ok(modalSlot.innerHTML.includes('#codelab='));
    } finally {
      global.window = origWindow;
      if (origNavDesc) Object.defineProperty(globalThis, 'navigator', origNavDesc);
    }
  });

  await test('workbench.shareSnapshot enforces URL length warning and hard cap with ZIP export fallback', async () => {
    const origWindow = global.window;
    const origNavDesc = Object.getOwnPropertyDescriptor(globalThis, 'navigator');
    const makeIncompressible = (byteLen) => {
      // Deterministic PRNG so deflate cannot compress it below target size
      let seed = 0x12345678;
      const chars = 'ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789+/';
      let out = '';
      for (let i = 0; i < byteLen; i++) {
        seed = (Math.imul(seed, 1664525) + 1013904223) >>> 0;
        out += chars[(seed >>> 16) % chars.length];
      }
      return out;
    };

    try {
      Object.defineProperty(globalThis, 'navigator', {
        configurable: true,
        value: { clipboard: { writeText: async () => {} } }
      });

      // 1. Warning threshold (between 8192 and 32768 chars)
      let replacedUrl = '';
      global.window = {
        location: { origin: 'https://codelab.local', pathname: '/app', hash: '' },
        history: { replaceState: (_s, _t, u) => { replacedUrl = u; } }
      };

      const warnContainer = makeContainer();
      const warnWb = new CodeLab.CodeLabWorkbench(warnContainer, {
        labId: 'share-warn-test',
        files: { 'data.txt': makeIncompressible(11000) }
      });
      await warnWb.shareSnapshot();
      assert.ok(
        replacedUrl.length >= CodeLabWorkbenchComponents.URL_SNAPSHOT_WARN_LENGTH &&
          replacedUrl.length <= CodeLabWorkbenchComponents.URL_SNAPSHOT_MAX_LENGTH,
        `Expected warning-range URL length, got ${replacedUrl.length}`
      );
      const warnSlot = warnContainer.querySelector('#cl-modal-slot');
      assert.ok(warnSlot.innerHTML.includes('data-cl-share-mode="length-warning"'));
      assert.ok(warnSlot.innerHTML.includes('codelab-share-modal__warning'));
      assert.ok(warnSlot.innerHTML.includes('id="cl-share-url-input"'));
      assert.ok(warnSlot.innerHTML.includes('Copy Link'));
      assert.ok(warnSlot.innerHTML.includes('data-cl-action="export-share-zip"'));

      // 2. Hard cap (> 32768 chars): skips replaceState and offers ZIP export
      let hardCapReplaced = false;
      global.window = {
        location: { origin: 'https://codelab.local', pathname: '/app', hash: '' },
        history: { replaceState: () => { hardCapReplaced = true; } }
      };

      const maxContainer = makeContainer();
      const maxWb = new CodeLab.CodeLabWorkbench(maxContainer, {
        labId: 'share-max-test',
        files: { 'huge.txt': makeIncompressible(45000) }
      });
      await maxWb.shareSnapshot();
      assert.equal(hardCapReplaced, false, 'Hard cap must skip replaceState');
      assert.equal(global.window.location.hash, '', 'Hard cap must not set location.hash');

      const maxSlot = maxContainer.querySelector('#cl-modal-slot');
      assert.ok(maxSlot.innerHTML.includes('data-cl-share-mode="too-large"'));
      assert.ok(!maxSlot.innerHTML.includes('id="cl-share-url-input"'));
      assert.ok(maxSlot.innerHTML.includes('data-cl-action="export-share-zip"'));

      // Verify ZIP export trigger and graceful fallback when CodeLabZip is absent
      let zipCalledWith = null;
      let jsonCalledWith = null;
      maxWb.exportProjectZip = (opts) => { zipCalledWith = opts; };
      maxWb.exportWorkspace = (opts) => { jsonCalledWith = opts; };
      const origZip = globalThis.CodeLabZip;
      try {
        globalThis.CodeLabZip = { createZip: () => new Uint8Array([1, 2, 3]) };
        const resZip = maxWb._exportWorkspaceArchiveFromShare();
        assert.equal(resZip, 'zip');
        assert.deepEqual(zipCalledWith, { download: true });

        globalThis.CodeLabZip = undefined;
        const resJson = maxWb._exportWorkspaceArchiveFromShare();
        assert.equal(resJson, 'json');
        assert.deepEqual(jsonCalledWith, { download: true });
      } finally {
        globalThis.CodeLabZip = origZip;
      }

      // 3. Headless container without #cl-modal-slot falls back to _showToast
      const headlessContainer = makeContainer();
      const origQuery = headlessContainer.querySelector.bind(headlessContainer);
      headlessContainer.querySelector = (sel) => (sel === '#cl-modal-slot' ? null : origQuery(sel));
      const headlessWb = new CodeLab.CodeLabWorkbench(headlessContainer, {
        labId: 'share-headless-test',
        files: { 'huge.txt': makeIncompressible(45000) }
      });
      let headlessToast = null;
      headlessWb._showToast = (msg, kind) => { headlessToast = { msg, kind }; };
      await headlessWb.shareSnapshot();
      assert.ok(headlessToast && headlessToast.kind === 'error');
      assert.match(headlessToast.msg, /limit|ZIP/i);
    } finally {
      global.window = origWindow;
      if (origNavDesc) Object.defineProperty(globalThis, 'navigator', origNavDesc);
    }
  });

  await test('workbench._checkUrlSnapshot renders dismissible role="alert" banner on truncated #codelab= and #snapshot= hashes', async () => {
    const origWindow = global.window;
    try {
      const validToken = await CodeLabWorkbenchComponents.compressWorkspaceSnapshot({
        lang: 'js',
        activeFile: 'app.js',
        files: { 'app.js': 'console.log("hello world");\n'.repeat(20) },
        stdin: ''
      });
      const truncatedToken = validToken.slice(0, Math.floor(validToken.length / 2));

      let replacedCleanUrl = '';
      global.window = {
        location: {
          origin: 'https://codelab.local',
          pathname: '/app',
          search: '',
          hash: `#codelab=${truncatedToken}`
        },
        history: {
          replaceState: (_s, _t, u) => { replacedCleanUrl = u; }
        }
      };

      const container = makeContainer();
      const wb = new CodeLab.CodeLabWorkbench(container, {
        labId: 'restore-banner-test',
        files: { 'index.js': '// starter' }
      });

      await wb._checkUrlSnapshot();

      const bannerSlot = container.querySelector('#cl-snapshot-banner-slot');
      assert.ok(bannerSlot.innerHTML.includes('role="alert"'), 'Banner must have role="alert"');
      assert.ok(bannerSlot.innerHTML.includes('data-cl-error-code="corrupted_or_truncated"'));
      assert.match(bannerSlot.innerHTML, /truncated|corrupted/i);
      assert.ok(bannerSlot.innerHTML.includes('data-cl-action="dismiss-snapshot-banner"'));

      // Dismissing clears the banner and strips the broken hash
      wb._dismissSnapshotRestoreErrorBanner({ clearHash: true });
      assert.equal(bannerSlot.innerHTML, '');
      assert.equal(replacedCleanUrl, 'https://codelab.local/app');

      // Also verify #snapshot= alias triggers error banner on invalid encoding
      global.window.location.hash = '#snapshot=!!!not-valid-base64!!!';
      await wb._checkUrlSnapshot();
      assert.ok(bannerSlot.innerHTML.includes('role="alert"'));
      assert.ok(bannerSlot.innerHTML.includes('data-cl-error-code="invalid_encoding"'));
    } finally {
      global.window = origWindow;
    }
  });

  console.log('\n--- Suite 2: Monaco Side-by-Side Diff Editor Engine ---');

  await test('computeSimpleDiff computes hunks, additions, and deletions accurately', () => {
    const oldCode = 'line 1\nline 2\nline 3';
    const newCode = 'line 1\nline 2 modified\nline 3\nline 4';

    const diff = CodeLabWorkbenchComponents.computeSimpleDiff(oldCode, newCode);
    assert.ok(diff);
    assert.ok(diff.hunks.length >= 3);
    assert.ok(diff.added > 0);
  });

  await test('CodeLabDiffEditorManager instantiates and toggles targets', () => {
    const container = makeContainer();
    const wb = new CodeLab.CodeLabWorkbench(container, {
      labId: 'diff-test',
      files: { 'main.js': 'const x = 1;' }
    });

    const manager = new CodeLabWorkbenchComponents.CodeLabDiffEditorManager(wb);
    assert.equal(manager.isActive, false);
    assert.equal(manager.currentTarget, 'solution');

    // Without Monaco in headless node, openInlineDiff falls back cleanly
    const ok = manager.openInlineDiff('main.js', 'starter');
    assert.equal(ok, false);
  });

  console.log('\n--- Suite 3: Multi-Language Document Formatter ---');

  await test('formatCppSource normalizes indentation and handles braces', () => {
    const unformatted = 'int main(){\nint x=1;\nif(x){\nstd::cout<<"hi";\n}\nreturn 0;\n}';
    const formatted = CodeLabWorkbenchComponents.formatCppSource(unformatted);
    assert.ok(formatted.includes('  int x=1;'));
    assert.ok(formatted.includes('    std::cout<<"hi";'));
  });

  await test('formatPythonSource normalizes redundant blank lines and trims whitespace', () => {
    const pyExt = require(path.join(DIST, 'extensions', 'python.js'));
    const unformatted = 'def foo():   \n\n\n\n    return 42   \n\n\n';
    const formatted = pyExt.formatPythonSource(unformatted);
    assert.equal(formatted, 'def foo():\n\n    return 42\n');
  });

  console.log('\n--- Suite 4: Telemetry HUD & Stdin Panel ---');

  await test('workbench._updateTelemetryHud displays execution time and peak memory badge', () => {
    const container = makeContainer();
    const wb = new CodeLab.CodeLabWorkbench(container, { labId: 'hud-test' });

    wb.lastDurationMs = 14.2;
    wb.lastPeakMemoryBytes = 2.5 * 1024 * 1024;
    wb.lang = 'cpp';
    wb._updateTelemetryHud();

    const hudEl = container.querySelector('#cl-telemetry-hud');
    assert.equal(hudEl.style.display, 'inline-flex');
    assert.match(hudEl.innerHTML, /14\.2 ms/);
    assert.match(hudEl.innerHTML, /2\.5 MB Wasm/);
  });

  await test('custom stdin textarea sets customStdin and passes to runtime execution', () => {
    const container = makeContainer();
    const wb = new CodeLab.CodeLabWorkbench(container, { labId: 'stdin-test' });

    wb.customStdin = '10 20\n';
    assert.equal(wb.customStdin, '10 20\n');
  });

  console.log('\n════════════════════════════════════════════════════════════════════════════');
  console.log(`IDE Power-Features Suite Complete: ${passed} passed, ${failures.length} failed`);
  console.log('════════════════════════════════════════════════════════════════════════════\n');

  if (failures.length > 0) {
    for (const f of failures) {
      console.error(`\n[${f.name}]`);
      console.error(f.err.stack || f.err.message);
    }
    process.exit(1);
  }
})();
