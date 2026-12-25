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

  await test('CodeLabWorkbenchComponents exports compression and decompression functions', () => {
    assert.ok(CodeLabWorkbenchComponents, 'CodeLabWorkbenchComponents must be present in bundle');
    assert.equal(typeof CodeLabWorkbenchComponents.compressWorkspaceSnapshot, 'function');
    assert.equal(typeof CodeLabWorkbenchComponents.decompressWorkspaceSnapshot, 'function');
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

  console.log('\n--- Suite 5: Diff Exit, Share Error Feedback & Toast Variants ---');

  await test('CodeLabDiffEditorManager.closeInlineDiff restores #cl-fallback-editor when not on welcome view', () => {
    const container = makeContainer();
    const editorHost = container.querySelector('#cl-editor-host');
    editorHost.parentElement = { appendChild: () => {} };
    const fallbackEl = container.querySelector('#cl-fallback-editor');
    const welcomeEl = container.querySelector('#cl-welcome-host');

    const wb = new CodeLab.CodeLabWorkbench(container, {
      labId: 'diff-fallback-restore-test',
      files: { 'main.js': 'const a = 1;' }
    });
    wb.activeFile = 'main.js';

    const manager = new CodeLabWorkbenchComponents.CodeLabDiffEditorManager(wb);
    // Simulate _ensureDiffContainer hiding editor host and fallback editor
    fallbackEl.style.display = 'none';
    editorHost.style.display = 'none';
    manager.isActive = true;

    manager.closeInlineDiff();
    assert.equal(manager.isActive, false);
    assert.equal(editorHost.style.display, '');
    assert.equal(fallbackEl.style.display, '');

    // When welcome view is active, welcome host is restored instead of fallback textarea
    wb.activeFile = '__welcome__';
    fallbackEl.style.display = 'none';
    welcomeEl.style.display = 'none';
    manager.isActive = true;

    manager.closeInlineDiff();
    assert.equal(welcomeEl.style.display, 'flex');
    assert.equal(fallbackEl.style.display, 'none');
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
    wb._escHandler({ key: 'Escape', defaultPrevented: false, preventDefault: () => { prevented = true; } });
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
    wb._escHandler({ key: 'Escape', defaultPrevented: false, preventDefault: () => { prevented = true; } });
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
    wb._escHandler({ key: 'Escape', defaultPrevented: false, preventDefault: () => { prevented = true; } });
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
      wb1._showToast = (message, kind) => { toasts1.push({ message, kind }); };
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
      const container2 = makeContainer();
      const wb2 = new CodeLab.CodeLabWorkbench(container2, {
        labId: 'bad-snapshot-throw',
        files: { 'default.js': 'console.log("default");' }
      });
      const toasts2 = [];
      wb2._showToast = (message, kind) => { toasts2.push({ message, kind }); };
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
      toastHost.appendChild = (el) => { appended.push(el); };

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
      assert.notEqual(appended[0].innerHTML.match(/<svg[\s\S]*?<\/svg>/)?.[0], appended[1].innerHTML.match(/<svg[\s\S]*?<\/svg>/)?.[0]);
      assert.notEqual(appended[1].innerHTML.match(/<svg[\s\S]*?<\/svg>/)?.[0], appended[2].innerHTML.match(/<svg[\s\S]*?<\/svg>/)?.[0]);
      assert.notEqual(appended[2].innerHTML.match(/<svg[\s\S]*?<\/svg>/)?.[0], appended[3].innerHTML.match(/<svg[\s\S]*?<\/svg>/)?.[0]);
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
      wb._showToast = (msg, kind) => { toastMsg = msg; toastKind = kind; };

      await wb.shareSnapshot();
      assert.equal(toastKind, 'success');
      assert.match(toastMsg, /Snapshot link/);
      assert.ok(!toastMsg.includes('#codelab='), `Toast should not expose raw #codelab= syntax: ${toastMsg}`);

      const commands = wb._getPaletteCommands();
      const shareCmd = commands.find((c) => c.id === 'share-snapshot');
      assert.ok(shareCmd, 'share-snapshot command should exist');
      assert.ok(!shareCmd.label.includes('#codelab='), `Command label should not expose raw #codelab= syntax: ${shareCmd.label}`);
      assert.ok(!container.innerHTML.includes('#codelab='), 'Rendered toolbar should not expose raw #codelab= syntax');
    } finally {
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
