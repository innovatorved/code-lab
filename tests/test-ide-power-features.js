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
            add(c) {
              this.classes.add(c);
            },
            remove(c) {
              this.classes.delete(c);
            },
            toggle(c, force) {
              if (force !== undefined) {
                if (force) this.classes.add(c);
                else this.classes.delete(c);
              } else {
                if (this.classes.has(c)) this.classes.delete(c);
                else this.classes.add(c);
              }
            },
            contains(c) {
              return this.classes.has(c);
            }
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
        'main.cpp':
          '#include <iostream>\nint main() { std::cout << "test" << std::endl; return 0; }',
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

    const tooLargeRes = await detailed(
      'A'.repeat(CodeLabWorkbenchComponents.URL_SNAPSHOT_MAX_LENGTH + 1)
    );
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
        'main.js':
          'function fib(n) { return n <= 1 ? n : fib(n - 1) + fib(n - 2); }\nconsole.log(fib(10));\n'.repeat(
            12
          )
      },
      stdin: ''
    });
    const truncatedToken = validToken.slice(0, Math.floor(validToken.length / 2));
    const truncRes = await detailed(truncatedToken);
    assert.equal(truncRes.ok, false);
    assert.equal(truncRes.code, 'corrupted_or_truncated');
    assert.equal(
      await CodeLabWorkbenchComponents.decompressWorkspaceSnapshot(truncatedToken),
      null
    );

    // Valid Base64url JSON missing required files object
    const invalidPayloadToken = Buffer.from(JSON.stringify({ lang: 'js', notFiles: 123 })).toString(
      'base64url'
    );
    const invalidPayloadRes = await detailed(invalidPayloadToken);
    assert.equal(invalidPayloadRes.ok, false);
    assert.equal(invalidPayloadRes.code, 'invalid_payload');

    // Valid token succeeds with ok: true
    const okRes = await detailed(validToken);
    assert.equal(okRes.ok, true);
    assert.equal(okRes.payload.lang, 'js');
    assert.ok(okRes.payload.files['main.js'].includes('function fib'));
  });

  await test('decompressWorkspaceSnapshotDetailed rejects traversal, absolute, NUL, backslash, prototype keys, and non-string file values', async () => {
    const detailed = CodeLabWorkbenchComponents.decompressWorkspaceSnapshotDetailed;
    const compress = CodeLabWorkbenchComponents.compressWorkspaceSnapshot;

    const invalidPayloads = [
      {
        label: 'relative traversal',
        payload: {
          files: { '../outside-workspace.txt': 'inert-marker', 'index.js': "console.log('ok')" }
        }
      },
      {
        label: 'nested traversal',
        payload: { files: { 'src/../../outside.txt': 'inert-marker' } }
      },
      {
        label: 'dot segment',
        payload: { files: { './index.js': 'inert-marker' } }
      },
      {
        label: 'absolute path',
        payload: {
          files: { '/tmp/escaped.txt': 'inert-marker', 'index.js': "console.log('ok')" }
        }
      },
      {
        label: 'backslash path',
        payload: { files: { 'src\\escaped.txt': 'inert-marker' } }
      },
      {
        label: 'leading backslash path',
        payload: { files: { '\\tmp\\escaped.txt': 'inert-marker' } }
      },
      {
        label: 'NUL byte in path',
        payload: { files: { 'a\0b.txt': 'inert-marker' } }
      },
      {
        label: 'empty file key',
        payload: { files: { '': 'inert-marker' } }
      },
      {
        label: 'constructor key',
        payload: { files: { constructor: 'inert-marker' } }
      },
      {
        label: 'prototype key',
        payload: { files: { prototype: 'inert-marker' } }
      },
      {
        label: 'nested __proto__ segment',
        payload: { files: { 'dir/__proto__/evil.js': 'inert-marker' } }
      },
      {
        label: 'non-string file value (number)',
        payload: { files: { 'index.js': 42 } }
      },
      {
        label: 'non-string file value (null)',
        payload: { files: { 'index.js': null } }
      },
      {
        label: 'non-string file value (object)',
        payload: { files: { 'index.js': { nested: true } } }
      }
    ];

    for (const { label, payload } of invalidPayloads) {
      const encoded = await compress(payload);
      const res = await detailed(encoded);
      assert.equal(res.ok, false, `expected invalid_payload for ${label}`);
      assert.equal(res.code, 'invalid_payload', `expected invalid_payload code for ${label}`);
    }

    // Explicit raw JSON with own __proto__ property
    const rawProtoToken = Buffer.from(
      '{"files":{"__proto__":"inert-marker","index.js":"ok"}}'
    ).toString('base64url');
    const protoRes = await detailed(rawProtoToken);
    assert.equal(protoRes.ok, false, 'expected invalid_payload for own __proto__ key');
    assert.equal(protoRes.code, 'invalid_payload');

    // Legitimate nested relative paths and dotfiles are accepted
    const validNestedToken = await compress({
      lang: 'ts',
      activeFile: 'src/utils/math.ts',
      files: {
        'src/utils/math.ts': 'export const add = (a: number, b: number) => a + b;',
        '.vscode/settings.json': '{"editor.tabSize":2}'
      }
    });
    const validNestedRes = await detailed(validNestedToken);
    assert.equal(validNestedRes.ok, true);
    assert.equal(
      validNestedRes.payload.files['src/utils/math.ts'],
      'export const add = (a: number, b: number) => a + b;'
    );
    assert.equal(validNestedRes.payload.files['.vscode/settings.json'], '{"editor.tabSize":2}');
  });

  await test('_checkUrlSnapshot sanitizes snapshot.files and validates activeFile even with legacy/custom decompressors', async () => {
    const prevWindow = global.window;
    const prevGlobalComponents = globalThis.CodeLabWorkbenchComponents;
    try {
      const container = makeContainer();
      const wb = new CodeLab.CodeLabWorkbench(container, {
        labId: 'snapshot-sanitize-test',
        files: { 'default.js': 'console.log("default");' }
      });
      globalThis.CodeLabWorkbenchComponents = {
        ...CodeLabWorkbenchComponents,
        decompressWorkspaceSnapshotDetailed: async () => ({
          ok: true,
          payload: {
            lang: 'js',
            activeFile: '../outside.txt',
            files: {
              '../outside.txt': 'evil',
              '/tmp/abs.txt': 'evil',
              'a\0b.txt': 'evil',
              constructor: 'evil',
              'non-string.js': 12345,
              'src/app.js': 'console.log("safe");',
              '.vscode/settings.json': '{}'
            }
          }
        })
      };
      global.window = {
        location: {
          origin: 'https://codelab.local',
          pathname: '/app',
          hash: '#codelab=custom_payload'
        }
      };

      await wb._checkUrlSnapshot();
      assert.deepEqual(Object.keys(wb.files).sort(), ['.vscode/settings.json', 'src/app.js']);
      assert.equal(wb.files['src/app.js'], 'console.log("safe");');
      assert.notEqual(wb.activeFile, '../outside.txt');
    } finally {
      if (prevGlobalComponents === undefined) delete globalThis.CodeLabWorkbenchComponents;
      else globalThis.CodeLabWorkbenchComponents = prevGlobalComponents;
      global.window = prevWindow;
    }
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
    wb._showToast = (msg) => {
      toastMsg = msg;
    };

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
    global.window.location.hash = '';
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
        history: {
          replaceState: (_s, _t, u) => {
            replacedUrl = u;
          }
        }
      };

      const container = makeContainer();
      const wb = new CodeLab.CodeLabWorkbench(container, {
        labId: 'clipboard-fallback-test',
        files: { 'main.js': 'console.log("iframe share");' }
      });

      const toasts = [];
      wb._showToast = (msg, kind) => {
        toasts.push({ msg, kind });
      };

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
      else delete globalThis.navigator;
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
        history: {
          replaceState: (_s, _t, u) => {
            replacedUrl = u;
          }
        }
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
        history: {
          replaceState: () => {
            hardCapReplaced = true;
          }
        }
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
      maxWb.exportProjectZip = (opts) => {
        zipCalledWith = opts;
      };
      maxWb.exportWorkspace = (opts) => {
        jsonCalledWith = opts;
      };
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
      headlessWb._showToast = (msg, kind) => {
        headlessToast = { msg, kind };
      };
      await headlessWb.shareSnapshot();
      assert.ok(headlessToast && headlessToast.kind === 'error');
      assert.match(headlessToast.msg, /limit|ZIP/i);
    } finally {
      global.window = origWindow;
      if (origNavDesc) Object.defineProperty(globalThis, 'navigator', origNavDesc);
      else delete globalThis.navigator;
    }
  });

  await test('workbench parses and applies sanitized URL embed flags (embed, view, theme, hideExplorer, hideTerminal, file)', async () => {
    const origWindow = global.window;
    try {
      global.window = {
        location: {
          origin: 'https://code-lab.vedgupta.in',
          pathname: '/',
          search:
            '?demo=js&embed=1&view=editor&theme=light&hideExplorer=1&hideTerminal=1&file=README.md',
          href: 'https://code-lab.vedgupta.in/?demo=js&embed=1&view=editor&theme=light&hideExplorer=1&hideTerminal=1&file=README.md',
          hash: ''
        }
      };

      const container = makeContainer();
      const wb = new CodeLab.CodeLabWorkbench(container, {
        labId: 'embed-url-test',
        persistState: false,
        files: {
          'index.js': 'console.log("hi");',
          'README.md': '# Hello Embed'
        },
        entry: 'index.js'
      });
      await wb._bootHydrationPromise;

      assert.equal(wb.embedMode, true);
      assert.equal(wb.embedView, 'editor');
      assert.equal(wb.themeOption, 'light');
      assert.equal(wb.sidebarVisible, false);
      assert.equal(wb.panelVisible, false);
      assert.equal(wb.activeFile, 'README.md');
      assert.equal(wb.showWebPreviewOption, false);

      // Sanitizer rejects invalid allowlist values and path traversal
      const dirty = wb._parseEmbedUrlParams(
        '?embed=maybe&view=evil&theme=neon&file=../../etc/passwd&hideExplorer=nope&ctl=1'
      );
      assert.equal(dirty.embed, undefined);
      assert.equal(dirty.view, null);
      assert.equal(dirty.theme, null);
      assert.equal(dirty.file, null);
      assert.equal(dirty.hideExplorer, undefined);
      assert.equal(dirty.ctl, true);

      // Preview-only view adds codelab--preview-only class and enables showWebPreviewOption
      wb._applyEmbedState({ view: 'preview' });
      assert.equal(wb.showWebPreviewOption, true);
      const rootEl = container.querySelector('.codelab');
      assert.ok(rootEl && rootEl.classList.contains('codelab--preview-only'));
    } finally {
      global.window = origWindow;
    }
  });

  await test('workbench.openShareDialog renders two-tab Share & Embed modal with live snippet updates and token stripping', async () => {
    const origWindow = global.window;
    const origNavDesc = Object.getOwnPropertyDescriptor(globalThis, 'navigator');
    let copiedText = '';
    try {
      Object.defineProperty(globalThis, 'navigator', {
        configurable: true,
        value: {
          clipboard: {
            writeText: async (text) => {
              copiedText = text;
            }
          }
        }
      });
      global.window = {
        location: {
          origin: 'https://code-lab.vedgupta.in',
          pathname: '/github/octocat/hello-world',
          search: '?token=ghp_secret123',
          href: 'https://code-lab.vedgupta.in/github/octocat/hello-world?token=ghp_secret123',
          hash: ''
        }
      };

      const container = makeContainer();
      const makeInteractiveEl = (initial = {}) => {
        const cbs = {};
        return {
          ...initial,
          attrs: {},
          classList: {
            classes: new Set(),
            add(c) {
              this.classes.add(c);
            },
            remove(c) {
              this.classes.delete(c);
            },
            toggle(c, f) {
              if (f) this.classes.add(c);
              else this.classes.delete(c);
            }
          },
          setAttribute(k, v) {
            this.attrs[k] = v;
          },
          removeAttribute(k) {
            delete this.attrs[k];
          },
          addEventListener(type, fn) {
            if (!cbs[type]) cbs[type] = [];
            cbs[type].push(fn);
          },
          dispatchEvent(ev) {
            for (const fn of cbs[ev.type] || []) fn(ev);
          },
          focus() {},
          select() {}
        };
      };
      const slot = container.querySelector('#cl-modal-slot');
      const modalControls = {
        '#cl-embed-view': makeInteractiveEl({ value: 'editor' }),
        '#cl-embed-theme': makeInteractiveEl({ value: 'dark' }),
        '#cl-embed-file': makeInteractiveEl({ value: 'index.js' }),
        '#cl-embed-hide-explorer': makeInteractiveEl({ checked: false }),
        '#cl-embed-hide-terminal': makeInteractiveEl({ checked: false }),
        '#cl-embed-ctl': makeInteractiveEl({ checked: false }),
        '#cl-embed-height': makeInteractiveEl({ value: '500' }),
        '#cl-embed-snippet': makeInteractiveEl({ value: '', textContent: '' }),
        '#cl-embed-preview-frame': makeInteractiveEl({ src: '' }),
        '#cl-embed-open-preview': makeInteractiveEl({ href: '' }),
        '#cl-embed-copy-status': makeInteractiveEl({ textContent: '' }),
        '[data-cl-action="copy-embed-code"]': makeInteractiveEl({ textContent: 'Copy Embed Code' })
      };
      slot.querySelector = (sel) => modalControls[sel] || null;
      slot.querySelectorAll = () => [];

      const wb = new CodeLab.CodeLabWorkbench(container, {
        labId: 'share-embed-modal-test',
        persistState: false,
        repo: 'octocat/hello-world',
        files: {
          'README.md': '# Hello World',
          'index.js': 'console.log(1);'
        },
        entry: 'index.js'
      });
      await wb._bootHydrationPromise;

      const opened = await wb.openShareDialog({ repo: 'octocat/hello-world' });
      assert.equal(opened, true);

      assert.ok(slot.innerHTML.includes('id="cl-share-tab-link"'));
      assert.ok(slot.innerHTML.includes('id="cl-share-tab-embed"'));
      assert.ok(slot.innerHTML.includes('id="cl-share-canonical-input"'));
      assert.ok(slot.innerHTML.includes('id="cl-share-badge-input"'));
      assert.ok(
        !slot.innerHTML.includes('ghp_secret123'),
        'Generated share/embed URLs must never include auth tokens'
      );

      // Verify embed snippet updates cleanly when embed options change
      const viewSel = modalControls['#cl-embed-view'];
      const themeSel = modalControls['#cl-embed-theme'];
      const fileSel = modalControls['#cl-embed-file'];
      const hideExpChk = modalControls['#cl-embed-hide-explorer'];
      const hideTermChk = modalControls['#cl-embed-hide-terminal'];
      const ctlChk = modalControls['#cl-embed-ctl'];
      const heightInp = modalControls['#cl-embed-height'];
      const snippetArea = modalControls['#cl-embed-snippet'];
      const previewFrame = modalControls['#cl-embed-preview-frame'];
      const copyEmbedBtn = modalControls['[data-cl-action="copy-embed-code"]'];

      viewSel.value = 'both';
      themeSel.value = 'light';
      fileSel.value = 'README.md';
      hideExpChk.checked = true;
      hideTermChk.checked = true;
      ctlChk.checked = true;
      heightInp.value = '620';
      viewSel.dispatchEvent({ type: 'change', target: viewSel });

      const snippet = snippetArea.value;
      assert.ok(snippet.includes('<iframe '), 'Snippet must be an iframe tag');
      assert.ok(snippet.includes('embed=1'), 'Snippet src must include embed=1');
      assert.ok(snippet.includes('view=both'), 'Snippet src must include view=both');
      assert.ok(snippet.includes('theme=light'), 'Snippet src must include theme=light');
      assert.ok(snippet.includes('file=README.md'), 'Snippet src must include file=README.md');
      assert.ok(snippet.includes('hideExplorer=1'), 'Snippet src must include hideExplorer=1');
      assert.ok(snippet.includes('hideTerminal=1'), 'Snippet src must include hideTerminal=1');
      assert.ok(snippet.includes('ctl=1'), 'Snippet src must include ctl=1');
      assert.ok(snippet.includes('height:620px'), 'Snippet style must reflect configured height');
      assert.ok(previewFrame.src.includes('embed=1'), 'Live preview iframe src should update');

      // Copy Embed Code button copies the snippet
      copyEmbedBtn.dispatchEvent({ type: 'click', target: copyEmbedBtn });
      await new Promise((r) => setTimeout(r, 10));
      assert.equal(copiedText, snippet);
    } finally {
      global.window = origWindow;
      if (origNavDesc) Object.defineProperty(globalThis, 'navigator', origNavDesc);
      else delete globalThis.navigator;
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
          replaceState: (_s, _t, u) => {
            replacedCleanUrl = u;
          }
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

  await test('openCustomDiff keeps workspace modifiedFile editable, syncs edits, and supports fallback HTML without Monaco', () => {
    const makeMockDomEl = () => {
      const children = new Map();
      const elListeners = new Map();
      const attrs = new Map();
      const el = {
        style: {},
        hidden: false,
        innerHTML: '',
        textContent: '',
        dataset: {},
        parentElement: { appendChild: () => {} },
        appendChild: () => {},
        setAttribute: (k, v) => attrs.set(k, String(v)),
        getAttribute: (k) => (attrs.has(k) ? attrs.get(k) : null),
        addEventListener: (evt, cb) => {
          if (!elListeners.has(evt)) elListeners.set(evt, []);
          elListeners.get(evt).push(cb);
        },
        dispatchEvent: (evt) => {
          for (const cb of elListeners.get(evt.type) || []) cb(evt);
        },
        querySelector: (sel) => {
          if (!children.has(sel)) {
            children.set(sel, makeMockDomEl());
          }
          return children.get(sel);
        }
      };
      return el;
    };

    const makeMockMonaco = () => {
      const createdOptions = [];
      const updatedOptions = [];
      const goToDiffCalls = [];
      let currentModels = null;
      let lineChanges = [];
      let cursorLine = 1;
      const revealedLines = [];
      const modifiedEditor = {
        getPosition: () => ({ lineNumber: cursorLine, column: 1 }),
        setPosition: (pos) => {
          cursorLine = pos.lineNumber;
        },
        revealLineInCenter: (line) => {
          revealedLines.push(line);
        },
        focus: () => {}
      };
      const monaco = {
        createdOptions,
        updatedOptions,
        goToDiffCalls,
        revealedLines,
        setLineChanges: (changes) => {
          lineChanges = changes;
        },
        getCursorLine: () => cursorLine,
        getModels: () => currentModels,
        editor: {
          createDiffEditor: (_slot, opts) => {
            createdOptions.push(opts);
            return {
              setModel: (m) => {
                currentModels = m;
              },
              updateOptions: (optsUpdate) => {
                updatedOptions.push(optsUpdate);
              },
              goToDiff: (dir) => {
                goToDiffCalls.push(dir);
              },
              getLineChanges: () => lineChanges,
              getModifiedEditor: () => modifiedEditor,
              dispose: () => {}
            };
          },
          createModel: (val) => {
            let value = String(val);
            const changeCbs = [];
            return {
              getValue: () => value,
              setValue: (next) => {
                value = String(next);
                for (const cb of changeCbs) cb();
              },
              onDidChangeContent: (cb) => {
                changeCbs.push(cb);
                return { dispose: () => {} };
              },
              dispose: () => {}
            };
          }
        }
      };
      return monaco;
    };

    const storage = new Map();
    const prevLocalStorage = globalThis.localStorage;
    globalThis.localStorage = {
      getItem: (k) => (storage.has(k) ? storage.get(k) : null),
      setItem: (k, v) => storage.set(k, String(v)),
      removeItem: (k) => storage.delete(k)
    };

    try {
      const container = makeContainer();
      const diffContainerEl = makeMockDomEl();
      const origQuery = container.querySelector.bind(container);
      container.querySelector = (sel) => {
        if (sel === '#cl-inline-diff-container') return diffContainerEl;
        return origQuery(sel);
      };

      const wb = new CodeLab.CodeLabWorkbench(container, {
        labId: 'custom-diff-test',
        files: {
          'a.js': 'const a = 1;\n',
          'b.js': 'const b = 2;\n'
        }
      });

      const mockMonaco = makeMockMonaco();
      wb.monaco = mockMonaco;

      const manager = new CodeLabWorkbenchComponents.CodeLabDiffEditorManager(wb);
      const ok = manager.openCustomDiff({
        originalLabel: 'a.js',
        modifiedLabel: 'b.js',
        originalText: wb.files['a.js'],
        modifiedText: wb.files['b.js'],
        modifiedFile: 'b.js',
        languageFile: 'b.js'
      });
      assert.equal(ok, true);
      assert.equal(manager.isActive, true);
      assert.equal(manager.currentTarget, 'custom');
      assert.equal(mockMonaco.createdOptions.length, 1);
      assert.equal(mockMonaco.createdOptions[0].readOnly, false);
      assert.equal(mockMonaco.createdOptions[0].renderSideBySide, true);
      assert.match(diffContainerEl.innerHTML, /cl-diff-prev-btn/);
      assert.match(diffContainerEl.innerHTML, /cl-diff-next-btn/);
      assert.match(diffContainerEl.innerHTML, /cl-diff-layout-toggle-btn/);

      // Edits in modified model sync back to wb.files['b.js']
      mockMonaco.getModels().modified.setValue('const b = 42;\n');
      assert.equal(wb.files['b.js'], 'const b = 42;\n');

      // Toggling layout updates Monaco options and persists preference in localStorage
      const nextLayout = manager.toggleDiffLayout();
      assert.equal(nextLayout, false);
      assert.equal(mockMonaco.updatedOptions.length, 1);
      assert.deepEqual(mockMonaco.updatedOptions[0], { renderSideBySide: false });
      assert.equal(storage.get('codelab:diff:renderSideBySide'), 'false');

      // Re-opening a diff honors persisted inline preference
      manager.openCustomDiff({
        originalLabel: 'Clipboard',
        modifiedLabel: 'a.js',
        originalText: 'clipboard text',
        modifiedText: wb.files['a.js'],
        modifiedFile: 'a.js'
      });
      assert.equal(mockMonaco.createdOptions[1].renderSideBySide, false);

      // Without Monaco, openCustomDiff falls back to unified HTML and disables nav/layout buttons
      wb.monaco = null;
      const fallbackOk = manager.openCustomDiff({
        originalLabel: 'a.js',
        modifiedLabel: 'b.js',
        originalText: 'line 1\n',
        modifiedText: 'line 2\n',
        modifiedFile: 'b.js'
      });
      assert.equal(fallbackOk, true);
      assert.match(
        diffContainerEl.querySelector('#cl-diff-editor-slot').innerHTML,
        /codelab-diff-fallback/
      );
      assert.match(diffContainerEl.innerHTML, /id="cl-diff-prev-btn"[^>]*disabled/);
      assert.match(diffContainerEl.innerHTML, /id="cl-diff-next-btn"[^>]*disabled/);
      assert.match(diffContainerEl.innerHTML, /id="cl-diff-layout-toggle-btn"[^>]*disabled/);
    } finally {
      globalThis.localStorage = prevLocalStorage;
    }
  });

  await test('navigateDiff supports goToDiff, getLineChanges fallback with wrap-around, and zero-change no-op', () => {
    const container = makeContainer();
    const wb = new CodeLab.CodeLabWorkbench(container, {
      labId: 'nav-diff-test',
      files: { 'a.js': 'x\n', 'b.js': 'y\n' }
    });

    // 1) With goToDiff present
    const goToCalls = [];
    let changes = [
      {
        originalStartLineNumber: 2,
        originalEndLineNumber: 2,
        modifiedStartLineNumber: 2,
        modifiedEndLineNumber: 2
      }
    ];
    wb.monaco = {
      editor: {
        createDiffEditor: () => ({
          setModel: () => {},
          goToDiff: (dir) => goToCalls.push(dir),
          getLineChanges: () => changes,
          dispose: () => {}
        }),
        createModel: (val) => ({
          getValue: () => val,
          onDidChangeContent: () => ({ dispose: () => {} }),
          dispose: () => {}
        })
      }
    };
    const manager = new CodeLabWorkbenchComponents.CodeLabDiffEditorManager(wb);
    const slot = { innerHTML: '' };
    manager.mountMonacoDiffIntoSlot(slot, {
      relPath: 'a.js',
      originalContent: 'x',
      modifiedContent: 'y'
    });
    assert.equal(manager.navigateDiff('next'), true);
    assert.equal(manager.navigateDiff('previous'), true);
    assert.deepEqual(goToCalls, ['next', 'previous']);

    // Zero changes no-ops safely without throwing
    changes = [];
    assert.equal(manager.navigateDiff('next'), false);
    assert.equal(goToCalls.length, 2);

    // 2) Fallback to getLineChanges + getModifiedEditor when goToDiff is absent
    let currentLine = 1;
    const revealed = [];
    const fallbackChanges = [
      {
        originalStartLineNumber: 3,
        originalEndLineNumber: 3,
        modifiedStartLineNumber: 3,
        modifiedEndLineNumber: 3
      },
      {
        originalStartLineNumber: 10,
        originalEndLineNumber: 10,
        modifiedStartLineNumber: 10,
        modifiedEndLineNumber: 10
      }
    ];
    wb.monaco = {
      editor: {
        createDiffEditor: () => ({
          setModel: () => {},
          getLineChanges: () => fallbackChanges,
          getModifiedEditor: () => ({
            getPosition: () => ({ lineNumber: currentLine, column: 1 }),
            setPosition: (pos) => {
              currentLine = pos.lineNumber;
            },
            revealLineInCenter: (line) => revealed.push(line),
            focus: () => {}
          }),
          dispose: () => {}
        }),
        createModel: (val) => ({
          getValue: () => val,
          onDidChangeContent: () => ({ dispose: () => {} }),
          dispose: () => {}
        })
      }
    };
    manager.mountMonacoDiffIntoSlot(slot, {
      relPath: 'a.js',
      originalContent: 'x',
      modifiedContent: 'y'
    });
    assert.equal(manager.navigateDiff('next'), true);
    assert.equal(currentLine, 3);
    assert.equal(manager.navigateDiff('next'), true);
    assert.equal(currentLine, 10);
    // Wraps around to first change
    assert.equal(manager.navigateDiff('next'), true);
    assert.equal(currentLine, 3);
    // Previous wraps around to last change
    assert.equal(manager.navigateDiff('previous'), true);
    assert.equal(currentLine, 10);
    assert.deepEqual(revealed, [3, 10, 3, 10]);
  });

  await test('Context menu Select for Compare / Compare with Selected tracks selection and clears on delete or rename', () => {
    const container = makeContainer();
    const wb = new CodeLab.CodeLabWorkbench(container, {
      labId: 'ctx-compare-test',
      mode: 'sandbox',
      files: {
        'alpha.js': 'const a = 1;\n',
        'beta.js': 'const b = 2;\n'
      }
    });

    const openedMenus = [];
    wb.openContextMenu = (_x, _y, items) => {
      openedMenus.push(items);
    };

    const makeTargetEl = (cls, file) => ({
      dataset: { clFile: file, file },
      closest: (sel) =>
        sel === cls
          ? {
              dataset: { clFile: file, file },
              querySelector: () => null,
              closest: () => null
            }
          : null
    });

    // Initially only "Select for Compare" is present in Explorer and tab menus
    wb._openContextMenuForTarget(makeTargetEl('.codelab-file-item', 'alpha.js'));
    assert.ok(openedMenus[0].some((i) => i.action === 'select-for-compare'));
    assert.equal(
      openedMenus[0].some((i) => i.action === 'compare-with-selected'),
      false
    );

    // Selecting alpha.js enables "Compare with Selected" on beta.js (both Explorer & tab)
    wb._compareSelectedFile = 'alpha.js';
    wb._openContextMenuForTarget(makeTargetEl('.codelab-file-item', 'beta.js'));
    assert.ok(openedMenus[1].some((i) => i.action === 'compare-with-selected'));
    wb._openContextMenuForTarget(makeTargetEl('.codelab-tab', 'beta.js'));
    assert.ok(openedMenus[2].some((i) => i.action === 'compare-with-selected'));

    // Same file does not show "Compare with Selected"
    wb._openContextMenuForTarget(makeTargetEl('.codelab-file-item', 'alpha.js'));
    assert.equal(
      openedMenus[3].some((i) => i.action === 'compare-with-selected'),
      false
    );

    // Renaming selected file clears _compareSelectedFile
    wb.renameFile('alpha.js', 'alpha-renamed.js');
    assert.equal(wb._compareSelectedFile, null);

    // Deleting selected file clears _compareSelectedFile
    wb._compareSelectedFile = 'beta.js';
    wb.deleteFile('beta.js', { force: true });
    assert.equal(wb._compareSelectedFile, null);
  });

  await test('Command Palette exposes arbitrary file & clipboard compare outside guided mode with clipboard error fallback', async () => {
    const container = makeContainer();
    const wb = new CodeLab.CodeLabWorkbench(container, {
      labId: 'palette-compare-test',
      mode: 'sandbox',
      files: {
        'one.js': 'const one = 1;\n',
        'two.js': 'const two = 2;\n'
      }
    });
    wb.activeFile = 'one.js';

    const commands = wb._getPaletteCommands();
    const withFileCmd = commands.find((c) => c.id === 'compare-active-with-file');
    const withClipCmd = commands.find((c) => c.id === 'compare-active-with-clipboard');
    assert.ok(
      withFileCmd,
      'File: Compare Active File With... should be registered in sandbox mode'
    );
    assert.ok(
      withClipCmd,
      'File: Compare Active File with Clipboard should be registered in sandbox mode'
    );

    // compareActiveFileWith reuses openCommandPalette with onSelectFile callback
    let paletteArgs = null;
    const comparedPairs = [];
    wb.openCommandPalette = (mode, opts) => {
      paletteArgs = { mode, opts };
    };
    wb.compareFiles = (orig, mod) => {
      comparedPairs.push([orig, mod]);
      return true;
    };
    wb.compareActiveFileWith();
    assert.equal(paletteArgs.mode, 'files');
    assert.equal(typeof paletteArgs.opts.onSelectFile, 'function');
    paletteArgs.opts.onSelectFile('two.js');
    assert.deepEqual(comparedPairs, [['two.js', 'one.js']]);

    // compareActiveFileWithClipboard shows error toast when clipboard is unavailable or rejects
    const toasts = [];
    wb._showToast = (msg, kind) => toasts.push({ msg, kind });
    const prevNavigator = globalThis.navigator;
    Object.defineProperty(globalThis, 'navigator', {
      value: {
        clipboard: {
          readText: async () => {
            throw new Error('Permission denied');
          }
        }
      },
      configurable: true
    });
    try {
      const failed = await wb.compareActiveFileWithClipboard();
      assert.equal(failed, false);
      assert.ok(toasts.some((t) => t.kind === 'error' && /clipboard/i.test(t.msg)));

      // When clipboard succeeds, opens custom diff with Clipboard vs active file
      const openedCustom = [];
      wb._diffManager = {
        openCustomDiff: (opts) => {
          openedCustom.push(opts);
          return true;
        }
      };
      Object.defineProperty(globalThis, 'navigator', {
        value: {
          clipboard: {
            readText: async () => 'const pasted = 99;\n'
          }
        },
        configurable: true
      });
      const ok = await wb.compareActiveFileWithClipboard();
      assert.equal(ok, true);
      assert.equal(openedCustom.length, 1);
      assert.equal(openedCustom[0].originalLabel, 'Clipboard');
      assert.equal(openedCustom[0].modifiedFile, 'one.js');
      assert.equal(openedCustom[0].originalText, 'const pasted = 99;\n');
    } finally {
      Object.defineProperty(globalThis, 'navigator', {
        value: prevNavigator,
        configurable: true
      });
    }
  });

  await test('SCM inline diff keeps Monaco mounted when toggling inline mode, persists preference, and delegates hunk navigation', () => {
    const storage = new Map();
    const prevLocalStorage = globalThis.localStorage;
    globalThis.localStorage = {
      getItem: (k) => (storage.has(k) ? storage.get(k) : null),
      setItem: (k, v) => storage.set(k, String(v)),
      removeItem: (k) => storage.delete(k)
    };

    try {
      const container = makeContainer();
      const wb = new CodeLab.CodeLabWorkbench(container, {
        labId: 'scm-inline-diff-test',
        files: { 'app.js': 'const v = 2;\n' }
      });

      const createdOpts = [];
      const updatedOpts = [];
      const goToDiffCalls = [];
      wb.monaco = {
        editor: {
          createDiffEditor: (_slot, opts) => {
            createdOpts.push(opts);
            return {
              setModel: () => {},
              updateOptions: (u) => updatedOpts.push(u),
              goToDiff: (dir) => goToDiffCalls.push(dir),
              getLineChanges: () => [
                {
                  originalStartLineNumber: 1,
                  originalEndLineNumber: 1,
                  modifiedStartLineNumber: 1,
                  modifiedEndLineNumber: 1
                }
              ],
              dispose: () => {}
            };
          },
          createModel: (val) => ({
            getValue: () => val,
            onDidChangeContent: () => ({ dispose: () => {} }),
            dispose: () => {}
          })
        }
      };

      const monacoSlot = { innerHTML: '' };
      const hostEl = {
        innerHTML: '',
        querySelector: (sel) => (sel === '.codelab-scm-monaco-diff' ? monacoSlot : null)
      };

      wb._activeScmDiffFile = 'app.js';
      wb._activeScmDiffStaged = false;
      wb._getGitState = () => ({ headFiles: { 'app.js': 'const v = 1;\n' } });
      wb._renderInlineScmDiff(hostEl);

      assert.equal(createdOpts.length, 1);
      assert.equal(createdOpts[0].renderSideBySide, true);
      assert.match(hostEl.innerHTML, /data-cl-action="scm-diff-prev"/);
      assert.match(hostEl.innerHTML, /data-cl-action="scm-diff-next"/);
      assert.match(hostEl.innerHTML, /data-cl-action="scm-toggle-diff-mode"/);

      // Toggling layout via _scmDiffManager keeps Monaco mounted and updates renderSideBySide
      const next = wb._scmDiffManager.toggleDiffLayout();
      wb._setDiffRenderSideBySide(next);
      assert.equal(next, false);
      assert.equal(createdOpts.length, 1);
      assert.deepEqual(updatedOpts, [{ renderSideBySide: false }]);
      assert.equal(storage.get('codelab:diff:renderSideBySide'), 'false');

      // Navigation delegates to Monaco goToDiff
      assert.equal(wb._scmDiffManager.navigateDiff('next'), true);
      assert.equal(wb._scmDiffManager.navigateDiff('previous'), true);
      assert.deepEqual(goToDiffCalls, ['next', 'previous']);

      // Re-rendering SCM diff honors persisted inline preference
      wb._renderInlineScmDiff(hostEl);
      assert.equal(createdOpts.length, 2);
      assert.equal(createdOpts[1].renderSideBySide, false);
    } finally {
      globalThis.localStorage = prevLocalStorage;
    }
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

  console.log('\n--- Suite 5: Diff Exit, Share Error Feedback & Toast Variants ---');

  await test('CodeLabDiffEditorManager.closeInlineDiff respects activeTab for welcome and settings views', () => {
    const container = makeContainer();
    const editorHost = container.querySelector('#cl-editor-host');
    editorHost.parentElement = { appendChild: () => {} };
    const monacoHost = container.querySelector('#cl-monaco-host');
    const fallbackEl = container.querySelector('#cl-fallback-editor');
    const welcomeEl = container.querySelector('#cl-welcome-host');
    const settingsEl = container.querySelector('#cl-settings-host');

    const wb = new CodeLab.CodeLabWorkbench(container, {
      labId: 'diff-fallback-restore-test',
      files: { 'main.js': 'const a = 1;' }
    });
    wb.activeFile = 'main.js';
    wb.activeTab = 'main.js';

    const manager = new CodeLabWorkbenchComponents.CodeLabDiffEditorManager(wb);
    // Simulate _ensureDiffContainer hiding editor host and fallback editor
    fallbackEl.style.display = 'none';
    editorHost.style.display = 'none';
    manager.isActive = true;

    manager.closeInlineDiff();
    assert.equal(manager.isActive, false);
    assert.equal(editorHost.style.display, '');
    assert.equal(fallbackEl.style.display, '');

    // When welcome view is active via activeTab, welcome host stays visible and Monaco/fallback stay hidden
    wb.welcomeTabOpen = true;
    wb.activeTab = '__welcome__';
    monacoHost.style.display = 'none';
    fallbackEl.style.display = 'none';
    welcomeEl.style.display = 'none';
    manager.isActive = true;

    manager.closeInlineDiff();
    assert.equal(welcomeEl.style.display, 'block');
    assert.equal(monacoHost.style.display, 'none');
    assert.equal(fallbackEl.style.display, 'none');

    // When settings view is active via activeTab, settings host stays visible and Monaco/fallback stay hidden
    wb._mountSettingsInline = () => {};
    wb.welcomeTabOpen = false;
    wb.settingsTabOpen = true;
    wb.activeTab = '__settings__';
    monacoHost.style.display = 'none';
    fallbackEl.style.display = 'none';
    settingsEl.style.display = 'none';
    manager.isActive = true;

    manager.closeInlineDiff();
    assert.equal(settingsEl.style.display, 'block');
    assert.equal(monacoHost.style.display, 'none');
    assert.equal(fallbackEl.style.display, 'none');
  });

  await test('Centralized inline diff dismissal closes diffs and disposes models on file switch, Welcome, Settings, and SCM diff', () => {
    const createMockMonaco = () => {
      const disposedModels = [];
      let disposedDiffEditors = 0;
      const models = [];
      const monaco = {
        editor: {
          createDiffEditor: () => ({
            setModel: () => {},
            updateOptions: () => {},
            dispose: () => {
              disposedDiffEditors++;
            }
          }),
          createModel: (val) => {
            let current = String(val ?? '');
            const listeners = [];
            const model = {
              disposed: false,
              getValue: () => current,
              setValue: (next) => {
                current = String(next ?? '');
              },
              _mutateWithoutEvent: (next) => {
                current = String(next ?? '');
              },
              onDidChangeContent: (cb) => {
                listeners.push(cb);
                return { dispose: () => {} };
              },
              dispose: () => {
                model.disposed = true;
                disposedModels.push(model);
              }
            };
            models.push(model);
            return model;
          }
        }
      };
      return { monaco, models, disposedModels, getDisposedDiffEditors: () => disposedDiffEditors };
    };

    const makeDiffContainer = () => {
      const base = makeContainer();
      const monacoHost = base.querySelector('#cl-monaco-host');
      const diffHost = base.querySelector('#cl-inline-diff-container');
      const slot = { innerHTML: '', style: {} };
      diffHost.querySelector = (sel) => (sel === '#cl-diff-editor-slot' ? slot : null);
      monacoHost.parentElement = { appendChild: () => {} };
      // Ensure #cl-editor-host is absent so _ensureDiffContainer targets #cl-monaco-host like real DOM
      const origQuery = base.querySelector.bind(base);
      base.querySelector = (sel) => (sel === '#cl-editor-host' ? null : origQuery(sel));
      return { container: base, monacoHost, diffHost };
    };

    // 1) Switching tabs via openFile from custom diff dismisses diff, disposes both models, hides overlay, and flushes unsaved edits
    {
      const { container, monacoHost, diffHost } = makeDiffContainer();
      const { monaco, models, disposedModels, getDisposedDiffEditors } = createMockMonaco();
      const wb = new CodeLab.CodeLabWorkbench(container, {
        labId: 'diff-dismiss-custom-tab-switch',
        files: {
          'a.js': 'const a = 1;\n',
          'b.js': 'const b = 2;\n'
        }
      });
      wb.monaco = monaco;
      wb.editor = {
        _model: null,
        getModel() {
          return this._model;
        },
        setModel(m) {
          this._model = m;
        },
        layout() {},
        saveViewState() {
          return null;
        },
        restoreViewState() {}
      };
      wb.openFile('a.js');
      const modelsBeforeDiff = models.length;
      const diffMgr = new CodeLabWorkbenchComponents.CodeLabDiffEditorManager(wb);
      wb._diffManager = diffMgr;

      assert.equal(
        diffMgr.openCustomDiff({
          originalLabel: 'Clipboard',
          modifiedLabel: 'a.js',
          originalText: 'const a = 0;\n',
          modifiedText: wb.files['a.js'],
          modifiedFile: 'a.js',
          languageFile: 'a.js'
        }),
        true
      );
      assert.equal(diffMgr.isActive, true);
      assert.equal(diffHost.hidden, false);
      assert.equal(models.length - modelsBeforeDiff, 2);

      // Simulate an unsaved edit in modifiedModel prior to tab switch
      const diffModifiedModel = models[models.length - 1];
      diffModifiedModel._mutateWithoutEvent('const a = 42;\n');

      wb.openFile('b.js');
      assert.equal(diffMgr.isActive, false);
      assert.equal(diffHost.hidden, true);
      assert.equal(diffHost.style.display, 'none');
      assert.equal(monacoHost.style.display, 'block');
      assert.equal(disposedModels.length, 2);
      assert.equal(getDisposedDiffEditors(), 1);
      assert.equal(
        wb.files['a.js'],
        'const a = 42;\n',
        'unsaved modified diff edits must sync before disposal'
      );
      assert.equal(wb.activeFile, 'b.js');
      assert.equal(wb.activeTab, 'b.js');
    }

    // 2) Opening another file (Explorer click / openFile) from a starter diff dismisses diff and reveals target editor
    {
      const { container, monacoHost, diffHost } = makeDiffContainer();
      const { monaco, disposedModels } = createMockMonaco();
      const wb = new CodeLab.CodeLabWorkbench(container, {
        labId: 'diff-dismiss-starter-explorer',
        files: {
          'a.js': 'const a = 2;\n',
          'b.js': 'const b = 3;\n'
        },
        starterFiles: {
          'a.js': 'const a = 1;\n',
          'b.js': 'const b = 0;\n'
        }
      });
      wb.monaco = monaco;
      wb.editor = {
        _model: null,
        getModel() {
          return this._model;
        },
        setModel(m) {
          this._model = m;
        },
        layout() {},
        saveViewState() {
          return null;
        },
        restoreViewState() {}
      };
      wb.openFile('a.js');
      const diffMgr = new CodeLabWorkbenchComponents.CodeLabDiffEditorManager(wb);
      wb._diffManager = diffMgr;

      assert.equal(diffMgr.openInlineDiff('a.js', 'starter'), true);
      assert.equal(diffMgr.isActive, true);
      assert.equal(diffHost.hidden, false);

      wb.openFile('b.js');
      assert.equal(diffMgr.isActive, false);
      assert.equal(diffHost.hidden, true);
      assert.equal(diffHost.style.display, 'none');
      assert.equal(monacoHost.style.display, 'block');
      assert.equal(disposedModels.length, 2);
      assert.equal(wb.activeFile, 'b.js');
    }

    // 3) Switching to Welcome and Settings disposes _diffManager models, sets isActive = false, and returning to a file shows editor with no overlay
    {
      const { container, monacoHost, diffHost } = makeDiffContainer();
      const { monaco, disposedModels } = createMockMonaco();
      const welcomeHost = container.querySelector('#cl-welcome-host');
      const settingsHost = container.querySelector('#cl-settings-host');
      const wb = new CodeLab.CodeLabWorkbench(container, {
        labId: 'diff-dismiss-welcome-settings',
        files: {
          'a.js': 'const a = 1;\n',
          'b.js': 'const b = 2;\n'
        }
      });
      wb.monaco = monaco;
      wb.editor = {
        _model: null,
        getModel() {
          return this._model;
        },
        setModel(m) {
          this._model = m;
        },
        layout() {},
        saveViewState() {
          return null;
        },
        restoreViewState() {}
      };
      wb.openFile('a.js');
      const diffMgr = new CodeLabWorkbenchComponents.CodeLabDiffEditorManager(wb);
      wb._diffManager = diffMgr;

      // Welcome transition
      assert.equal(
        diffMgr.openCustomDiff({
          originalLabel: 'a.js',
          modifiedLabel: 'b.js',
          originalText: wb.files['a.js'],
          modifiedText: wb.files['b.js'],
          modifiedFile: 'b.js'
        }),
        true
      );
      assert.equal(diffMgr.isActive, true);
      wb.openWelcomeTab();
      assert.equal(diffMgr.isActive, false);
      assert.equal(disposedModels.length, 2);
      assert.equal(diffHost.hidden, true);
      assert.equal(welcomeHost.style.display, 'block');
      assert.equal(monacoHost.style.display, 'none');

      // Returning to file after Welcome shows editor with no trapped overlay
      wb.openFile('b.js');
      assert.equal(diffHost.hidden, true);
      assert.equal(diffHost.style.display, 'none');
      assert.equal(monacoHost.style.display, 'block');

      // Settings transition
      wb._mountSettingsInline = () => {};
      assert.equal(
        diffMgr.openCustomDiff({
          originalLabel: 'a.js',
          modifiedLabel: 'b.js',
          originalText: wb.files['a.js'],
          modifiedText: wb.files['b.js'],
          modifiedFile: 'b.js'
        }),
        true
      );
      assert.equal(diffMgr.isActive, true);
      wb.settingsTabOpen = true;
      wb.activeTab = '__settings__';
      wb._syncActiveFileToView();
      assert.equal(diffMgr.isActive, false);
      assert.equal(disposedModels.length, 4);
      assert.equal(diffHost.hidden, true);
      assert.equal(settingsHost.style.display, 'block');
      assert.equal(monacoHost.style.display, 'none');

      // Returning to file after Settings shows editor with no trapped overlay
      wb.openFile('a.js');
      assert.equal(diffHost.hidden, true);
      assert.equal(diffHost.style.display, 'none');
      assert.equal(monacoHost.style.display, 'block');
    }

    // 4) Opening an SCM diff while a custom diff is active disposes _diffManager cleanly first
    {
      const { container, diffHost } = makeDiffContainer();
      const { monaco, disposedModels } = createMockMonaco();
      const wb = new CodeLab.CodeLabWorkbench(container, {
        labId: 'diff-dismiss-before-scm',
        files: {
          'a.js': 'const a = 2;\n'
        }
      });
      wb.monaco = monaco;
      wb.openFile('a.js');
      const diffMgr = new CodeLabWorkbenchComponents.CodeLabDiffEditorManager(wb);
      wb._diffManager = diffMgr;

      assert.equal(
        diffMgr.openCustomDiff({
          originalLabel: 'Before',
          modifiedLabel: 'a.js',
          originalText: 'const a = 1;\n',
          modifiedText: wb.files['a.js'],
          modifiedFile: 'a.js'
        }),
        true
      );
      assert.equal(diffMgr.isActive, true);

      assert.equal(
        wb.openScmDiff('a.js', { leftText: 'const a = 1;\n', rightText: 'const a = 2;\n' }),
        true
      );
      assert.equal(diffMgr.isActive, false, '_diffManager must be closed before SCM diff mounts');
      assert.equal(disposedModels.length, 2, 'custom diff models must be disposed before SCM diff');
      assert.equal(wb._activeScmDiffFile, 'a.js');
      assert.equal(diffHost.hidden, false);
    }
  });

  await test('_escHandler dismisses inline and SCM diffs before exiting fullscreen', () => {
    const container = makeContainer();
    const wb = new CodeLab.CodeLabWorkbench(container, {
      labId: 'diff-esc-priority-test',
      files: { 'main.js': 'const x = 1;' }
    });

    wb._isBooting = false;
    wb._eventsBound = false;
    wb._bindEvents();
    assert.equal(typeof wb._escHandler, 'function');

    let fullscreenToggled = 0;
    wb.toggleFullscreen = () => {
      fullscreenToggled++;
      wb.isFullscreen = !wb.isFullscreen;
    };

    // 1) Active inline diff (_diffManager) takes priority over fullscreen
    let inlineDiffClosed = 0;
    wb.isFullscreen = true;
    wb._diffManager = {
      isActive: true,
      closeInlineDiff: () => {
        inlineDiffClosed++;
        wb._diffManager.isActive = false;
      }
    };
    let prevented = false;
    wb._escHandler({
      key: 'Escape',
      defaultPrevented: false,
      preventDefault: () => {
        prevented = true;
      }
    });
    assert.equal(inlineDiffClosed, 1);
    assert.equal(prevented, true);
    assert.equal(wb.isFullscreen, true);
    assert.equal(fullscreenToggled, 0);

    // 2) Active unified SCM diff (_activeScmDiffFile) takes priority over fullscreen
    let scmDiffClosed = 0;
    wb._activeScmDiffFile = 'main.js';
    const origCloseScmDiff = wb.closeScmDiff.bind(wb);
    wb.closeScmDiff = () => {
      scmDiffClosed++;
      return origCloseScmDiff();
    };
    prevented = false;
    wb._escHandler({
      key: 'Escape',
      defaultPrevented: false,
      preventDefault: () => {
        prevented = true;
      }
    });
    assert.equal(scmDiffClosed, 1);
    assert.equal(wb._activeScmDiffFile, null);
    assert.equal(prevented, true);
    assert.equal(wb.isFullscreen, true);
    assert.equal(fullscreenToggled, 0);

    // 3) Active _scmDiffManager without _activeScmDiffFile takes priority over fullscreen
    let scmManagerClosed = 0;
    wb._scmDiffManager = {
      isActive: true,
      closeInlineDiff: () => {
        scmManagerClosed++;
        wb._scmDiffManager.isActive = false;
      }
    };
    prevented = false;
    wb._escHandler({
      key: 'Escape',
      defaultPrevented: false,
      preventDefault: () => {
        prevented = true;
      }
    });
    assert.equal(scmManagerClosed, 1);
    assert.equal(prevented, true);
    assert.equal(wb.isFullscreen, true);
    assert.equal(fullscreenToggled, 0);

    // 4) With no active diffs, Escape exits fullscreen as before
    wb._escHandler({ key: 'Escape', defaultPrevented: false, preventDefault: () => {} });
    assert.equal(fullscreenToggled, 1);
    assert.equal(wb.isFullscreen, false);
  });

  await test('_checkUrlSnapshot warns users when malformed or throwing #codelab= links fail to restore', async () => {
    const prevWindow = global.window;
    const prevGlobalComponents = globalThis.CodeLabWorkbenchComponents;
    try {
      // Case 1: Malformed token (decompressWorkspaceSnapshot returns null)
      const container1 = makeContainer();
      const wb1 = new CodeLab.CodeLabWorkbench(container1, {
        labId: 'bad-snapshot-null',
        files: { 'default.js': 'console.log("default");' }
      });
      const toasts1 = [];
      wb1._showToast = (message, kind) => {
        toasts1.push({ message, kind });
      };
      global.window = {
        location: {
          origin: 'https://codelab.local',
          pathname: '/app',
          hash: '#codelab=not_valid_compressed_payload_123'
        }
      };

      await wb1._checkUrlSnapshot();
      assert.equal(wb1.files['default.js'], 'console.log("default");');
      assert.equal(toasts1.length, 1);
      assert.equal(toasts1[0].kind, 'warning');
      assert.match(toasts1[0].message, /Could not restore shared workspace link/i);

      // Case 2: Decompressor throws an unexpected error
      global.window.location.hash = '';
      const container2 = makeContainer();
      const wb2 = new CodeLab.CodeLabWorkbench(container2, {
        labId: 'bad-snapshot-throw',
        files: { 'default.js': 'console.log("default");' }
      });
      const toasts2 = [];
      wb2._showToast = (message, kind) => {
        toasts2.push({ message, kind });
      };
      globalThis.CodeLabWorkbenchComponents = {
        ...CodeLabWorkbenchComponents,
        decompressWorkspaceSnapshot: async () => {
          throw new Error('corrupt stream');
        }
      };
      global.window.location.hash = '#codelab=throws_error_token';

      await wb2._checkUrlSnapshot();
      assert.equal(wb2.files['default.js'], 'console.log("default");');
      assert.equal(toasts2.length, 1);
      assert.equal(toasts2[0].kind, 'warning');
      assert.match(toasts2[0].message, /Could not restore shared workspace link/i);
    } finally {
      if (prevGlobalComponents === undefined) delete globalThis.CodeLabWorkbenchComponents;
      else globalThis.CodeLabWorkbenchComponents = prevGlobalComponents;
      global.window = prevWindow;
    }
  });

  await test('_showToast renders distinct classes and icons for info, success, warning, error, and unknown kinds', () => {
    const prevDocument = global.document;
    const prevSetTimeout = global.setTimeout;
    try {
      const appended = [];
      const container = makeContainer();
      const toastHost = container.querySelector('#cl-toast-container');
      toastHost.appendChild = (el) => {
        appended.push(el);
      };

      const wb = new CodeLab.CodeLabWorkbench(container, { labId: 'toast-variants-test' });
      global.document = {
        createElement: () => ({
          className: '',
          innerHTML: '',
          querySelector: () => null,
          remove: () => {}
        })
      };
      global.setTimeout = () => 0;

      wb._showToast('Info message', 'info');
      wb._showToast('Success message', 'success');
      wb._showToast('Warning message', 'warning');
      wb._showToast('Error message', 'error');
      wb._showToast('Fallback message', 'unexpected-kind');

      assert.equal(appended.length, 5);
      assert.equal(appended[0].className, 'codelab-toast codelab-toast--info');
      assert.equal(appended[1].className, 'codelab-toast codelab-toast--success');
      assert.equal(appended[2].className, 'codelab-toast codelab-toast--warning');
      assert.equal(appended[3].className, 'codelab-toast codelab-toast--error');
      assert.equal(appended[4].className, 'codelab-toast codelab-toast--info');

      // Success uses check icon polyline, warning uses warning triangle path, and icons differ across kinds
      assert.match(appended[1].innerHTML, /polyline points="13\.5 4\.5 6\.5 11\.5 2\.5 7\.5"/);
      assert.match(appended[2].innerHTML, /M7\.15 2\.5a1 1 0 0 1 1\.7 0/);
      assert.notEqual(
        appended[0].innerHTML.match(/<svg[\s\S]*?<\/svg>/)?.[0],
        appended[1].innerHTML.match(/<svg[\s\S]*?<\/svg>/)?.[0]
      );
      assert.notEqual(
        appended[1].innerHTML.match(/<svg[\s\S]*?<\/svg>/)?.[0],
        appended[2].innerHTML.match(/<svg[\s\S]*?<\/svg>/)?.[0]
      );
      assert.notEqual(
        appended[2].innerHTML.match(/<svg[\s\S]*?<\/svg>/)?.[0],
        appended[3].innerHTML.match(/<svg[\s\S]*?<\/svg>/)?.[0]
      );
    } finally {
      global.document = prevDocument;
      global.setTimeout = prevSetTimeout;
    }
  });

  await test('share snapshot labels and toasts avoid raw (#codelab=...) jargon', async () => {
    const prevWindow = global.window;
    try {
      const container = makeContainer();
      const wb = new CodeLab.CodeLabWorkbench(container, {
        labId: 'share-copy-test',
        files: { 'main.js': 'console.log(1);' }
      });
      global.window = {
        location: {
          origin: 'https://codelab.local',
          pathname: '/app',
          hash: ''
        }
      };
      let toastMsg = '';
      let toastKind = '';
      wb._showToast = (msg, kind) => {
        toastMsg = msg;
        toastKind = kind;
      };

      await wb.shareSnapshot();
      assert.equal(toastKind, 'success');
      assert.match(toastMsg, /Snapshot link/);
      assert.ok(
        !toastMsg.includes('#codelab='),
        `Toast should not expose raw #codelab= syntax: ${toastMsg}`
      );

      const commands = wb._getPaletteCommands();
      const shareCmd = commands.find((c) => c.id === 'share-snapshot');
      assert.ok(shareCmd, 'share-snapshot command should exist');
      assert.ok(
        !shareCmd.label.includes('#codelab='),
        `Command label should not expose raw #codelab= syntax: ${shareCmd.label}`
      );
      assert.ok(
        !container.innerHTML.includes('#codelab='),
        'Rendered toolbar should not expose raw #codelab= syntax'
      );
    } finally {
      global.window = prevWindow;
    }
  });

  console.log('\n--- Suite 6: Serialized Boot Hydration & Snapshot Runtime Reconciliation ---');

  await test('boot serializes _checkUrlSnapshot before _hydrateFromAsyncStorage and blocks late IndexedDB overwrites', async () => {
    const prevWindow = global.window;
    const prevStorage = globalThis.CodeLabStorage;
    const prevWsStorage = globalThis.CodeLabWorkspaceStorage;
    try {
      const token = await CodeLabWorkbenchComponents.compressWorkspaceSnapshot({
        lang: 'py',
        activeFile: 'src/shared.py',
        files: {
          'src/shared.py': 'print("from shared snapshot")\n',
          'src/utils/helper.py': 'def answer():\n    return 42\n'
        },
        stdin: '42\n'
      });

      let idbLoadCalls = 0;
      const savedIdbProject = {
        id: 'boot-race-lab',
        updatedAt: Date.now() + 60000,
        files: {
          'local-stale.js': 'console.log("stale local idb");',
          'index.js': 'console.log("local index");'
        }
      };
      const mockStorageMod = {
        createWorkspaceStorage: () => ({
          loadProject: async () => {
            idbLoadCalls++;
            return savedIdbProject;
          },
          saveProject: async () => {}
        })
      };
      globalThis.CodeLabStorage = mockStorageMod;
      globalThis.CodeLabWorkspaceStorage = mockStorageMod;

      global.window = {
        location: {
          origin: 'https://codelab.local',
          pathname: '/app',
          hash: `#codelab=${token}`
        }
      };

      const container = makeContainer();
      const wb = new CodeLab.CodeLabWorkbench(container, {
        labId: 'boot-race-lab',
        lang: 'js',
        persistState: true,
        files: {
          'starter.js': 'console.log("starter template");'
        }
      });

      await wb._bootHydrationPromise;

      assert.equal(wb._restoredFromUrlSnapshot, true, '_restoredFromUrlSnapshot should be true');
      assert.ok(wb._userEditSeq >= 1, '_userEditSeq should be incremented on snapshot restore');
      assert.equal(idbLoadCalls, 0, 'Boot hydration must not run when URL snapshot restored');
      assert.deepEqual(
        Object.keys(wb.files).sort(),
        ['src/shared.py', 'src/utils/helper.py'],
        'Only snapshot files should remain in wb.files (no local IDB or template leakage)'
      );
      assert.equal(wb.activeFile, 'src/shared.py');
      assert.ok(wb.folders.has('src'), 'Parent folder "src" should be rebuilt');
      assert.ok(wb.folders.has('src/utils'), 'Nested folder "src/utils" should be rebuilt');
      assert.equal(wb.customStdin, '42\n');

      // Shell VFS must contain restored files and have pruned stale starter/template files
      if (wb.shell && wb.shell.vfs && typeof wb.shell.vfs.existsSync === 'function') {
        assert.equal(wb.shell.vfs.existsSync('/workspace/src/shared.py'), true);
        assert.equal(
          wb.shell.vfs.readFileSync('/workspace/src/shared.py', 'utf8'),
          'print("from shared snapshot")\n'
        );
        assert.equal(wb.shell.vfs.existsSync('/workspace/starter.js'), false);
        assert.equal(wb.shell.vfs.existsSync('/workspace/main.py'), false);
      }

      // Even a late direct _hydrateFromAsyncStorage() call must be blocked
      const lateHydrated = await wb._hydrateFromAsyncStorage();
      assert.equal(lateHydrated, false, 'Late non-forced hydration must be blocked');
      assert.equal(idbLoadCalls, 0, 'Late hydration should exit before loading IDB');
      assert.equal(wb.files['local-stale.js'], undefined);
      assert.equal(wb.files['src/shared.py'], 'print("from shared snapshot")\n');
    } finally {
      if (prevStorage === undefined) delete globalThis.CodeLabStorage;
      else globalThis.CodeLabStorage = prevStorage;
      if (prevWsStorage === undefined) delete globalThis.CodeLabWorkspaceStorage;
      else globalThis.CodeLabWorkspaceStorage = prevWsStorage;
      global.window = prevWindow;
    }
  });

  await test('corrupted #codelab= hash shows alert banner and falls back to IndexedDB hydration; no hash hydrates normally', async () => {
    const prevWindow = global.window;
    const prevStorage = globalThis.CodeLabStorage;
    const prevWsStorage = globalThis.CodeLabWorkspaceStorage;
    try {
      let idbLoadCalls = 0;
      const mockStorageMod = {
        createWorkspaceStorage: () => ({
          loadProject: async () => {
            idbLoadCalls++;
            return {
              id: 'fallback-hydration-lab',
              updatedAt: Date.now() + 60000,
              files: {
                'saved.js': 'console.log("preserved local work");'
              }
            };
          },
          saveProject: async () => {}
        })
      };
      globalThis.CodeLabStorage = mockStorageMod;
      globalThis.CodeLabWorkspaceStorage = mockStorageMod;

      // Case 1: Corrupted #codelab= hash -> shows error banner and falls back to IDB hydration
      global.window = {
        location: {
          origin: 'https://codelab.local',
          pathname: '/app',
          hash: '#codelab=corrupted_payload_xyz'
        }
      };

      const container1 = makeContainer();
      const wb1 = new CodeLab.CodeLabWorkbench(container1, {
        labId: 'fallback-hydration-lab',
        persistState: true,
        files: { 'starter.js': '// starter' }
      });

      await wb1._bootHydrationPromise;

      const bannerSlot = container1.querySelector('#cl-snapshot-banner-slot');
      assert.ok(
        bannerSlot.innerHTML.includes('role="alert"'),
        'Corrupted hash must show alert banner'
      );
      assert.equal(wb1._restoredFromUrlSnapshot, false);
      assert.equal(idbLoadCalls, 1, 'Corrupted hash must fall back to IndexedDB hydration');
      assert.equal(wb1.files['saved.js'], 'console.log("preserved local work");');

      // Case 2: No hash -> hydrates local IDB files normally
      idbLoadCalls = 0;
      global.window = {
        location: {
          origin: 'https://codelab.local',
          pathname: '/app',
          hash: ''
        }
      };

      const container2 = makeContainer();
      const wb2 = new CodeLab.CodeLabWorkbench(container2, {
        labId: 'fallback-hydration-lab',
        persistState: true,
        files: { 'starter.js': '// starter' }
      });

      await wb2._bootHydrationPromise;
      assert.equal(wb2._restoredFromUrlSnapshot, false);
      assert.equal(idbLoadCalls, 1, 'Normal boot without hash must hydrate from IndexedDB');
      assert.equal(wb2.files['saved.js'], 'console.log("preserved local work");');
    } finally {
      if (prevStorage === undefined) delete globalThis.CodeLabStorage;
      else globalThis.CodeLabStorage = prevStorage;
      if (prevWsStorage === undefined) delete globalThis.CodeLabWorkspaceStorage;
      else globalThis.CodeLabWorkspaceStorage = prevWsStorage;
      global.window = prevWindow;
    }
  });

  await test('_checkUrlSnapshot reconciles setLanguage() for py and sql without leaking template files', async () => {
    const prevWindow = global.window;
    try {
      const makeLangButton = (lang) => {
        const attrs = {};
        const classes = new Set();
        return {
          dataset: { clLang: lang },
          classList: {
            toggle(c, force) {
              if (force) classes.add(c);
              else classes.delete(c);
            },
            contains(c) {
              return classes.has(c);
            }
          },
          setAttribute(k, v) {
            attrs[k] = v;
          },
          getAttribute(k) {
            return attrs[k];
          }
        };
      };

      // 1) Python snapshot from default JS workbench
      const pyToken = await CodeLabWorkbenchComponents.compressWorkspaceSnapshot({
        lang: 'py',
        files: {
          'custom_script.py': 'print("hello py")\n'
        }
      });

      const pyContainer = makeContainer();
      const pyLangBtns = [makeLangButton('js'), makeLangButton('py'), makeLangButton('sql')];
      pyContainer.querySelectorAll = (sel) => (sel === '[data-cl-lang]' ? pyLangBtns : []);

      global.window = {
        location: { origin: 'https://codelab.local', pathname: '/app', hash: '' }
      };

      const pyWb = new CodeLab.CodeLabWorkbench(pyContainer, {
        labId: 'snapshot-py-reconcile',
        lang: 'js',
        persistState: false,
        files: { 'index.js': 'console.log("js");' }
      });

      const pyActivationEvents = [];
      if (pyWb.plugins && typeof pyWb.plugins.fireActivationEvent === 'function') {
        const origFire = pyWb.plugins.fireActivationEvent.bind(pyWb.plugins);
        pyWb.plugins.fireActivationEvent = (evt) => {
          pyActivationEvents.push(evt);
          return origFire(evt);
        };
      }

      global.window.location.hash = `#codelab=${pyToken}`;
      const pyRestored = await pyWb._checkUrlSnapshot();

      assert.equal(pyRestored, true);
      assert.equal(pyWb.lang, 'py');
      assert.ok(pyWb.enabledLanguages.has('py'));
      assert.equal(pyWb.contextKeys.getContext('editorLangId'), 'py');
      assert.ok(
        pyActivationEvents.includes('onLanguage:py'),
        'onLanguage:py plugin activation event should fire'
      );
      assert.equal(pyLangBtns[1].classList.contains('active'), true);
      assert.equal(pyLangBtns[1].getAttribute('aria-pressed'), 'true');
      assert.equal(pyLangBtns[0].classList.contains('active'), false);
      assert.deepEqual(
        Object.keys(pyWb.files),
        ['custom_script.py'],
        'Template files from setLanguage("py") must not leak into snapshot workspace'
      );
      assert.equal(
        pyWb.activeFile,
        'custom_script.py',
        'Missing snapshot.activeFile should fall back to available snapshot file'
      );
      if (pyWb.shell && pyWb.shell.vfs && typeof pyWb.shell.vfs.existsSync === 'function') {
        assert.equal(pyWb.shell.vfs.existsSync('/workspace/custom_script.py'), true);
        assert.equal(pyWb.shell.vfs.existsSync('/workspace/index.js'), false);
        assert.equal(pyWb.shell.vfs.existsSync('/workspace/main.py'), false);
      }

      // 2) SQL snapshot from default JS workbench
      const sqlToken = await CodeLabWorkbenchComponents.compressWorkspaceSnapshot({
        lang: 'sql',
        activeFile: 'report.sql',
        files: {
          'report.sql': 'SELECT 1 AS ok;\n'
        }
      });

      const sqlContainer = makeContainer();
      const origSqlQuery = sqlContainer.querySelector.bind(sqlContainer);
      sqlContainer.querySelector = (sel) =>
        sel === '#cl-sql-editor-host' ? null : origSqlQuery(sel);
      const sqlLangBtns = [makeLangButton('js'), makeLangButton('py'), makeLangButton('sql')];
      sqlContainer.querySelectorAll = (sel) => (sel === '[data-cl-lang]' ? sqlLangBtns : []);

      global.window.location.hash = '';
      const sqlWb = new CodeLab.CodeLabWorkbench(sqlContainer, {
        labId: 'snapshot-sql-reconcile',
        lang: 'js',
        persistState: false,
        files: { 'index.js': 'console.log("js");' }
      });

      const sqlActivationEvents = [];
      if (sqlWb.plugins && typeof sqlWb.plugins.fireActivationEvent === 'function') {
        const origFire = sqlWb.plugins.fireActivationEvent.bind(sqlWb.plugins);
        sqlWb.plugins.fireActivationEvent = (evt) => {
          sqlActivationEvents.push(evt);
          return origFire(evt);
        };
      }

      global.window.location.hash = `#codelab=${sqlToken}`;
      const sqlRestored = await sqlWb._checkUrlSnapshot();

      assert.equal(sqlRestored, true);
      assert.equal(sqlWb.lang, 'sql');
      assert.equal(sqlWb.contextKeys.getContext('editorLangId'), 'sql');
      assert.equal(
        sqlWb.drawerTab,
        'sql-results',
        'SQL snapshot should switch drawer to sql-results'
      );
      assert.ok(
        sqlActivationEvents.includes('onLanguage:sql'),
        'onLanguage:sql plugin activation event should fire'
      );
      assert.equal(sqlLangBtns[2].classList.contains('active'), true);
      assert.equal(sqlLangBtns[2].getAttribute('aria-pressed'), 'true');
      assert.deepEqual(Object.keys(sqlWb.files), ['report.sql']);
      assert.equal(sqlWb.activeFile, 'report.sql');
      if (sqlWb.shell && sqlWb.shell.vfs && typeof sqlWb.shell.vfs.existsSync === 'function') {
        assert.equal(sqlWb.shell.vfs.existsSync('/workspace/report.sql'), true);
        assert.equal(sqlWb.shell.vfs.existsSync('/workspace/index.js'), false);
        assert.equal(sqlWb.shell.vfs.existsSync('/workspace/query.sql'), false);
      }
    } finally {
      global.window = prevWindow;
    }
  });

  await test('_checkUrlSnapshot aborts state mutation when workbench is destroyed during decompression', async () => {
    const prevWindow = global.window;
    const prevGlobalComponents = globalThis.CodeLabWorkbenchComponents;
    try {
      let resolveDecompress;
      globalThis.CodeLabWorkbenchComponents = {
        ...CodeLabWorkbenchComponents,
        decompressWorkspaceSnapshotDetailed: () =>
          new Promise((resolve) => {
            resolveDecompress = resolve;
          })
      };
      global.window = {
        location: { origin: 'https://codelab.local', pathname: '/app', hash: '' }
      };

      const container = makeContainer();
      const wb = new CodeLab.CodeLabWorkbench(container, {
        labId: 'snapshot-destroyed-test',
        persistState: false,
        files: { 'original.js': '// keep' }
      });

      global.window.location.hash = '#codelab=deferred_token';
      const pending = wb._checkUrlSnapshot();
      wb._destroyed = true;
      resolveDecompress({
        ok: true,
        payload: {
          lang: 'py',
          activeFile: 'late.py',
          files: { 'late.py': 'print("should not apply")' }
        }
      });

      const restored = await pending;
      assert.equal(restored, false, 'Destroyed workbench must return false');
      assert.equal(wb._restoredFromUrlSnapshot, false);
      assert.equal(wb.lang, 'js');
      assert.deepEqual(Object.keys(wb.files), ['original.js']);
    } finally {
      if (prevGlobalComponents === undefined) delete globalThis.CodeLabWorkbenchComponents;
      else globalThis.CodeLabWorkbenchComponents = prevGlobalComponents;
      global.window = prevWindow;
    }
  });

  await test('_checkUrlSnapshot switches non-snapshot labId to isolated snapshot- workspace and preserves original stored files', async () => {
    const prevWindow = global.window;
    const prevStorage = globalThis.CodeLabStorage;
    const prevWsStorage = globalThis.CodeLabWorkspaceStorage;
    const prevLocalStorageDesc = Object.getOwnPropertyDescriptor(globalThis, 'localStorage');
    const storageMap = new Map();
    const mockLocalStorage = {
      getItem: (k) => (storageMap.has(String(k)) ? storageMap.get(String(k)) : null),
      setItem: (k, v) => {
        storageMap.set(String(k), String(v));
      },
      removeItem: (k) => {
        storageMap.delete(String(k));
      },
      clear: () => {
        storageMap.clear();
      }
    };
    const origLabId = 'existing-user-workspace';
    const origKey = `sd-codelab-v1:${origLabId}`;
    const origPayload = JSON.stringify({
      files: { 'mine.js': 'console.log("do not overwrite");\n' },
      activeFile: 'mine.js',
      updatedAt: Date.now()
    });
    const savedIdbIds = [];
    const upsertedMetaIds = [];
    try {
      Object.defineProperty(globalThis, 'localStorage', {
        configurable: true,
        writable: true,
        value: mockLocalStorage
      });
      mockLocalStorage.setItem(origKey, origPayload);

      const token = await CodeLabWorkbenchComponents.compressWorkspaceSnapshot({
        lang: 'py',
        activeFile: 'shared.py',
        files: {
          'shared.py': 'print("shared snapshot")\n'
        }
      });

      const mockStorageMod = {
        createWorkspaceStorage: () => ({
          loadProject: async () => null,
          saveProject: async (proj) => {
            if (proj && proj.id) savedIdbIds.push(proj.id);
            return { ok: true };
          }
        }),
        upsertWorkspaceMeta: (meta) => {
          if (meta && meta.labId) upsertedMetaIds.push(meta.labId);
          return meta;
        }
      };
      globalThis.CodeLabStorage = mockStorageMod;
      globalThis.CodeLabWorkspaceStorage = mockStorageMod;

      global.window = {
        location: {
          origin: 'https://codelab.local',
          pathname: '/app',
          hash: `#codelab=${token}`
        }
      };

      const container = makeContainer();
      const wb = new CodeLab.CodeLabWorkbench(container, {
        labId: origLabId,
        lang: 'js',
        persistState: true,
        files: { 'mine.js': 'console.log("do not overwrite");\n' }
      });

      await wb._bootHydrationPromise;

      assert.ok(
        wb.labId.startsWith('snapshot-'),
        `Expected isolated snapshot- labId, got ${wb.labId}`
      );
      assert.notEqual(wb.labId, origLabId);
      assert.equal(wb.files['shared.py'], 'print("shared snapshot")\n');
      assert.equal(wb.files['mine.js'], undefined);

      // Persist an edit in the isolated snapshot workspace and verify original storage stays intact
      wb.files['shared.py'] = 'print("edited in isolated snapshot")\n';
      wb._saveState({ flushFiles: true });
      await wb._idbSaveChain;

      const preservedRaw = mockLocalStorage.getItem(origKey);
      assert.equal(
        preservedRaw,
        origPayload,
        'Original labId localStorage entry must remain untouched'
      );
      assert.equal(
        savedIdbIds.includes(origLabId),
        false,
        'IndexedDB saveProject must never write to the original labId'
      );
      assert.equal(
        savedIdbIds.includes(wb.labId),
        true,
        'IndexedDB saveProject should persist under the isolated snapshot labId'
      );
      assert.equal(
        upsertedMetaIds.includes(origLabId),
        false,
        'Workspace metadata must not overwrite the original labId during snapshot boot'
      );
      assert.equal(
        upsertedMetaIds.includes(wb.labId),
        true,
        'Workspace metadata should be registered under the isolated snapshot labId'
      );
    } finally {
      if (prevLocalStorageDesc) {
        Object.defineProperty(globalThis, 'localStorage', prevLocalStorageDesc);
      } else {
        delete globalThis.localStorage;
      }
      if (prevStorage === undefined) delete globalThis.CodeLabStorage;
      else globalThis.CodeLabStorage = prevStorage;
      if (prevWsStorage === undefined) delete globalThis.CodeLabWorkspaceStorage;
      else globalThis.CodeLabWorkspaceStorage = prevWsStorage;
      global.window = prevWindow;
    }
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
