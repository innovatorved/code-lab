#!/usr/bin/env node
'use strict';

/**
 * Shared InlineFocusLifecycleController & Inline Diff Focus Restoration Unit Tests
 *
 * Verifies WCAG 2.2 SC 2.4.3 (Focus Order, Level A) across:
 *  1. `InlineFocusLifecycleController` export from `@code-lab/ui` via `CodeLabModular`
 *  2. Trigger capture inside workbench scope while ignoring `#cl-inline-diff-container`,
 *     `#cl-modal-slot`, `#cl-context-menu-slot`, and `#cl-topbar-menu-slot`
 *  3. Initial toolbar focus via `getFocusableElements` on open when focus was outside
 *  4. Focus preservation across `innerHTML` re-renders by `id` (`#cl-diff-toggle-starter`,
 *     `#cl-diff-toggle-solution`) and `data-cl-action` (`scm-toggle-diff-mode`), with
 *     fallback to the first visible focusable control
 *  5. Close focus restoration to connected & visible trigger vs `onFallbackRestore` when
 *     detached or hidden, and `{ restoreFocus: false }` suppression
 *  6. `CodeLabDiffEditorManager` integration (`openInlineDiff`, mode toggles, `closeInlineDiff`)
 */

const assert = require('node:assert/strict');
const { doc } = require('./helpers/mock-dom.js');
const { loadCodeLab } = require('./helpers/load.js');

const CodeLab = loadCodeLab();
const Modular = CodeLab.CodeLabModular || globalThis.CodeLabModular;
assert.ok(Modular, 'CodeLabModular must be exported on built SDK');
const { InlineFocusLifecycleController, getFocusableElements } = Modular;
assert.equal(
  typeof InlineFocusLifecycleController,
  'function',
  'InlineFocusLifecycleController must be exported from CodeLabModular'
);
assert.equal(
  typeof getFocusableElements,
  'function',
  'getFocusableElements must be exported from CodeLabModular'
);

// Enable activeElement tracking on mock-dom elements for focus assertions.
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

async function main() {
  console.log('\n── InlineFocusLifecycleController Unit Tests ──');

  await runTest(
    '[1] Captures trigger inside workbench scope and ignores overlay/inline-diff slots',
    () => {
      const workbench = doc.createElement('div');
      workbench.className = 'codelab-workbench';

      const triggerBtn = doc.createElement('button');
      triggerBtn.id = 'cl-trigger-btn';
      workbench.appendChild(triggerBtn);

      const inlineHost = doc.createElement('div');
      inlineHost.id = 'cl-inline-diff-container';
      const insideInlineBtn = doc.createElement('button');
      inlineHost.appendChild(insideInlineBtn);
      workbench.appendChild(inlineHost);

      const modalSlot = doc.createElement('div');
      modalSlot.id = 'cl-modal-slot';
      const modalBtn = doc.createElement('button');
      modalSlot.appendChild(modalBtn);
      workbench.appendChild(modalSlot);

      const ctxSlot = doc.createElement('div');
      ctxSlot.id = 'cl-context-menu-slot';
      const ctxBtn = doc.createElement('button');
      ctxSlot.appendChild(ctxBtn);
      workbench.appendChild(ctxSlot);

      const topbarSlot = doc.createElement('div');
      topbarSlot.id = 'cl-topbar-menu-slot';
      const topbarBtn = doc.createElement('button');
      topbarSlot.appendChild(topbarBtn);
      workbench.appendChild(topbarSlot);

      const outsideBtn = doc.createElement('button');
      doc.body.appendChild(workbench);
      doc.body.appendChild(outsideBtn);

      const ctrl = new InlineFocusLifecycleController({ scopeRoot: workbench });

      // Outside workbench is ignored
      outsideBtn.focus();
      assert.equal(ctrl.captureTrigger(inlineHost), null);

      // Transient overlay slots are ignored
      for (const ignoredBtn of [insideInlineBtn, modalBtn, ctxBtn, topbarBtn]) {
        ignoredBtn.focus();
        assert.equal(
          ctrl.captureTrigger(inlineHost),
          null,
          'ignored container descendants must not be captured'
        );
      }

      // Valid trigger inside workbench is captured
      triggerBtn.focus();
      assertSameNode(
        ctrl.captureTrigger(inlineHost),
        triggerBtn,
        'trigger inside workbench captured'
      );

      // Re-capturing while focus is inside inlineHost preserves previously captured trigger
      insideInlineBtn.focus();
      assertSameNode(
        ctrl.captureTrigger(inlineHost),
        triggerBtn,
        'captureTrigger must preserve prior trigger when focus is inside inline container'
      );

      ctrl.dispose();
      workbench.remove();
      outsideBtn.remove();
    }
  );

  await runTest(
    '[2] Moves initial focus into toolbar on open and preserves focus across innerHTML re-renders by id or data-cl-action',
    () => {
      const workbench = doc.createElement('div');
      const triggerBtn = doc.createElement('button');
      triggerBtn.id = 'cl-open-diff-trigger';
      const diffHost = doc.createElement('div');
      diffHost.id = 'cl-inline-diff-container';
      workbench.appendChild(triggerBtn);
      workbench.appendChild(diffHost);
      doc.body.appendChild(workbench);

      const ctrl = new InlineFocusLifecycleController({ scopeRoot: workbench });

      // Open from outside -> moves focus to first enabled toolbar button
      triggerBtn.focus();
      ctrl.captureTrigger(diffHost);
      const openSnap = ctrl.captureRenderFocus(diffHost);
      assert.equal(openSnap.hadFocusInside, false);

      diffHost.innerHTML = `
        <div class="codelab-diff-toolbar">
          <button type="button" id="cl-diff-disabled" disabled>Disabled</button>
          <button type="button" id="cl-diff-toggle-starter">Starter</button>
          <button type="button" id="cl-diff-toggle-solution">Solution</button>
          <button type="button" id="cl-diff-close-btn">Close Diff</button>
        </div>
      `;

      const initialFocused = ctrl.restoreAfterRender(diffHost, openSnap);
      assert.ok(initialFocused, 'initial focus target must be found');
      assert.equal(initialFocused.id, 'cl-diff-toggle-starter');
      assertSameNode(
        doc.activeElement,
        initialFocused,
        'activeElement moved to first enabled button'
      );

      // Toggle by id (#cl-diff-toggle-solution) across innerHTML replacement
      const solutionBtn = diffHost.querySelector('#cl-diff-toggle-solution');
      solutionBtn.focus();
      const toggleSnap = ctrl.captureRenderFocus(diffHost);
      assert.equal(toggleSnap.hadFocusInside, true);
      assert.equal(toggleSnap.id, 'cl-diff-toggle-solution');

      diffHost.innerHTML = `
        <div class="codelab-diff-toolbar">
          <button type="button" id="cl-diff-toggle-starter">Starter</button>
          <button type="button" id="cl-diff-toggle-solution" class="active">Solution</button>
          <button type="button" id="cl-diff-close-btn">Close Diff</button>
        </div>
      `;

      const restoredById = ctrl.restoreAfterRender(diffHost, toggleSnap);
      assert.ok(restoredById, 'restored toggle button must be found');
      assert.equal(restoredById.id, 'cl-diff-toggle-solution');
      assertSameNode(doc.activeElement, restoredById, 'focus stays on #cl-diff-toggle-solution');

      // Toggle by data-cl-action (scm-toggle-diff-mode) across innerHTML replacement
      diffHost.innerHTML = `
        <div class="codelab-scm-diff-header">
          <button type="button" data-cl-action="scm-diff-prev">Prev</button>
          <button type="button" data-cl-action="scm-toggle-diff-mode">Inline</button>
          <button type="button" data-cl-action="scm-close-diff">Close Diff</button>
        </div>
      `;
      const scmToggle = diffHost.querySelector('[data-cl-action="scm-toggle-diff-mode"]');
      scmToggle.focus();
      const scmSnap = ctrl.captureRenderFocus(diffHost);
      assert.equal(scmSnap.hadFocusInside, true);
      assert.equal(scmSnap.action, 'scm-toggle-diff-mode');

      diffHost.innerHTML = `
        <div class="codelab-scm-diff-header">
          <button type="button" data-cl-action="scm-diff-prev">Prev</button>
          <button type="button" data-cl-action="scm-toggle-diff-mode">Side-by-Side</button>
          <button type="button" data-cl-action="scm-close-diff">Close Diff</button>
        </div>
      `;
      const restoredByAction = ctrl.restoreAfterRender(diffHost, scmSnap);
      assert.ok(restoredByAction, 'restored scm toggle button must be found');
      assert.equal(restoredByAction.getAttribute('data-cl-action'), 'scm-toggle-diff-mode');
      assertSameNode(doc.activeElement, restoredByAction, 'focus stays on scm-toggle-diff-mode');

      // Fallback when previously focused control disappears after re-render
      const goneSnap = { hadFocusInside: true, id: 'cl-removed-btn', action: 'removed-action' };
      const fallbackFirst = ctrl.restoreAfterRender(diffHost, goneSnap);
      assert.ok(fallbackFirst, 'fallback to first visible focusable control');
      assert.equal(fallbackFirst.getAttribute('data-cl-action'), 'scm-diff-prev');

      ctrl.dispose();
      workbench.remove();
    }
  );

  await runTest(
    '[3] Restores focus to visible trigger on close, falls back when detached/hidden, and honors restoreFocus: false',
    () => {
      const workbench = doc.createElement('div');
      const triggerBtn = doc.createElement('button');
      triggerBtn.id = 'cl-scm-row-btn';
      const fallbackEditor = doc.createElement('textarea');
      fallbackEditor.id = 'cl-fallback-editor';
      const diffHost = doc.createElement('div');
      diffHost.id = 'cl-inline-diff-container';
      workbench.appendChild(triggerBtn);
      workbench.appendChild(fallbackEditor);
      workbench.appendChild(diffHost);
      doc.body.appendChild(workbench);

      let fallbackCalls = 0;
      const ctrl = new InlineFocusLifecycleController({
        scopeRoot: workbench,
        onFallbackRestore: () => {
          fallbackCalls++;
          fallbackEditor.focus();
          return true;
        }
      });

      // Connected & visible trigger -> restored directly
      triggerBtn.focus();
      ctrl.captureTrigger(diffHost);
      doc.activeElement = doc.body;
      assert.equal(ctrl.restoreOnClose({ restoreFocus: true }), true);
      assertSameNode(doc.activeElement, triggerBtn, 'focus returned to visible trigger');
      assert.equal(fallbackCalls, 0);

      // restoreFocus: false -> does not move focus or clear return trigger
      triggerBtn.focus();
      ctrl.captureTrigger(diffHost);
      doc.activeElement = doc.body;
      assert.equal(ctrl.restoreOnClose({ restoreFocus: false }), false);
      assertSameNode(doc.activeElement, doc.body, 'restoreFocus: false leaves focus untouched');
      assertSameNode(ctrl.getReturnFocusElement(), triggerBtn, 'trigger preserved for re-render');

      // Hidden trigger -> falls back to onFallbackRestore
      triggerBtn.style.display = 'none';
      assert.equal(ctrl.restoreOnClose({ restoreFocus: true }), true);
      assertSameNode(doc.activeElement, fallbackEditor, 'hidden trigger falls back to editor');
      assert.equal(fallbackCalls, 1);

      // Detached trigger -> falls back to onFallbackRestore
      triggerBtn.style.display = '';
      triggerBtn.focus();
      ctrl.captureTrigger(diffHost);
      triggerBtn.remove();
      triggerBtn.isConnected = false;
      doc.activeElement = doc.body;
      assert.equal(ctrl.restoreOnClose({ restoreFocus: true }), true);
      assertSameNode(doc.activeElement, fallbackEditor, 'detached trigger falls back to editor');
      assert.equal(fallbackCalls, 2);

      ctrl.dispose();
      workbench.remove();
    }
  );

  await runTest(
    '[4] CodeLabDiffEditorManager preserves toggle focus, restores trigger on close, and respects restoreFocus: false',
    () => {
      const workbenchEl = doc.createElement('div');
      const triggerBtn = doc.createElement('button');
      triggerBtn.id = 'cl-compare-trigger';
      const editorWrap = doc.createElement('div');
      const editorHost = doc.createElement('div');
      editorHost.id = 'cl-editor-host';
      const fallbackEl = doc.createElement('textarea');
      fallbackEl.id = 'cl-fallback-editor';
      editorWrap.appendChild(editorHost);
      editorWrap.appendChild(fallbackEl);
      workbenchEl.appendChild(triggerBtn);
      workbenchEl.appendChild(editorWrap);
      doc.body.appendChild(workbenchEl);

      let fallbackRestoreCalls = 0;
      const mockMonaco = {
        editor: {
          createDiffEditor: () => ({
            setModel: () => {},
            updateOptions: () => {},
            dispose: () => {}
          }),
          createModel: (val) => ({
            getValue: () => val,
            onDidChangeContent: () => ({ dispose: () => {} }),
            dispose: () => {}
          })
        }
      };

      const wb = {
        container: workbenchEl,
        monaco: mockMonaco,
        theme: 'dark',
        lang: 'javascript',
        activeFile: 'main.js',
        files: { 'main.js': 'const a = 2;' },
        starterFiles: { 'main.js': 'const a = 0;' },
        solutionFiles: { 'main.js': 'const a = 1;' },
        _restoreWorkbenchFocus: () => {
          fallbackRestoreCalls++;
          fallbackEl.focus();
        }
      };

      const DiffMgrCls = CodeLab.CodeLabWorkbenchComponents.CodeLabDiffEditorManager;
      const mgr = new DiffMgrCls(wb);

      // 1. Open from triggerBtn -> focus moves into toolbar
      triggerBtn.focus();
      assert.equal(mgr.openInlineDiff('main.js', 'solution'), true);
      assert.equal(doc.activeElement.id, 'cl-diff-toggle-starter');

      // 2. Toggle to starter while focused on #cl-diff-toggle-starter -> focus stays on #cl-diff-toggle-starter
      const starterBtn = workbenchEl.querySelector('#cl-diff-toggle-starter');
      starterBtn.focus();
      assert.equal(mgr.openInlineDiff('main.js', 'starter'), true);
      assert.equal(doc.activeElement.id, 'cl-diff-toggle-starter');

      // 3. Toggle to solution while focused on #cl-diff-toggle-solution -> focus stays on #cl-diff-toggle-solution
      const solutionBtn = workbenchEl.querySelector('#cl-diff-toggle-solution');
      solutionBtn.focus();
      assert.equal(mgr.openInlineDiff('main.js', 'solution'), true);
      assert.equal(doc.activeElement.id, 'cl-diff-toggle-solution');

      // 4. Close with restoreFocus: false -> does not restore focus to triggerBtn
      doc.activeElement = fallbackEl;
      mgr.closeInlineDiff({ restoreFocus: false });
      assertSameNode(
        doc.activeElement,
        fallbackEl,
        'restoreFocus: false keeps focus on fallbackEl'
      );

      // 5. Re-open from triggerBtn and close normally -> focus returns to triggerBtn
      triggerBtn.focus();
      assert.equal(mgr.openInlineDiff('main.js', 'solution'), true);
      mgr.closeInlineDiff();
      assertSameNode(doc.activeElement, triggerBtn, 'closeInlineDiff restores focus to triggerBtn');
      assert.equal(fallbackRestoreCalls, 0);

      // 6. Re-open from triggerBtn, detach triggerBtn, close -> falls back to _restoreWorkbenchFocus
      triggerBtn.focus();
      assert.equal(mgr.openInlineDiff('main.js', 'solution'), true);
      triggerBtn.remove();
      triggerBtn.isConnected = false;
      mgr.closeInlineDiff();
      assertSameNode(
        doc.activeElement,
        fallbackEl,
        'detached trigger falls back to workbench focus'
      );
      assert.equal(fallbackRestoreCalls, 1);

      workbenchEl.remove();
    }
  );

  console.log(`\nInlineFocusLifecycleController tests: ${passed} passed, ${failed} failed\n`);
  if (failed > 0) {
    process.exit(1);
  }
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});
