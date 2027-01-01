#!/usr/bin/env node
'use strict';

/**
 * Unit & Workbench Integration Suite for shared TreeController, syncTreeAria,
 * strict Explorer ARIA tree + sibling toolbar scoping, context menu focus return,
 * and Problems panel TreeController + WCAG 2.5.3 Label-in-Name.
 */

const assert = require('node:assert/strict');
const { doc, DOMEvent } = require('./helpers/mock-dom.js');
const loader = require('./helpers/load.js');

const CodeLab = loader.loadCodeLab();
const Modular = CodeLab.CodeLabModular || globalThis.CodeLabModular;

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
    labId: options.labId || `tree-ctrl-${Date.now()}-${Math.random().toString(36).slice(2, 7)}`,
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

function buildStandaloneTree() {
  const tree = doc.createElement('div');
  tree.setAttribute('role', 'tree');
  tree.setAttribute('aria-label', 'Demo tree');

  const folderA = doc.createElement('button');
  folderA.setAttribute('role', 'treeitem');
  folderA.setAttribute('aria-expanded', 'true');
  folderA.textContent = 'alpha';
  tree.appendChild(folderA);

  const groupA = doc.createElement('div');
  groupA.setAttribute('role', 'group');

  const child1 = doc.createElement('button');
  child1.setAttribute('role', 'treeitem');
  child1.textContent = 'beta.js';
  groupA.appendChild(child1);

  const child2 = doc.createElement('button');
  child2.setAttribute('role', 'treeitem');
  child2.textContent = 'gamma.js';
  groupA.appendChild(child2);

  tree.appendChild(groupA);

  const folderB = doc.createElement('button');
  folderB.setAttribute('role', 'treeitem');
  folderB.setAttribute('aria-expanded', 'false');
  folderB.textContent = 'delta';
  tree.appendChild(folderB);

  const leafC = doc.createElement('button');
  leafC.setAttribute('role', 'treeitem');
  leafC.textContent = 'zeta.md';
  tree.appendChild(leafC);

  doc.body.appendChild(tree);
  return { tree, folderA, groupA, child1, child2, folderB, leafC };
}

async function main() {
  console.log('\n════════════════════════════════════════════════════════════════════════════');
  console.log('   TreeController & Accessibility Regression Suite');
  console.log('════════════════════════════════════════════════════════════════════════════\n');

  assert.ok(Modular, 'CodeLabModular must be exported');
  const { TreeController, syncTreeAria, getVisibleTreeItems } = Modular;
  assert.equal(typeof TreeController, 'function', 'TreeController must be exported');
  assert.equal(typeof syncTreeAria, 'function', 'syncTreeAria must be exported');
  assert.equal(typeof getVisibleTreeItems, 'function', 'getVisibleTreeItems must be exported');

  await runTest(
    '1. syncTreeAria computes aria-level, aria-setsize, aria-posinset, and roving tabindex',
    () => {
      const { tree, folderA, child1, child2, folderB, leafC } = buildStandaloneTree();
      try {
        const active = syncTreeAria({ container: tree });
        assert.equal(active, folderA);
        assert.equal(folderA.getAttribute('tabindex'), '0');
        assert.equal(child1.getAttribute('tabindex'), '-1');
        assert.equal(child2.getAttribute('tabindex'), '-1');
        assert.equal(folderB.getAttribute('tabindex'), '-1');
        assert.equal(leafC.getAttribute('tabindex'), '-1');

        assert.equal(folderA.getAttribute('aria-level'), '1');
        assert.equal(folderA.getAttribute('aria-setsize'), '3');
        assert.equal(folderA.getAttribute('aria-posinset'), '1');

        assert.equal(child1.getAttribute('aria-level'), '2');
        assert.equal(child1.getAttribute('aria-setsize'), '2');
        assert.equal(child1.getAttribute('aria-posinset'), '1');

        assert.equal(child2.getAttribute('aria-level'), '2');
        assert.equal(child2.getAttribute('aria-setsize'), '2');
        assert.equal(child2.getAttribute('aria-posinset'), '2');

        assert.equal(folderB.getAttribute('aria-level'), '1');
        assert.equal(folderB.getAttribute('aria-setsize'), '3');
        assert.equal(folderB.getAttribute('aria-posinset'), '2');

        assert.equal(leafC.getAttribute('aria-level'), '1');
        assert.equal(leafC.getAttribute('aria-setsize'), '3');
        assert.equal(leafC.getAttribute('aria-posinset'), '3');
      } finally {
        tree.remove();
      }
    }
  );

  await runTest(
    '2. TreeController handles ArrowDown, ArrowUp, ArrowRight, ArrowLeft, Home, End, Enter, Space, and typeahead',
    () => {
      const { tree, folderA, groupA, child1, child2, folderB, leafC } = buildStandaloneTree();
      let lastFocused = null;
      for (const el of [folderA, child1, child2, folderB, leafC]) {
        el.focus = () => {
          lastFocused = el;
        };
      }
      const events = [];
      const ctrl = new TreeController({
        container: tree,
        onExpand: (item) => {
          events.push(`expand:${item.textContent}`);
          item.setAttribute('aria-expanded', 'true');
        },
        onCollapse: (item) => {
          events.push(`collapse:${item.textContent}`);
          item.setAttribute('aria-expanded', 'false');
          if (item === folderA) groupA.hidden = true;
        },
        onActivate: (item, _idx, ev) => {
          events.push(`activate:${item.textContent}:${ev.key}`);
        }
      });
      try {
        folderA.focus();

        // ArrowDown -> child1
        folderA.dispatchEvent(new DOMEvent('keydown', { key: 'ArrowDown', bubbles: true }));
        assert.equal(lastFocused, child1);
        assert.equal(child1.getAttribute('tabindex'), '0');
        assert.equal(folderA.getAttribute('tabindex'), '-1');

        // ArrowLeft on child1 -> parent folderA
        child1.dispatchEvent(new DOMEvent('keydown', { key: 'ArrowLeft', bubbles: true }));
        assert.equal(lastFocused, folderA);

        // ArrowRight on expanded folderA -> first child (child1)
        folderA.dispatchEvent(new DOMEvent('keydown', { key: 'ArrowRight', bubbles: true }));
        assert.equal(lastFocused, child1);

        // End -> leafC; Home -> folderA
        child1.dispatchEvent(new DOMEvent('keydown', { key: 'End', bubbles: true }));
        assert.equal(lastFocused, leafC);
        leafC.dispatchEvent(new DOMEvent('keydown', { key: 'Home', bubbles: true }));
        assert.equal(lastFocused, folderA);

        // First-character typeahead 'g' -> gamma.js (child2)
        folderA.dispatchEvent(new DOMEvent('keydown', { key: 'g', bubbles: true }));
        assert.equal(lastFocused, child2);

        // ArrowUp -> child1
        child2.dispatchEvent(new DOMEvent('keydown', { key: 'ArrowUp', bubbles: true }));
        assert.equal(lastFocused, child1);

        // Enter & Space activate
        child1.dispatchEvent(new DOMEvent('keydown', { key: 'Enter', bubbles: true }));
        child1.dispatchEvent(new DOMEvent('keydown', { key: ' ', bubbles: true }));
        assert.deepEqual(events.slice(0, 2), ['activate:beta.js:Enter', 'activate:beta.js: ']);

        // ArrowLeft on expanded folderA -> collapse
        folderA.focus();
        folderA.dispatchEvent(new DOMEvent('keydown', { key: 'ArrowLeft', bubbles: true }));
        assert.equal(folderA.getAttribute('aria-expanded'), 'false');
        assert.equal(events.includes('collapse:alpha'), true);

        // ArrowRight on collapsed folderB -> expand
        folderB.focus();
        folderB.dispatchEvent(new DOMEvent('keydown', { key: 'ArrowRight', bubbles: true }));
        assert.equal(folderB.getAttribute('aria-expanded'), 'true');
        assert.equal(events.includes('expand:delta'), true);
      } finally {
        ctrl.dispose();
        tree.remove();
      }
    }
  );

  await runTest(
    '3. Explorer #cl-explorer-list renders strict role="tree"/role="group"/role="treeitem" with zero .codelab-node-actions and scopes sibling toolbar to active folder',
    () => {
      const { host, wb, cleanup } = mountWorkbench({
        files: {
          'src/utils/math.js': 'export const add = (a, b) => a + b;\n',
          'index.js': 'console.log(1);\n'
        }
      });
      try {
        const explorer = host.querySelector('#cl-explorer-list');
        assert.equal(explorer.getAttribute('role'), 'tree');
        assert.equal(
          explorer.querySelectorAll('.codelab-node-actions, .codelab-node-action').length,
          0,
          '#cl-explorer-list must contain zero .codelab-node-actions buttons'
        );

        // All interactive buttons inside #cl-explorer-list must have role="treeitem"
        const buttonsInTree = Array.from(explorer.querySelectorAll('button'));
        assert.ok(buttonsInTree.length >= 4);
        for (const btn of buttonsInTree) {
          assert.equal(
            btn.getAttribute('role'),
            'treeitem',
            'Every button inside #cl-explorer-list must be role="treeitem"'
          );
          assert.ok(btn.getAttribute('aria-level'), 'Every treeitem must have aria-level');
          assert.ok(btn.getAttribute('aria-setsize'), 'Every treeitem must have aria-setsize');
          assert.ok(btn.getAttribute('aria-posinset'), 'Every treeitem must have aria-posinset');
        }

        // Nested role="group" containers exist for expanded folders
        const srcGroup = explorer.querySelector('[role="group"][data-cl-folder-group="src"]');
        assert.ok(srcGroup, 'Expanded src folder must have a nested role="group" container');
        const utilsGroup = srcGroup.querySelector(
          '[role="group"][data-cl-folder-group="src/utils"]'
        );
        assert.ok(utilsGroup, 'Expanded src/utils folder must have a nested role="group"');

        // Focus src folder via ArrowDown/Home and verify sibling toolbar scopes to src
        const srcToggle = explorer.querySelector(
          '.codelab-folder-item[data-cl-folder="src"] .codelab-folder-toggle'
        );
        srcToggle.focus();
        srcToggle.dispatchEvent(new DOMEvent('keydown', { key: 'Home', bubbles: true }));
        const newFileToolbarBtn = host.querySelector(
          '#cl-sidebar-explorer .codelab-explorer__actions [data-cl-action="new-file-root"]'
        );
        assert.ok(newFileToolbarBtn, 'Sibling explorer toolbar must expose new-file-root');
        assert.equal(newFileToolbarBtn.getAttribute('data-cl-target-folder'), 'src');
        assert.equal(newFileToolbarBtn.getAttribute('aria-label'), 'New File in src');

        // Clicking sibling toolbar New File starts inline create inside src
        newFileToolbarBtn.click();
        assert.ok(wb.creatingItem, 'Clicking scoped New File must start inline creation');
        assert.equal(wb.creatingItem.parentFolder, 'src');
      } finally {
        cleanup();
      }
    }
  );

  await runTest(
    '4. Folder context menu passes focusable .codelab-folder-toggle and Escape restores focus to treeitem even after DOM re-render',
    () => {
      const { host, wb, cleanup } = mountWorkbench({
        files: {
          'src/app.js': 'console.log(1);\n',
          'index.js': 'console.log(2);\n'
        }
      });
      try {
        const explorer = host.querySelector('#cl-explorer-list');
        const folderWrap = explorer.querySelector('.codelab-folder-item[data-cl-folder="src"]');
        const folderToggle = folderWrap.querySelector('.codelab-folder-toggle');
        let restoredToOriginal = false;
        folderToggle.focus = () => {
          restoredToOriginal = true;
          doc.activeElement = folderToggle;
        };
        folderToggle.focus();
        restoredToOriginal = false;

        // Opening context menu on folder wrapper still resolves returnFocusEl to .codelab-folder-toggle
        assert.equal(wb._openContextMenuForTarget(folderWrap), true);
        assert.equal(wb._contextMenuReturnFocusEl, folderToggle);

        const menu = host.querySelector('.codelab-context-menu');
        assert.ok(menu);
        const firstMenuItem = menu.querySelector('[role="menuitem"]');
        doc.activeElement = firstMenuItem;

        // Escape restores focus directly to folderToggle
        firstMenuItem.dispatchEvent(new DOMEvent('keydown', { key: 'Escape', bubbles: true }));
        assert.equal(restoredToOriginal, true, 'Escape must invoke focus() on folderToggle');
        assert.equal(doc.activeElement, folderToggle);

        // Re-open, force a DOM re-render so the saved element is detached, then Escape
        assert.equal(wb._openContextMenuForTarget(folderToggle), true);
        wb._renderFileLists();
        folderToggle.isConnected = false;
        const freshToggle = explorer.querySelector(
          '.codelab-folder-item[data-cl-folder="src"] .codelab-folder-toggle'
        );
        let restoredToFresh = false;
        freshToggle.focus = () => {
          restoredToFresh = true;
          doc.activeElement = freshToggle;
        };
        const menu2 = host.querySelector('.codelab-context-menu');
        const item2 = menu2.querySelector('[role="menuitem"]');
        doc.activeElement = item2;
        item2.dispatchEvent(new DOMEvent('keydown', { key: 'Escape', bubbles: true }));
        assert.equal(
          restoredToFresh,
          true,
          'Escape must restore focus to the live folder treeitem after DOM re-render'
        );
        assert.equal(doc.activeElement, freshToggle);
      } finally {
        doc.activeElement = null;
        cleanup();
      }
    }
  );

  await runTest(
    '5. Problems panel #cl-problems-list uses TreeController with role="tree"/"group"/"treeitem" and WCAG 2.5.3 Label-in-Name',
    () => {
      const { host, wb, cleanup } = mountWorkbench({
        files: {
          'app.js': 'const x = 1;\nconst y = 2;\n',
          'utils.js': 'export const u = 1;\n'
        }
      });
      try {
        const store = wb._ensureDiagnosticsStore();
        store.add({
          id: 'p1',
          file: 'app.js',
          line: 2,
          col: 7,
          severity: 'error',
          message: 'Unexpected identifier y',
          source: 'eslint'
        });
        store.add({
          id: 'p2',
          file: 'utils.js',
          line: 1,
          col: 1,
          severity: 'warning',
          message: 'Unused export u',
          source: 'ts'
        });
        wb.openProblemsPanel();

        const listEl = host.querySelector('#cl-problems-list');
        assert.ok(listEl, '#cl-problems-list must exist');
        assert.equal(listEl.getAttribute('role'), 'tree');

        const groupHeaders = Array.from(listEl.querySelectorAll('.codelab-problems-group__header'));
        assert.equal(groupHeaders.length, 2);
        assert.equal(groupHeaders[0].getAttribute('role'), 'treeitem');
        assert.equal(groupHeaders[0].getAttribute('aria-expanded'), 'true');
        assert.equal(groupHeaders[0].getAttribute('aria-level'), '1');
        assert.equal(groupHeaders[0].getAttribute('tabindex'), '0');

        const problemItems = Array.from(listEl.querySelectorAll('.codelab-problem-item'));
        assert.equal(problemItems.length, 2);
        for (const item of problemItems) {
          assert.equal(item.getAttribute('role'), 'treeitem');
          assert.equal(item.getAttribute('aria-level'), '2');
          assert.equal(
            item.getAttribute('aria-label'),
            null,
            '.codelab-problem-item must not set a mismatched aria-label'
          );
          const srPrefix = item.querySelector('.codelab-sr-only');
          assert.ok(srPrefix, '.codelab-problem-item must include visually hidden severity prefix');
          const fullText = String(item.textContent || '')
            .replace(/\s+/g, ' ')
            .trim();
          const msg = String(item.querySelector('.codelab-problem-item__msg').textContent || '');
          const src = String(item.querySelector('.codelab-problem-item__source').textContent || '');
          const loc = String(
            item.querySelector('.codelab-problem-item__location').textContent || ''
          );
          const idxMsg = fullText.indexOf(msg);
          const idxSrc = fullText.indexOf(src);
          const idxLoc = fullText.indexOf(loc);
          assert.ok(
            idxMsg >= 0 && idxSrc > idxMsg && idxLoc > idxSrc,
            'Presentation order preserved'
          );
        }

        // ArrowDown from first group header -> first problem item gets tabindex="0"
        groupHeaders[0].dispatchEvent(new DOMEvent('keydown', { key: 'ArrowDown', bubbles: true }));
        assert.equal(problemItems[0].getAttribute('tabindex'), '0');
        assert.equal(groupHeaders[0].getAttribute('tabindex'), '-1');

        // ArrowLeft from problem item -> parent group header gets tabindex="0"
        problemItems[0].dispatchEvent(new DOMEvent('keydown', { key: 'ArrowLeft', bubbles: true }));
        assert.equal(groupHeaders[0].getAttribute('tabindex'), '0');
        assert.equal(problemItems[0].getAttribute('tabindex'), '-1');

        // ArrowLeft on expanded group header -> collapses group and sets roving tabindex on header
        groupHeaders[0].dispatchEvent(new DOMEvent('keydown', { key: 'ArrowLeft', bubbles: true }));
        const collapsedHeader = host.querySelector(
          '#cl-problems-list .codelab-problems-group__header[data-problem-group="app.js"]'
        );
        assert.equal(collapsedHeader.getAttribute('aria-expanded'), 'false');
        assert.equal(collapsedHeader.getAttribute('tabindex'), '0');

        // ArrowRight on collapsed group header -> expands group
        collapsedHeader.dispatchEvent(
          new DOMEvent('keydown', { key: 'ArrowRight', bubbles: true })
        );
        const expandedHeader = host.querySelector(
          '#cl-problems-list .codelab-problems-group__header[data-problem-group="app.js"]'
        );
        assert.equal(expandedHeader.getAttribute('aria-expanded'), 'true');
        assert.equal(expandedHeader.getAttribute('tabindex'), '0');

        // ArrowDown -> child item gets tabindex="0", Enter -> opens app.js at line 2 col 7
        expandedHeader.dispatchEvent(new DOMEvent('keydown', { key: 'ArrowDown', bubbles: true }));
        const childItem = host.querySelector(
          '#cl-problems-list .codelab-problem-item[tabindex="0"]'
        );
        assert.ok(childItem, 'ArrowDown must move roving tabindex to child problem item');
        assert.equal(childItem.getAttribute('data-cl-problem-file'), 'app.js');
        childItem.dispatchEvent(new DOMEvent('keydown', { key: 'Enter', bubbles: true }));
        assert.equal(wb.activeFile, 'app.js');
        assert.equal(wb.cursorPos.lineNumber, 2);
        assert.equal(wb.cursorPos.column, 7);
      } finally {
        cleanup();
      }
    }
  );

  console.log(`\nTreeController Suite Complete: ${passed} passed, ${failed} failed\n`);
  if (failed > 0) process.exit(1);
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});
