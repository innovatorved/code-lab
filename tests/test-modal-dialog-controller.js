#!/usr/bin/env node
'use strict';

/**
 * Shared ModalDialogController, SettingsDialogController & Workbench Native Dialog Unit Tests
 *
 * Verifies:
 *  1. Native showModal() lifecycle: open, cancel/Escape, close, focus capture & restoration.
 *  2. Fallback modal path when showModal() is unavailable or throws:
 *     - sets role="dialog" (or preserves role="alertdialog")
 *     - sets aria-modal="true"
 *     - marks background sibling roots inert and restores them on close
 *     - traps Tab and Shift+Tab inside the dialog
 *     - dismisses on Escape and restores focus
 *  3. Backdrop click dismissal and pointerdown drag-out guard.
 *  4. SettingsDialogController focus capture/restoration and fallback mode.
 *  5. Workbench modals render as <dialog class="codelab-dialog"> with zero legacy backdrop divs.
 */

const assert = require('node:assert/strict');
const { doc, DOMEvent } = require('./helpers/mock-dom.js');
const { loadCodeLab } = require('./helpers/load.js');

const CodeLab = loadCodeLab();
const Modular = CodeLab.CodeLabModular || globalThis.CodeLabModular;
assert.ok(Modular, 'CodeLabModular must be exported on built SDK');
const { ModalDialogController, SettingsDialogController, ConfigurationService } = Modular;
assert.equal(typeof ModalDialogController, 'function', 'ModalDialogController must be exported');

// Enable activeElement tracking on mock-dom elements for focus-restoration assertions.
const sampleEl = doc.createElement('div');
const MockElProto = Object.getPrototypeOf(sampleEl);
MockElProto.focus = function focus() {
  if (this.ownerDocument) {
    this.ownerDocument.activeElement = this;
  }
};

function assertSameNode(actual, expected, message) {
  assert.ok(actual === expected, message);
}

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

function makeKeyEvent(key, extra = {}) {
  const ev = new DOMEvent('keydown', { bubbles: true, cancelable: true });
  ev.key = key;
  ev.shiftKey = Boolean(extra.shiftKey);
  return ev;
}

function makeMouseEvent(type, extra = {}) {
  const ev = new DOMEvent(type, { bubbles: true, cancelable: true });
  ev.clientX = extra.clientX ?? 0;
  ev.clientY = extra.clientY ?? 0;
  return ev;
}

async function main() {
  console.log('\n── ModalDialogController & Unified Native Dialog Unit Tests ──');

  await runTest(
    '[1] Native showModal() path opens dialog, restores focus on close, and invokes detached fallback',
    () => {
      const root = doc.createElement('div');
      const triggerBtn = doc.createElement('button');
      const fallbackBtn = doc.createElement('button');
      const dialog = doc.createElement('dialog');
      const firstBtn = doc.createElement('button');
      const lastBtn = doc.createElement('button');
      dialog.appendChild(firstBtn);
      dialog.appendChild(lastBtn);
      root.appendChild(triggerBtn);
      root.appendChild(fallbackBtn);
      root.appendChild(dialog);
      doc.body.appendChild(root);

      let showModalCalls = 0;
      let closeCalls = 0;
      dialog.open = false;
      dialog.showModal = () => {
        showModalCalls++;
        dialog.open = true;
        dialog.setAttribute('open', '');
      };
      dialog.close = () => {
        closeCalls++;
        dialog.open = false;
        dialog.removeAttribute('open');
        dialog.dispatchEvent(new DOMEvent('close'));
      };

      triggerBtn.focus();
      assert.equal(doc.activeElement, triggerBtn);

      let fallbackCalled = 0;
      const ctrl = new ModalDialogController(dialog, {
        onRestoreFocus: (prev) => {
          if (prev && prev.isConnected !== false) {
            prev.focus();
            return true;
          }
          fallbackCalled++;
          fallbackBtn.focus();
          return true;
        }
      });

      ctrl.open();
      assert.equal(showModalCalls, 1);
      assert.equal(ctrl.isOpen, true);
      assert.equal(ctrl.isUsingFallback, false);
      assert.equal(doc.activeElement, firstBtn, 'Initial focus moves into dialog');

      // Close via native close event -> restores focus to triggerBtn
      dialog.close();
      assert.equal(closeCalls, 1);
      assert.equal(ctrl.isOpen, false);
      assert.equal(doc.activeElement, triggerBtn, 'Focus returns to triggering button');

      // Re-open, detach triggerBtn, then close -> uses fallback
      triggerBtn.focus();
      ctrl.open();
      triggerBtn.isConnected = false;
      ctrl.close();
      assert.equal(fallbackCalled, 1);
      assert.equal(doc.activeElement, fallbackBtn, 'Detached trigger falls back cleanly');

      ctrl.dispose();
      root.remove();
    }
  );

  await runTest(
    '[2] Fallback path when showModal() is unavailable or throws: ARIA, inert siblings, Tab wrap, Escape',
    () => {
      const appShell = doc.createElement('div');
      const bgMain = doc.createElement('div');
      const bgBtn = doc.createElement('button');
      bgMain.appendChild(bgBtn);
      const modalWrap = doc.createElement('div');
      const dialog = doc.createElement('dialog');
      dialog.setAttribute('role', 'alertdialog');
      const cancelBtn = doc.createElement('button');
      const confirmBtn = doc.createElement('button');
      dialog.appendChild(cancelBtn);
      dialog.appendChild(confirmBtn);
      modalWrap.appendChild(dialog);
      appShell.appendChild(bgMain);
      appShell.appendChild(modalWrap);
      doc.body.appendChild(appShell);

      // Simulate throwing showModal()
      dialog.showModal = () => {
        throw new Error('showModal unsupported');
      };

      bgBtn.focus();
      assert.equal(doc.activeElement, bgBtn);

      const ctrl = new ModalDialogController(dialog, {
        inertScopeRoot: appShell
      });
      ctrl.open();

      assert.equal(ctrl.isUsingFallback, true);
      assert.equal(ctrl.isOpen, true);
      assert.equal(dialog.getAttribute('role'), 'alertdialog', 'Preserves role="alertdialog"');
      assert.equal(dialog.getAttribute('aria-modal'), 'true', 'Sets aria-modal="true" in fallback');
      assert.equal(bgMain.hasAttribute('inert'), true, 'Marks background sibling root inert');
      assert.equal(bgMain.inert, true);
      assert.equal(doc.activeElement, cancelBtn);

      // Tab from last focusable wraps to first
      confirmBtn.focus();
      const tabEv = makeKeyEvent('Tab');
      doc.dispatchEvent(tabEv);
      assert.equal(tabEv.defaultPrevented, true);
      assert.equal(doc.activeElement, cancelBtn, 'Tab from last wraps to first');

      // Shift+Tab from first focusable wraps to last
      const shiftTabEv = makeKeyEvent('Tab', { shiftKey: true });
      doc.dispatchEvent(shiftTabEv);
      assert.equal(shiftTabEv.defaultPrevented, true);
      assert.equal(doc.activeElement, confirmBtn, 'Shift+Tab from first wraps to last');

      // Escape closes fallback dialog, clears inert, restores focus
      const escEv = makeKeyEvent('Escape');
      doc.dispatchEvent(escEv);
      assert.equal(escEv.defaultPrevented, true);
      assert.equal(ctrl.isOpen, false);
      assert.equal(
        bgMain.hasAttribute('inert'),
        false,
        'Removes inert from background sibling on close'
      );
      assert.equal(bgMain.inert, false);
      assert.equal(doc.activeElement, bgBtn, 'Restores focus to triggering element after Escape');

      ctrl.dispose();
      appShell.remove();
    }
  );

  await runTest('[3] Fallback path sets role="dialog" when no role attribute is present', () => {
    const dialog = doc.createElement('dialog');
    const btn = doc.createElement('button');
    dialog.appendChild(btn);
    doc.body.appendChild(dialog);
    delete dialog.showModal;

    const ctrl = new ModalDialogController(dialog);
    ctrl.open();
    assert.equal(dialog.getAttribute('role'), 'dialog');
    assert.equal(dialog.getAttribute('aria-modal'), 'true');
    ctrl.close();
    assert.equal(dialog.getAttribute('role'), null);
    assert.equal(dialog.getAttribute('aria-modal'), null);

    ctrl.dispose();
    dialog.remove();
  });

  await runTest(
    '[4] Backdrop click dismisses dialog while pointerdown-inside drag-out guard blocks accidental dismiss',
    () => {
      const dialog = doc.createElement('dialog');
      const input = doc.createElement('input');
      dialog.appendChild(input);
      doc.body.appendChild(dialog);
      dialog.getBoundingClientRect = () => ({
        left: 100,
        top: 100,
        right: 400,
        bottom: 300,
        width: 300,
        height: 200
      });

      const ctrl = new ModalDialogController(dialog);
      ctrl.open();
      assert.equal(ctrl.isOpen, true);

      // Drag-out: pointerdown inside input, click on dialog backdrop -> MUST NOT close
      const pdInside = makeMouseEvent('pointerdown', { clientX: 150, clientY: 150 });
      input.dispatchEvent(pdInside);
      const clickOutside = makeMouseEvent('click', { clientX: 10, clientY: 10 });
      dialog.dispatchEvent(clickOutside);
      assert.equal(ctrl.isOpen, true, 'Drag-out from input to backdrop must not dismiss dialog');

      // Direct backdrop click: pointerdown outside + click outside -> MUST close
      const pdOutside = makeMouseEvent('pointerdown', { clientX: 10, clientY: 10 });
      dialog.dispatchEvent(pdOutside);
      const clickOutside2 = makeMouseEvent('click', { clientX: 10, clientY: 10 });
      dialog.dispatchEvent(clickOutside2);
      assert.equal(ctrl.isOpen, false, 'Direct click outside dialog rect dismisses dialog');

      ctrl.dispose();
      dialog.remove();
    }
  );

  await runTest(
    '[5] SettingsDialogController restores focus on close and enforces fallback modal semantics',
    () => {
      const cfg = new ConfigurationService();
      const wrapper = doc.createElement('div');
      const bgRegion = doc.createElement('div');
      const openBtn = doc.createElement('button');
      bgRegion.appendChild(openBtn);
      const modalHost = doc.createElement('div');
      wrapper.appendChild(bgRegion);
      wrapper.appendChild(modalHost);
      doc.body.appendChild(wrapper);

      const ctrl = new SettingsDialogController(modalHost, { configuration: cfg });
      openBtn.focus();
      assert.equal(doc.activeElement, openBtn);

      ctrl.open();
      assert.equal(ctrl.isOpen, true);
      const dlg = modalHost.querySelector('dialog.cl-settings-dialog');
      assert.ok(dlg);
      assert.equal(
        dlg.getAttribute('aria-modal'),
        'true',
        'Fallback SettingsDialog sets aria-modal="true"'
      );
      assert.equal(
        bgRegion.hasAttribute('inert'),
        true,
        'Fallback SettingsDialog marks sibling background inert'
      );

      ctrl.close();
      assert.equal(ctrl.isOpen, false);
      assert.equal(bgRegion.hasAttribute('inert'), false, 'Closing SettingsDialog clears inert');
      assert.equal(
        doc.activeElement,
        openBtn,
        'Closing SettingsDialog restores focus to trigger button'
      );

      ctrl.dispose();
      cfg.dispose();
      wrapper.remove();
    }
  );

  await runTest(
    '[6] Workbench modals render as native <dialog class="codelab-dialog"> with zero legacy backdrops',
    () => {
      const container = doc.createElement('div');
      doc.body.appendChild(container);
      const wb = CodeLab.mount(container, {
        labId: 'modal-unit-test',
        files: { 'index.js': 'console.log("hi");\n' },
        entry: 'index.js',
        persist: false
      });

      const slot = container.querySelector('#cl-modal-slot');
      assert.ok(slot);

      const modalInvocations = [
        ['Command Palette', () => wb.openCommandPalette('commands')],
        ['Packages', () => wb.showPackagesModal()],
        ['Reference Solution', () => wb.showSolutionModal()],
        ['Diff Viewer', () => wb.showDiffModal('index.js', 'starter')],
        ['Open Recent Workspace', () => wb.showOpenRecentWorkspaceModal()],
        ['Go to Line', () => wb.promptGoToLine()],
        ['Keyboard Shortcuts', () => wb.showKeyboardShortcutsReference()],
        ['Clone Repo', () => wb.showCloneRepoModal()],
        ['About', () => wb.showAboutModal()]
      ];

      for (const [label, openFn] of modalInvocations) {
        openFn();
        const dlg = slot.querySelector('dialog.codelab-dialog');
        assert.ok(dlg, `${label} must render <dialog class="codelab-dialog">`);
        assert.equal(
          slot.querySelector('.codelab-modal-backdrop'),
          null,
          `${label} must not render .codelab-modal-backdrop`
        );
        assert.equal(
          slot.querySelector('.codelab-palette-backdrop'),
          null,
          `${label} must not render .codelab-palette-backdrop`
        );
        wb.closeModal();
        assert.equal(slot.querySelector('dialog.codelab-dialog'), null, `${label} closes cleanly`);
      }

      // Reset Workspace confirm preserves role="alertdialog"
      wb.files['custom.js'] = 'const x = 1;\n';
      wb.resetLab({ ui: true });
      const resetDlg = slot.querySelector('dialog#reset-confirm-modal.codelab-dialog');
      assert.ok(
        resetDlg,
        'Reset confirm renders as <dialog id="reset-confirm-modal" class="codelab-dialog">'
      );
      assert.equal(
        resetDlg.getAttribute('role'),
        'alertdialog',
        'Reset confirm preserves role="alertdialog"'
      );
      wb.closeModal();

      wb.destroy();
      container.remove();
    }
  );

  await runTest(
    'showAboutModal renders version, diagnostics, active plugins, and copies diagnostics with clipboard fallback',
    async () => {
      const container = document.createElement('div');
      document.body.appendChild(container);
      const wb = new CodeLab.Workbench(container, {
        labId: 'about-diagnostics-test',
        persist: false,
        files: { 'index.js': 'console.log(1);\n' }
      });

      const origNavDesc = Object.getOwnPropertyDescriptor(globalThis, 'navigator');
      const setNavigator = (navObj) => {
        Object.defineProperty(globalThis, 'navigator', {
          configurable: true,
          writable: true,
          value: navObj
        });
      };

      try {
        // Seed active plugin & preview SW readiness
        wb._previewSwReady = true;
        wb.plugins = {
          getPlugins: () => [
            { manifest: { id: 'codelab.demo-plugin', version: '1.0.0' }, active: true },
            { manifest: { id: 'codelab.lazy-plugin', version: '1.0.0' }, active: false }
          ]
        };

        const toasts = [];
        wb._showToast = (msg, type) => toasts.push({ msg, type });

        let copiedText = null;
        setNavigator({
          userAgent: 'TestAgent/1.0',
          clipboard: {
            writeText: async (txt) => {
              copiedText = txt;
            }
          }
        });

        wb.showAboutModal();
        const slot = container.querySelector('#cl-modal-slot');
        const dlg = slot.querySelector('dialog.codelab-dialog');
        assert.ok(dlg, 'About modal renders <dialog class="codelab-dialog">');
        assert.ok(
          dlg.innerHTML.includes(`v${CodeLab.version}`),
          'About modal includes active CodeLab version'
        );
        const diagList = dlg.querySelector('[data-cl-about-diagnostics="true"]');
        assert.ok(diagList, 'About modal renders diagnostics list');
        assert.ok(diagList.innerHTML.includes('TestAgent/1.0'), 'renders userAgent');
        assert.ok(diagList.innerHTML.includes('SharedArrayBuffer'), 'renders SharedArrayBuffer');
        assert.ok(
          diagList.innerHTML.includes('Cross-Origin Isolated'),
          'renders Cross-Origin Isolated'
        );
        assert.ok(diagList.innerHTML.includes('WebAssembly JSPI'), 'renders WebAssembly JSPI');
        assert.ok(diagList.innerHTML.includes('Ready'), 'renders Preview ServiceWorker Ready');
        assert.ok(diagList.innerHTML.includes('codelab.demo-plugin'), 'renders active plugin ID');
        assert.ok(!diagList.innerHTML.includes('codelab.lazy-plugin'), 'omits inactive plugin ID');

        const footer = dlg.querySelector('.codelab-modal__footer');
        assert.ok(footer, 'About modal renders .codelab-modal__footer');
        const copyBtn = footer.querySelector('[data-cl-action="copy-about-diagnostics"]');
        const closeFooterBtn = footer.querySelector('[data-cl-action="close-modal"]');
        assert.ok(copyBtn, 'Footer renders Copy Diagnostics button');
        assert.ok(closeFooterBtn, 'Footer renders Close button');

        // Clipboard success path
        copyBtn.click();
        await new Promise((r) => setTimeout(r, 0));
        assert.ok(
          typeof copiedText === 'string' && copiedText.includes(`CodeLab: v${CodeLab.version}`),
          'Copy Diagnostics writes formatted version to clipboard'
        );
        assert.ok(
          copiedText.includes('Active Plugins: codelab.demo-plugin'),
          'Copy Diagnostics includes active plugins'
        );
        assert.equal(toasts[toasts.length - 1].type, 'success');

        // Clipboard rejection fallback
        setNavigator({
          userAgent: 'TestAgent/1.0',
          clipboard: {
            writeText: async () => {
              throw new Error('Permission denied');
            }
          }
        });
        copyBtn.click();
        await new Promise((r) => setTimeout(r, 0));
        assert.equal(toasts[toasts.length - 1].type, 'error');

        // Missing navigator.clipboard fallback
        setNavigator({ userAgent: 'TestAgent/1.0' });
        copyBtn.click();
        await new Promise((r) => setTimeout(r, 0));
        assert.equal(toasts[toasts.length - 1].type, 'error');

        wb.closeModal();

        // Missing this.plugins should not throw
        wb.plugins = null;
        wb._previewSwReady = false;
        assert.doesNotThrow(() => wb.showAboutModal());
        const diagAfter = wb._getAboutDiagnostics();
        assert.deepEqual(diagAfter.activePlugins, []);
        assert.equal(diagAfter.previewServiceWorker, false);
        wb.closeModal();
      } finally {
        if (origNavDesc) {
          Object.defineProperty(globalThis, 'navigator', origNavDesc);
        } else {
          delete globalThis.navigator;
        }
        wb.destroy();
        container.remove();
      }
    }
  );

  console.log(`\nModalDialogController suite: ${passed} passed, ${failed} failed\n`);
  if (failed > 0) process.exit(1);
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});
