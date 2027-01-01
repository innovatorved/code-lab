#!/usr/bin/env node
'use strict';

/**
 * Regression suite for flattened interactive controls and shared TablistController
 * (WCAG 2.2 SC 4.1.2, 1.3.1, 2.1.1).
 */

const assert = require('node:assert/strict');
const { doc, DOMEvent } = require('./helpers/mock-dom.js');
const loader = require('./helpers/load.js');

const CodeLab = loader.loadCodeLab();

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
    labId: options.labId || `a11y-${Date.now()}-${Math.random().toString(36).slice(2, 7)}`,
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

async function main() {
  console.log('\n════════════════════════════════════════════════════════════════════════════');
  console.log('   Accessibility Regression Suite: Flattened Controls & TablistController');
  console.log('════════════════════════════════════════════════════════════════════════════\n');

  await runTest(
    '1. Flattened editor tabs (file, Welcome, Settings) have sibling buttons and valid ARIA wiring',
    () => {
      const { host, wb, cleanup } = mountWorkbench({
        files: { 'a.js': 'const a = 1;\n', 'b.js': 'const b = 2;\n' }
      });
      try {
        wb.openWelcomeTab();
        wb.openSettings();

        const tabStrip = host.querySelector('#cl-tabs');
        assert.ok(tabStrip, '#cl-tabs must exist');
        const tablist = tabStrip.querySelector('[role="tablist"]');
        assert.ok(tablist, '#cl-tabs must expose a role="tablist" owner');
        const owned = (tablist.getAttribute('aria-owns') || '').split(/\s+/).filter(Boolean);
        const tabButtons = Array.from(tabStrip.querySelectorAll('[role="tab"]'));
        assert.ok(tabButtons.length >= 4, 'Expected Welcome, a.js, b.js, and Settings tabs');
        assert.equal(
          owned.length,
          tabButtons.length,
          'aria-owns must reference all tab button IDs'
        );

        const wrappers = Array.from(tabStrip.querySelectorAll('.codelab-tab'));
        assert.equal(wrappers.length, tabButtons.length);
        for (const wrap of wrappers) {
          assert.equal(
            wrap.getAttribute('role'),
            'presentation',
            '.codelab-tab wrapper must have role="presentation"'
          );
          assert.equal(
            wrap.getAttribute('tabindex'),
            null,
            '.codelab-tab wrapper must not be focusable'
          );
          const primaryBtn = wrap.querySelector('button[role="tab"]');
          const closeBtn = wrap.querySelector('button.codelab-tab__close');
          assert.ok(primaryBtn, 'Each .codelab-tab must have a primary <button role="tab">');
          assert.ok(
            closeBtn,
            'Each .codelab-tab must have a sibling <button class="codelab-tab__close">'
          );
          assert.equal(
            primaryBtn.querySelectorAll('button, [role="button"], [tabindex]').length,
            0,
            'Primary tab button must have no nested interactive controls'
          );
          assert.ok(
            (closeBtn.getAttribute('aria-label') || '').startsWith('Close '),
            'Close button must have explicit aria-label'
          );
          assert.equal(primaryBtn.getAttribute('aria-controls'), 'cl-editor-panel');
          const expectedTabKey =
            wrap.getAttribute('data-cl-file') || wrap.getAttribute('data-cl-tab');
          assert.equal(
            primaryBtn.getAttribute('data-tab-file'),
            expectedTabKey,
            'Primary [role="tab"] button must carry data-tab-file matching its tab key'
          );
        }

        const panel = host.querySelector('#cl-editor-panel');
        assert.ok(panel, '#cl-editor-panel must exist');
        assert.equal(panel.getAttribute('role'), 'tabpanel');
        const activeTab = tabButtons.find((b) => b.getAttribute('aria-selected') === 'true');
        assert.ok(activeTab, 'Exactly one editor tab must be selected');
        assert.equal(activeTab.getAttribute('tabindex'), '0');
        assert.equal(panel.getAttribute('aria-labelledby'), activeTab.getAttribute('id'));
        assert.equal(
          tabButtons.filter((b) => b.getAttribute('tabindex') === '0').length,
          1,
          'Roving tabindex must leave exactly one tab at tabindex="0"'
        );

        // Keyboard navigation with ArrowLeft / Home / End
        activeTab.dispatchEvent(
          new DOMEvent('keydown', { key: 'Home', bubbles: true, cancelable: true })
        );
        assert.equal(
          wb.activeTab,
          '__welcome__',
          'Home key on editor tablist must activate first tab (Welcome)'
        );
        const afterHomeActive = host.querySelector('#cl-tabs [role="tab"][aria-selected="true"]');
        assert.ok(afterHomeActive);
        assert.equal(afterHomeActive.getAttribute('tabindex'), '0');
      } finally {
        cleanup();
      }
    }
  );

  await runTest(
    '2. Flattened terminal session pills render sibling switch and close <button> elements',
    () => {
      const { host, wb, cleanup } = mountWorkbench();
      try {
        wb.switchDrawerTab('terminal');
        wb.createTerminalSession();
        const pills = Array.from(
          host.querySelectorAll('#cl-terminal-sessions .codelab-session-pill')
        );
        assert.equal(pills.length, 2, 'Expected 2 terminal session pills');
        for (const pill of pills) {
          assert.equal(
            pill.getAttribute('role'),
            null,
            '.codelab-session-pill wrapper must be non-interactive'
          );
          assert.equal(
            pill.getAttribute('tabindex'),
            null,
            '.codelab-session-pill wrapper must not have tabindex'
          );
          const switchBtn = pill.querySelector('button.codelab-session-pill__switch');
          const closeBtn = pill.querySelector('button.codelab-session-pill__close');
          assert.ok(switchBtn, 'Session pill must have a switch <button>');
          assert.ok(closeBtn, 'Session pill must have a sibling close <button>');
          assert.ok(
            switchBtn.hasAttribute('aria-pressed'),
            'Session switch button must expose aria-pressed'
          );
          assert.ok(
            (closeBtn.getAttribute('aria-label') || '').startsWith('Close '),
            'Session close button must expose aria-label'
          );
          assert.equal(
            switchBtn.querySelectorAll('button, [role="button"]').length,
            0,
            'Switch button must not nest close control'
          );
        }
      } finally {
        cleanup();
      }
    }
  );

  await runTest(
    '3. Explorer exposes strict role="tree" with nested role="group", folder role="treeitem", and zero non-treeitem node actions',
    () => {
      const { host, wb, cleanup } = mountWorkbench({
        files: {
          'src/utils/math.js': 'export const add = (a, b) => a + b;\n',
          'index.js': 'console.log(1);\n'
        }
      });
      try {
        const explorerList = host.querySelector('#cl-explorer-list');
        assert.ok(explorerList);
        assert.equal(explorerList.getAttribute('role'), 'tree');
        assert.ok(
          explorerList.getAttribute('aria-label'),
          '#cl-explorer-list must expose aria-label'
        );

        const folderWrappers = Array.from(explorerList.querySelectorAll('.codelab-folder-item'));
        assert.equal(folderWrappers.length, 2, 'Expected src and src/utils folder rows');
        for (const row of folderWrappers) {
          assert.equal(
            row.getAttribute('tabindex'),
            null,
            '.codelab-folder-item wrapper must not have tabindex="0"'
          );
          const toggleBtn = row.querySelector('button.codelab-folder-toggle[role="treeitem"]');
          assert.ok(toggleBtn, 'Folder row must expose primary <button role="treeitem">');
          assert.equal(toggleBtn.getAttribute('aria-expanded'), 'true');
          assert.ok(Number(toggleBtn.getAttribute('aria-level')) >= 1);
          assert.ok(Number(toggleBtn.getAttribute('aria-setsize')) >= 1);
          assert.ok(Number(toggleBtn.getAttribute('aria-posinset')) >= 1);
          assert.equal(
            toggleBtn.querySelectorAll('button, [role="button"]').length,
            0,
            'Folder treeitem button must not nest action buttons'
          );
          assert.equal(
            row.querySelectorAll('.codelab-node-actions, button.codelab-node-action').length,
            0,
            'Folder row must not contain non-treeitem .codelab-node-actions buttons inside role="tree"'
          );
        }

        // Sibling explorer header toolbar provides labeled actions outside role="tree"
        const toolbarBtns = Array.from(
          host.querySelectorAll('#cl-sidebar-explorer .codelab-explorer__actions button')
        );
        assert.ok(toolbarBtns.length >= 4, 'Sibling explorer toolbar must expose action buttons');
        for (const act of toolbarBtns) {
          assert.ok(
            (act.getAttribute('aria-label') || '').trim().length > 0,
            'Every explorer toolbar button must have an explicit aria-label'
          );
        }

        // Collapse folder and verify aria-expanded updates to false
        wb.toggleFolder('src');
        const collapsedSrcBtn = explorerList.querySelector(
          '.codelab-folder-item[data-cl-folder="src"] .codelab-folder-toggle'
        );
        assert.equal(collapsedSrcBtn.getAttribute('aria-expanded'), 'false');

        // Verify file items also expose role="treeitem" and aria-level
        const fileBtn = explorerList.querySelector('.codelab-file-item[data-cl-file="index.js"]');
        assert.equal(fileBtn.getAttribute('role'), 'treeitem');
        assert.equal(fileBtn.getAttribute('aria-level'), '1');
      } finally {
        cleanup();
      }
    }
  );

  await runTest(
    '4. All six workbench tablists and SettingsDialogController scope tablist expose aria-controls, aria-selected, roving tabindex, and role="tabpanel"',
    () => {
      const { host, wb, cleanup } = mountWorkbench({
        mode: 'guided',
        steps: [
          { id: 's1', title: 'Step 1', instructions: 'Do step 1', targetFile: 'index.js' },
          { id: 's2', title: 'Step 2', instructions: 'Do step 2', targetFile: 'index.js' }
        ],
        files: { 'index.js': 'console.log(1);\n' }
      });
      try {
        wb.openSettings();
        wb.switchDrawerTab('ports');

        const tablistSelectors = [
          '.codelab-guide__tabs',
          '.codelab-step-pills',
          '#cl-tabs',
          '.codelab-mode-switch',
          '.codelab-drawer__tabs',
          '.codelab-subtabs',
          '[data-role="settings-scopes"]'
        ];

        for (const sel of tablistSelectors) {
          const container = host.querySelector(sel);
          assert.ok(container, `Expected tablist container ${sel} to exist`);
          const tabs = Array.from(container.querySelectorAll('[role="tab"]'));
          assert.ok(tabs.length >= 2 || sel === '#cl-tabs', `Expected tabs inside ${sel}`);
          const visibleTabs = tabs.filter(
            (t) => !t.hidden && !(t.style && t.style.display === 'none')
          );
          assert.equal(
            visibleTabs.filter((t) => t.getAttribute('tabindex') === '0').length,
            1,
            `${sel} must have exactly one visible tab with tabindex="0"`
          );
          for (const tab of tabs) {
            assert.ok(tab.hasAttribute('aria-selected'), `${sel} tab must expose aria-selected`);
            const controlsId = tab.getAttribute('aria-controls');
            assert.ok(controlsId, `${sel} tab must expose aria-controls`);
            const panel = host.querySelector(`#${controlsId}`);
            assert.ok(panel, `${sel} aria-controls="#${controlsId}" must resolve to a DOM element`);
            assert.equal(
              panel.getAttribute('role'),
              'tabpanel',
              `${sel} controlled element must have role="tabpanel"`
            );
            if (tab.getAttribute('aria-selected') === 'true') {
              assert.ok(
                panel.getAttribute('aria-labelledby'),
                `${sel} active tabpanel must have aria-labelledby`
              );
            }
          }
        }

        // Keyboard navigation on HTTP response subtabs
        const previewSubtab = host.querySelector('.codelab-subtabs [data-cl-http-tab="preview"]');
        assert.equal(previewSubtab.getAttribute('aria-selected'), 'true');
        previewSubtab.dispatchEvent(
          new DOMEvent('keydown', { key: 'ArrowRight', bubbles: true, cancelable: true })
        );
        const rawSubtab = host.querySelector('.codelab-subtabs [data-cl-http-tab="raw"]');
        assert.equal(
          rawSubtab.getAttribute('aria-selected'),
          'true',
          'ArrowRight on HTTP subtabs must activate Raw / JSON tab'
        );
        assert.equal(rawSubtab.getAttribute('tabindex'), '0');

        // Keyboard navigation on Settings scope tabs
        const userScopeTab = host.querySelector(
          '[data-role="settings-scopes"] [data-settings-scope="user"]'
        );
        assert.equal(userScopeTab.getAttribute('aria-selected'), 'true');
        userScopeTab.dispatchEvent(
          new DOMEvent('keydown', { key: 'ArrowRight', bubbles: true, cancelable: true })
        );
        const wsScopeTab = host.querySelector(
          '[data-role="settings-scopes"] [data-settings-scope="workspace"]'
        );
        assert.equal(
          wsScopeTab.getAttribute('aria-selected'),
          'true',
          'ArrowRight on Settings scope tabs must activate Workspace scope'
        );
        assert.equal(wsScopeTab.getAttribute('tabindex'), '0');
      } finally {
        cleanup();
      }
    }
  );

  console.log(`\nAccessibility Regression Suite Complete: ${passed} passed, ${failed} failed\n`);
  if (failed > 0) process.exit(1);
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});
