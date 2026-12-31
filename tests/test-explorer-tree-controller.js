#!/usr/bin/env node
'use strict';

/**
 * Unit & Workbench Integration Suite for ExplorerTreeController:
 * - Isolated selection, range select, ancestor pruning, drop validation, clipboard, and ARIA key transitions
 * - Workbench folder & multi-item drag-and-drop, cut/copy/paste, recursive folder duplication,
 *   root & batch context menus, batch delete confirmation, roving tabindex, and inline input bypass
 */

const assert = require('node:assert/strict');
const { doc, DOMEvent } = require('./helpers/mock-dom.js');
const loader = require('./helpers/load.js');

const CodeLab = loader.loadCodeLab();
const Components = CodeLab.CodeLabWorkbenchComponents || globalThis.CodeLabWorkbenchComponents;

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

function mountWorkbench(options = {}) {
  const host = doc.createElement('div');
  doc.body.appendChild(host);
  const wb = CodeLab.create(host, {
    labId: options.labId || `explorer-tree-${Date.now()}-${Math.random().toString(36).slice(2, 7)}`,
    persistState: false,
    ...options
  });
  return {
    host,
    wb,
    cleanup() {
      try {
        wb.destroy();
      } catch (_err) {
        void _err;
      }
      try {
        host.remove();
      } catch (_err) {
        void _err;
      }
    }
  };
}

function makeDataTransfer() {
  const store = new Map();
  return {
    types: [],
    items: [],
    files: [],
    effectAllowed: 'all',
    dropEffect: 'none',
    setData(type, val) {
      store.set(type, String(val));
      if (!this.types.includes(type)) this.types.push(type);
    },
    getData(type) {
      return store.get(type) || '';
    }
  };
}

async function main() {
  console.log('\n════════════════════════════════════════════════════════════════════════════');
  console.log('   ExplorerTreeController Unit & Workbench Integration Suite');
  console.log('════════════════════════════════════════════════════════════════════════════\n');

  assert.ok(Components, 'CodeLabWorkbenchComponents must be exported');
  const {
    ExplorerTreeController,
    normalizeExplorerPath,
    isProtectedExplorerPath,
    isDescendantPath,
    getParentFolderPath,
    pruneDescendantPaths,
    canDropPathsIntoTarget
  } = Components;
  assert.equal(typeof ExplorerTreeController, 'function');

  await runTest('1. Path helpers normalize, detect .git protection, and prune descendants', () => {
    assert.equal(normalizeExplorerPath(' /src\\utils//math.js/ '), 'src/utils/math.js');
    assert.equal(isProtectedExplorerPath('.git'), true);
    assert.equal(isProtectedExplorerPath('.git/config'), true);
    assert.equal(isProtectedExplorerPath('.gitignore'), false);
    assert.equal(isDescendantPath('src', 'src/utils/a.js'), true);
    assert.equal(isDescendantPath('src', 'src2/a.js'), false);
    assert.equal(getParentFolderPath('src/utils/a.js'), 'src/utils');
    assert.equal(getParentFolderPath('index.js'), '');

    const pruned = pruneDescendantPaths([
      'src/utils/math.js',
      'src',
      'src/utils',
      'README.md',
      'src/index.js'
    ]);
    assert.equal(pruned.length, 2);
    assert.equal(pruned[0], 'README.md');
    assert.equal(pruned[1], 'src');
  });

  await runTest('2. Drop validation blocks self, descendants, .git, and no-op moves', () => {
    assert.equal(canDropPathsIntoTarget(['src/a.js'], 'lib'), true);
    assert.equal(canDropPathsIntoTarget(['src/a.js'], ''), true);
    assert.equal(canDropPathsIntoTarget(['src/a.js'], 'src'), false);
    assert.equal(canDropPathsIntoTarget(['src'], 'src'), false);
    assert.equal(canDropPathsIntoTarget(['src'], 'src/nested'), false);
    assert.equal(canDropPathsIntoTarget(['.git'], 'lib'), false);
    assert.equal(canDropPathsIntoTarget(['src/a.js'], '.git'), false);
    assert.equal(canDropPathsIntoTarget(['src/a.js', 'lib/b.js'], 'lib'), true);
  });

  await runTest(
    '3. Controller pointer multi-select, range select, and drag/context resolution',
    () => {
      const ctrl = new ExplorerTreeController();
      ctrl.setVisibleRows([
        { path: 'src', kind: 'folder', depth: 0, parentPath: '', expanded: true },
        { path: 'src/a.js', kind: 'file', depth: 1, parentPath: 'src' },
        { path: 'src/b.js', kind: 'file', depth: 1, parentPath: 'src' },
        { path: 'index.js', kind: 'file', depth: 0, parentPath: '' },
        { path: 'README.md', kind: 'file', depth: 0, parentPath: '' }
      ]);

      ctrl.handlePointerSelect('src/a.js');
      assert.equal(ctrl.getSelectedPaths().join(','), 'src/a.js');

      // Ctrl+Click toggles
      const toggleRes = ctrl.handlePointerSelect('index.js', { ctrlKey: true });
      assert.equal(toggleRes.isMultiModifier, true);
      assert.equal(ctrl.getSelectedPaths().join(','), 'src/a.js,index.js');

      // Shift+Click selects contiguous visible range from anchor ('index.js') to 'src'
      ctrl.handlePointerSelect('src', { shiftKey: true });
      assert.equal(ctrl.getSelectedPaths().join(','), 'src,src/a.js,src/b.js,index.js');
      // Pruned selection omits src/a.js and src/b.js since src is selected
      assert.equal(ctrl.getPrunedSelection().join(','), 'index.js,src');

      // Dragging a selected item drags the entire pruned selection
      assert.equal(ctrl.getDragPaths('src/a.js').join(','), 'index.js,src');
      // Dragging an unselected item drags only that item
      assert.equal(ctrl.getDragPaths('README.md').join(','), 'README.md');
    }
  );

  await runTest('4. Controller clipboard cut/copy, descendant dimming, remap, and remove', () => {
    const ctrl = new ExplorerTreeController();
    ctrl.cut(['src', 'src/a.js', '.git/HEAD']);
    const clip = ctrl.getClipboard();
    assert.ok(clip);
    assert.equal(clip.mode, 'cut');
    assert.equal(clip.paths.join(','), 'src');
    assert.equal(ctrl.isCutPath('src'), true);
    assert.equal(ctrl.isCutPath('src/nested/x.js'), true);
    assert.equal(ctrl.isCutPath('index.js'), false);

    ctrl.remapPath('src', 'packages/src');
    assert.equal(ctrl.getClipboard().paths.join(','), 'packages/src');
    assert.equal(ctrl.isCutPath('packages/src/a.js'), true);

    assert.equal(ctrl.clearClipboard(), true);
    assert.equal(ctrl.hasClipboard(), false);

    ctrl.selectSingle('packages/src/a.js');
    ctrl.removePaths(['packages/src']);
    assert.equal(ctrl.getSelectedPaths().length, 0);
  });

  await runTest('5. Controller W3C ARIA Tree View keyboard transitions', () => {
    const ctrl = new ExplorerTreeController();
    const rowsCollapsed = [
      { path: 'src', kind: 'folder', depth: 0, parentPath: '', expanded: false },
      { path: 'index.js', kind: 'file', depth: 0, parentPath: '' },
      { path: 'README.md', kind: 'file', depth: 0, parentPath: '' }
    ];
    ctrl.setVisibleRows(rowsCollapsed);
    ctrl.setFocusedPath('src');

    // ArrowRight on collapsed folder -> expand
    let t = ctrl.handleKeyDown({ key: 'ArrowRight' });
    assert.equal(t.handled, true);
    assert.equal(t.action, 'expand');
    assert.equal(t.targetPath, 'src');

    // After expanding src, ArrowRight moves to first child
    ctrl.setVisibleRows([
      { path: 'src', kind: 'folder', depth: 0, parentPath: '', expanded: true },
      { path: 'src/app.js', kind: 'file', depth: 1, parentPath: 'src' },
      { path: 'index.js', kind: 'file', depth: 0, parentPath: '' },
      { path: 'README.md', kind: 'file', depth: 0, parentPath: '' }
    ]);
    t = ctrl.handleKeyDown({ key: 'ArrowRight' });
    assert.equal(t.action, 'focus');
    assert.equal(t.targetPath, 'src/app.js');

    // ArrowLeft on child moves to parent folder
    t = ctrl.handleKeyDown({ key: 'ArrowLeft' });
    assert.equal(t.action, 'focus');
    assert.equal(t.targetPath, 'src');

    // ArrowLeft on expanded folder -> collapse
    t = ctrl.handleKeyDown({ key: 'ArrowLeft' });
    assert.equal(t.action, 'collapse');
    assert.equal(t.targetPath, 'src');

    // End / Home / ArrowDown / Shift+ArrowUp
    t = ctrl.handleKeyDown({ key: 'End' });
    assert.equal(t.targetPath, 'README.md');
    t = ctrl.handleKeyDown({ key: 'Home' });
    assert.equal(t.targetPath, 'src');
    t = ctrl.handleKeyDown({ key: 'ArrowDown' });
    assert.equal(t.targetPath, 'src/app.js');
    t = ctrl.handleKeyDown({ key: 'ArrowDown', shiftKey: true });
    assert.equal(t.targetPath, 'index.js');
    assert.equal(t.selectionChanged, true);
    assert.equal(ctrl.getSelectedPaths().join(','), 'src/app.js,index.js');

    // Escape clears cut clipboard
    ctrl.cut(['index.js']);
    t = ctrl.handleKeyDown({ key: 'Escape' });
    assert.equal(t.action, 'clear-clipboard');
    assert.equal(ctrl.hasClipboard(), false);
  });

  await runTest(
    '6. Workbench folder drag-and-drop moves folder to target folder and root while syncing open tabs & dirty state',
    () => {
      const { host, wb, cleanup } = mountWorkbench({
        files: {
          'src/utils/math.js': 'export const add = (a, b) => a + b;\n',
          'dest/keep.js': 'export const keep = 1;\n',
          'index.js': 'console.log(1);\n'
        }
      });
      try {
        wb.openFile('src/utils/math.js');
        wb._dirtyFiles.add('src/utils/math.js');

        const explorer = host.querySelector('#cl-explorer-list');
        const utilsRow = explorer.querySelector('.codelab-folder-item[data-cl-folder="src/utils"]');
        const destRow = explorer.querySelector('.codelab-folder-item[data-cl-folder="dest"]');
        assert.ok(utilsRow, 'src/utils folder row must exist');
        assert.equal(utilsRow.getAttribute('draggable'), 'true');
        assert.ok(destRow, 'dest folder row must exist');

        // Drag src/utils into dest
        const dt = makeDataTransfer();
        utilsRow.dispatchEvent(new DOMEvent('dragstart', { bubbles: true, dataTransfer: dt }));
        destRow.dispatchEvent(new DOMEvent('drop', { bubbles: true, dataTransfer: dt }));

        assert.equal(wb.files['src/utils/math.js'], undefined);
        assert.equal(wb.files['dest/utils/math.js'], 'export const add = (a, b) => a + b;\n');
        assert.equal(wb.activeFile, 'dest/utils/math.js');
        assert.equal(wb._dirtyFiles.has('dest/utils/math.js'), true);

        // Invalid drop: dragging dest into itself or dest/utils is rejected
        const destRowAfter = explorer.querySelector('.codelab-folder-item[data-cl-folder="dest"]');
        const nestedRow = explorer.querySelector(
          '.codelab-folder-item[data-cl-folder="dest/utils"]'
        );
        const dtInvalid = makeDataTransfer();
        destRowAfter.dispatchEvent(
          new DOMEvent('dragstart', { bubbles: true, dataTransfer: dtInvalid })
        );
        nestedRow.dispatchEvent(new DOMEvent('drop', { bubbles: true, dataTransfer: dtInvalid }));
        assert.equal(
          wb.files['dest/utils/math.js'],
          'export const add = (a, b) => a + b;\n',
          'Self/descendant drop must not mutate workspace'
        );

        // Drag dest/utils to empty Explorer area (workspace root)
        const dtRoot = makeDataTransfer();
        nestedRow.dispatchEvent(new DOMEvent('dragstart', { bubbles: true, dataTransfer: dtRoot }));
        explorer.dispatchEvent(new DOMEvent('drop', { bubbles: true, dataTransfer: dtRoot }));
        assert.equal(wb.files['dest/utils/math.js'], undefined);
        assert.equal(wb.files['utils/math.js'], 'export const add = (a, b) => a + b;\n');
        assert.equal(wb.activeFile, 'utils/math.js');
      } finally {
        cleanup();
      }
    }
  );

  await runTest(
    '7. Workbench Ctrl/Shift multi-select updates ARIA attributes and drags all pruned items',
    () => {
      const { host, wb, cleanup } = mountWorkbench({
        files: {
          'a.js': 'const a = 1;\n',
          'b.js': 'const b = 2;\n',
          'c.js': 'const c = 3;\n',
          'dest/placeholder.js': '// dest\n'
        }
      });
      try {
        wb.openFile('a.js');
        const explorer = host.querySelector('#cl-explorer-list');
        assert.equal(explorer.getAttribute('aria-multiselectable'), 'true');

        // Plain click a.js, Ctrl+Click c.js
        const aEl = explorer.querySelector('.codelab-file-item[data-cl-file="a.js"]');
        aEl.dispatchEvent(new DOMEvent('click', { bubbles: true }));
        const cEl = explorer.querySelector('.codelab-file-item[data-cl-file="c.js"]');
        cEl.dispatchEvent(new DOMEvent('click', { bubbles: true, ctrlKey: true }));

        // Active file should remain a.js because Ctrl+Click does not open c.js
        assert.equal(wb.activeFile, 'a.js');
        assert.equal(
          explorer
            .querySelector('.codelab-file-item[data-cl-file="a.js"]')
            .getAttribute('aria-selected'),
          'true'
        );
        assert.equal(
          explorer
            .querySelector('.codelab-file-item[data-cl-file="c.js"]')
            .getAttribute('aria-selected'),
          'true'
        );

        // Drag multi-selected items onto dest folder
        const dt = makeDataTransfer();
        const cElUpdated = explorer.querySelector('.codelab-file-item[data-cl-file="c.js"]');
        const destRow = explorer.querySelector('.codelab-folder-item[data-cl-folder="dest"]');
        cElUpdated.dispatchEvent(new DOMEvent('dragstart', { bubbles: true, dataTransfer: dt }));
        destRow.dispatchEvent(new DOMEvent('drop', { bubbles: true, dataTransfer: dt }));

        assert.equal(wb.files['a.js'], undefined);
        assert.equal(wb.files['c.js'], undefined);
        assert.equal(wb.files['dest/a.js'], 'const a = 1;\n');
        assert.equal(wb.files['dest/c.js'], 'const c = 3;\n');
        assert.equal(wb.files['b.js'], 'const b = 2;\n');
      } finally {
        cleanup();
      }
    }
  );

  await runTest(
    '8. Workbench Cut, Copy, Paste, collision suffixes, and recursive folder duplication',
    () => {
      const { host, wb, cleanup } = mountWorkbench({
        files: {
          'src/app.js': 'console.log("app");\n',
          'src/sub/util.js': 'export const u = 1;\n',
          'dest/app.js': 'console.log("existing");\n',
          'index.js': 'console.log("root");\n'
        }
      });
      try {
        // Recursive duplicateFolder
        const dupFolder = wb.duplicateFolder('src');
        assert.equal(dupFolder, 'src.copy');
        assert.equal(wb.files['src.copy/app.js'], 'console.log("app");\n');
        assert.equal(wb.files['src.copy/sub/util.js'], 'export const u = 1;\n');

        // Copy & paste with collision suffix
        wb.copyExplorerPaths(['src/app.js']);
        const pasted = wb.pasteExplorerClipboard('dest');
        assert.equal(pasted.length, 1);
        assert.equal(pasted[0], 'dest/app.copy.js');
        assert.equal(wb.files['dest/app.copy.js'], 'console.log("app");\n');

        // Cut dims row visually, then paste moves and clears cut state
        wb.cutExplorerPaths(['index.js']);
        const explorer = host.querySelector('#cl-explorer-list');
        const cutEl = explorer.querySelector('.codelab-file-item[data-cl-file="index.js"]');
        assert.equal(cutEl.classList.contains('is-cut'), true);

        const moved = wb.pasteExplorerClipboard('dest/app.js');
        assert.equal(moved.length, 1);
        assert.equal(moved[0], 'dest/index.js');
        assert.equal(wb.files['index.js'], undefined);
        assert.equal(wb.files['dest/index.js'], 'console.log("root");\n');
        assert.equal(wb._getExplorerTree().hasClipboard(), false);
      } finally {
        cleanup();
      }
    }
  );

  await runTest(
    '9. Context menus: single item, multi-select batch (Compare + Delete N), and empty Explorer root menu',
    () => {
      const { host, wb, cleanup } = mountWorkbench({
        files: {
          'alpha.js': 'const a = 1;\n',
          'beta.js': 'const b = 2;\n',
          'src/main.js': 'const m = 3;\n'
        }
      });
      try {
        const explorer = host.querySelector('#cl-explorer-list');

        // Single file menu includes Cut, Copy, Paste (Paste disabled when clipboard empty)
        const alphaEl = explorer.querySelector('.codelab-file-item[data-cl-file="alpha.js"]');
        assert.equal(wb._openContextMenuForTarget(alphaEl), true);
        let menuSlot = host.querySelector('#cl-context-menu-slot');
        assert.ok(menuSlot.querySelector('[data-ctx-action="explorer-cut"]'));
        assert.ok(menuSlot.querySelector('[data-ctx-action="explorer-copy"]'));
        const pasteBtnDisabled = menuSlot.querySelector('[data-ctx-action="explorer-paste"]');
        assert.ok(pasteBtnDisabled);
        assert.equal(pasteBtnDisabled.getAttribute('aria-disabled'), 'true');
        wb.closeContextMenu();

        // Single folder menu includes Duplicate Folder
        const srcEl = explorer.querySelector('.codelab-folder-item[data-cl-folder="src"]');
        assert.equal(wb._openContextMenuForTarget(srcEl), true);
        assert.ok(menuSlot.querySelector('[data-ctx-action="duplicate-folder"]'));
        wb.closeContextMenu();

        // Empty space root menu includes New File, New Folder, Paste
        wb.copyExplorerPaths(['alpha.js']);
        assert.equal(wb._openContextMenuForTarget(explorer), true);
        assert.ok(menuSlot.querySelector('[data-ctx-action="new-file-in-folder"]'));
        assert.ok(menuSlot.querySelector('[data-ctx-action="new-subfolder"]'));
        const rootPasteBtn = menuSlot.querySelector('[data-ctx-action="explorer-paste"]');
        assert.ok(rootPasteBtn);
        assert.notEqual(rootPasteBtn.getAttribute('aria-disabled'), 'true');
        wb.closeContextMenu();

        // Multi-selection of 2 files shows Cut, Copy, Compare Selected, Delete 2 Items
        const ctrl = wb._getExplorerTree();
        ctrl.selectSingle('alpha.js');
        ctrl.toggleSelect('beta.js');
        assert.equal(wb._openContextMenuForTarget(alphaEl), true);
        assert.ok(menuSlot.querySelector('[data-ctx-action="explorer-compare-selected"]'));
        const batchDelBtn = menuSlot.querySelector('[data-ctx-action="explorer-delete-selected"]');
        assert.ok(batchDelBtn);
        assert.ok(batchDelBtn.textContent.includes('Delete 2 Items'));
        wb.closeContextMenu();
      } finally {
        cleanup();
      }
    }
  );

  await runTest(
    '10. Batch Delete confirmation modal deletes pruned selection in one dialog',
    async () => {
      const { host, wb, cleanup } = mountWorkbench({
        files: {
          'src/a.js': '1',
          'src/b.js': '2',
          'keep.js': '3',
          'remove.js': '4'
        }
      });
      try {
        const ctrl = wb._getExplorerTree();
        ctrl.selectSingle('src');
        ctrl.toggleSelect('src/a.js');
        ctrl.toggleSelect('remove.js');

        const promise = wb._confirmDeletePaths(ctrl.getPrunedSelection());
        const modal = host.querySelector('#delete-confirm-modal');
        assert.ok(modal, 'Batch delete confirmation modal must open');
        const title = modal.querySelector('#cl-delete-modal-title');
        assert.ok(title.textContent.includes('Delete 2 Items?'));

        const confirmBtn = modal.querySelector('[data-cl-action="confirm-delete"]');
        confirmBtn.dispatchEvent(new DOMEvent('click', { bubbles: true }));
        const confirmed = await promise;
        assert.equal(confirmed, true);
        assert.equal(wb.files['src/a.js'], undefined);
        assert.equal(wb.files['src/b.js'], undefined);
        assert.equal(wb.files['remove.js'], undefined);
        assert.equal(wb.files['keep.js'], '3');
      } finally {
        cleanup();
      }
    }
  );

  await runTest(
    '11. ARIA Tree View keyboard navigation, roving tabindex, and inline input bypass',
    () => {
      const { host, wb, cleanup } = mountWorkbench({
        files: {
          'src/app.js': 'console.log(1);\n',
          'index.js': 'console.log(2);\n'
        }
      });
      try {
        const explorer = host.querySelector('#cl-explorer-list');
        const folderWrapper = explorer.querySelector('.codelab-folder-item[data-cl-folder="src"]');
        const folderToggle = folderWrapper.querySelector('button.codelab-folder-toggle');
        assert.equal(
          folderWrapper.getAttribute('tabindex'),
          null,
          '.codelab-folder-item wrapper must not have tabindex'
        );

        // Press ArrowLeft on expanded src folder -> collapses src
        folderToggle.dispatchEvent(new DOMEvent('keydown', { key: 'ArrowLeft', bubbles: true }));
        assert.equal(wb.collapsedFolders.has('src'), true);

        // Press ArrowRight on collapsed src folder -> expands src
        const collapsedToggle = explorer.querySelector(
          '.codelab-folder-item[data-cl-folder="src"] .codelab-folder-toggle'
        );
        collapsedToggle.dispatchEvent(
          new DOMEvent('keydown', { key: 'ArrowRight', bubbles: true })
        );
        assert.equal(wb.collapsedFolders.has('src'), false);

        // Inline rename input bypasses Explorer keyboard shortcuts
        wb.startInlineRename('file', 'index.js');
        const renameInput = explorer.querySelector('#cl-tree-rename-input');
        assert.ok(renameInput, 'Inline rename input must render');
        const ev = new DOMEvent('keydown', { key: 'ArrowDown', bubbles: true });
        renameInput.dispatchEvent(ev);
        assert.equal(
          ev.defaultPrevented,
          false,
          'ArrowDown inside inline input must not be hijacked'
        );
      } finally {
        cleanup();
      }
    }
  );

  console.log(`\nSummary: ${passed} passed, ${failed} failed\n`);
  process.exit(failed > 0 ? 1 : 0);
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});
