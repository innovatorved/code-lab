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
    '3. Explorer exposes role="tree", flat folder role="treeitem" with aria-expanded/aria-level, and labeled sibling actions',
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
          assert.equal(
            toggleBtn.querySelectorAll('button, [role="button"]').length,
            0,
            'Folder treeitem button must not nest action buttons'
          );

          const actions = Array.from(
            row.querySelectorAll('.codelab-node-actions button.codelab-node-action')
          );
          assert.equal(actions.length, 4, 'Folder row must have 4 sibling action buttons');
          for (const act of actions) {
            assert.ok(
              (act.getAttribute('aria-label') || '').trim().length > 0,
              'Every folder action button must have an explicit aria-label'
            );
          }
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

  await runTest(
    '6. Shared a11y-controls helpers enforce ARIA labels, aria-hidden SVGs, Label-in-Name, and aria-pressed sync',
    () => {
      const comps = globalThis.CodeLabWorkbenchComponents || {};
      assert.equal(typeof comps.renderIconButton, 'function');
      assert.equal(typeof comps.renderToggleButton, 'function');
      assert.equal(typeof comps.syncToggleButtonState, 'function');
      assert.equal(typeof comps.renderLabeledButton, 'function');
      assert.equal(typeof comps.formatPreviewConsoleAriaLabel, 'function');

      assert.throws(
        () => comps.renderIconButton({ ariaLabel: '   ', iconHtml: '<svg></svg>' }),
        /ariaLabel/,
        'renderIconButton must reject empty ariaLabel'
      );

      const iconHtml = comps.renderIconButton({
        variant: 'preview',
        action: 'preview-reload',
        ariaLabel: 'Reload preview',
        iconHtml: '<svg width="14" height="14"></svg>'
      });
      assert.ok(iconHtml.includes('class="codelab-preview-btn"'));
      assert.ok(iconHtml.includes('aria-label="Reload preview"'));
      assert.ok(iconHtml.includes('<svg aria-hidden="true"'));

      const labeledHtml = comps.renderLabeledButton({
        variant: 'custom',
        className: 'codelab-guide__expand-btn',
        label: 'Guide',
        ariaLabel: 'Expand sidebar',
        iconHtml: '<svg width="13" height="13"></svg>'
      });
      assert.ok(
        labeledHtml.includes('aria-label="Guide, Expand sidebar"'),
        'renderLabeledButton must keep visible label inside accessible name'
      );
      assert.ok(labeledHtml.includes('<svg aria-hidden="true"'));

      const toggleHtml = comps.renderToggleButton({
        variant: 'custom',
        className: 'codelab-segmented__btn',
        id: 'cl-test-toggle',
        label: 'Starter',
        pressed: true
      });
      assert.ok(toggleHtml.includes('class="codelab-segmented__btn active"'));
      assert.ok(toggleHtml.includes('aria-pressed="true"'));

      const el = doc.createElement('button');
      comps.syncToggleButtonState(el, true, { ariaLabel: 'Preview Console (2 logs)' });
      assert.equal(el.classList.contains('active'), true);
      assert.equal(el.getAttribute('aria-pressed'), 'true');
      assert.equal(el.getAttribute('aria-label'), 'Preview Console (2 logs)');
      comps.syncToggleButtonState(el, false);
      assert.equal(el.classList.contains('active'), false);
      assert.equal(el.getAttribute('aria-pressed'), 'false');

      assert.equal(
        comps.formatPreviewConsoleAriaLabel({ total: 0, errors: 0, warnings: 0 }),
        'Preview Console (0 logs)'
      );
      assert.equal(
        comps.formatPreviewConsoleAriaLabel({ total: 3, errors: 1, warnings: 2 }),
        'Preview Console (3 logs, 1 error, 2 warnings)'
      );
    }
  );

  await runTest(
    '7. Breadcrumbs render as semantic <nav> landmarks and Guide expand button satisfies Label-in-Name',
    () => {
      const { host, wb, cleanup } = mountWorkbench({
        files: {
          'index.js': 'console.log("hello");\n',
          'utils.js': 'export const x = 1;\n'
        },
        steps: [
          {
            id: 'step-1',
            title: 'Step 1',
            description: 'First guided step'
          }
        ]
      });
      try {
        wb._renderBreadcrumbs();
        const primaryBc = host.querySelector('#cl-breadcrumbs');
        assert.ok(primaryBc, 'Expected #cl-breadcrumbs to exist');
        assert.equal(
          String(primaryBc.tagName || '').toLowerCase(),
          'nav',
          '#cl-breadcrumbs must be a semantic <nav> element'
        );
        assert.equal(primaryBc.getAttribute('aria-label'), 'Editor Breadcrumbs');

        const expandBtn = host.querySelector('.codelab-guide__expand-btn');
        assert.ok(expandBtn, 'Expected .codelab-guide__expand-btn in guided lab breadcrumbs');
        const expandAria = expandBtn.getAttribute('aria-label') || '';
        assert.ok(
          expandAria.toLowerCase().startsWith('guide'),
          `Expected .codelab-guide__expand-btn aria-label to start with "Guide", got "${expandAria}"`
        );
        const expandSvg = expandBtn.querySelector('svg');
        assert.ok(expandSvg, 'Expected decorative SVG in .codelab-guide__expand-btn');
        assert.equal(
          expandSvg.getAttribute('aria-hidden'),
          'true',
          'Decorative SVG in .codelab-guide__expand-btn must have aria-hidden="true"'
        );

        wb.splitEditor('horizontal', 'utils.js');
        const secondaryBc = host.querySelector('#cl-breadcrumbs-secondary');
        assert.ok(secondaryBc, 'Expected #cl-breadcrumbs-secondary to exist when split');
        assert.equal(
          String(secondaryBc.tagName || '').toLowerCase(),
          'nav',
          '#cl-breadcrumbs-secondary must be a semantic <nav> element'
        );
        assert.equal(secondaryBc.getAttribute('aria-label'), 'Editor Breadcrumbs (Group 2)');
      } finally {
        cleanup();
      }
    }
  );

  await runTest(
    '8. Web Preview toolbar icon buttons have aria-label and toggle buttons sync aria-pressed',
    () => {
      const { host, wb, cleanup } = mountWorkbench({
        files: {
          'index.html': '<h1>Hello</h1>\n'
        }
      });
      try {
        wb.switchDrawerTab('preview');

        for (const action of [
          'preview-back',
          'preview-forward',
          'preview-reload',
          'preview-more-toggle'
        ]) {
          const btn = host.querySelector(`[data-cl-action="${action}"]`);
          assert.ok(btn, `Expected Web Preview button [data-cl-action="${action}"]`);
          assert.ok(
            (btn.getAttribute('aria-label') || '').trim().length > 0,
            `Web Preview button "${action}" must have a non-empty aria-label`
          );
        }

        const consoleBtn = host.querySelector('[data-cl-action="preview-console-toggle"]');
        assert.ok(consoleBtn, 'Expected preview-console-toggle button');
        assert.equal(consoleBtn.getAttribute('aria-pressed'), 'false');
        assert.ok(
          (consoleBtn.getAttribute('aria-label') || '').includes('Preview Console') &&
            (consoleBtn.getAttribute('aria-label') || '').includes('0 logs'),
          `Expected preview-console-toggle aria-label to announce Preview Console and count, got "${consoleBtn.getAttribute('aria-label')}"`
        );

        wb.previewState.consoleLogs = [
          { level: 'log', text: 'ready', timestamp: Date.now() },
          { level: 'error', text: 'boom', timestamp: Date.now() }
        ];
        wb.previewState.consoleOpen = true;
        wb._updatePreviewConsoleUI();
        assert.equal(consoleBtn.getAttribute('aria-pressed'), 'true');
        assert.equal(consoleBtn.classList.contains('active'), true);
        assert.ok(
          (consoleBtn.getAttribute('aria-label') || '').includes('Preview Console') &&
            (consoleBtn.getAttribute('aria-label') || '').includes('2 logs') &&
            (consoleBtn.getAttribute('aria-label') || '').includes('1 error'),
          `Expected updated preview-console-toggle aria-label, got "${consoleBtn.getAttribute('aria-label')}"`
        );

        const maxBtn = host.querySelector('[data-cl-action="preview-maximize"]');
        assert.ok(maxBtn, 'Expected preview-maximize button');
        assert.equal(maxBtn.getAttribute('aria-pressed'), 'false');
        assert.ok((maxBtn.getAttribute('aria-label') || '').includes('Maximize Preview'));
        wb._togglePreviewMaximize();
        assert.equal(maxBtn.getAttribute('aria-pressed'), 'true');
        assert.equal(maxBtn.classList.contains('active'), true);
        assert.ok((maxBtn.getAttribute('aria-label') || '').includes('Restore Preview'));

        const dockBtn = host.querySelector('[data-cl-action="preview-dock-toggle"]');
        assert.ok(dockBtn, 'Expected preview-dock-toggle button');
        assert.equal(dockBtn.getAttribute('aria-pressed'), 'false');

        const modeBtns = Array.from(host.querySelectorAll('[data-cl-action="preview-mode"]'));
        assert.equal(modeBtns.length, 3);
        for (const btn of modeBtns) {
          assert.ok(
            (btn.getAttribute('aria-label') || '').trim().length > 0,
            'preview-mode button must have non-empty aria-label'
          );
          assert.equal(
            btn.getAttribute('aria-pressed'),
            btn.dataset.mode === 'desktop' ? 'true' : 'false'
          );
        }
      } finally {
        cleanup();
      }
    }
  );

  await runTest(
    '9. Diff editor Starter and Solution toggles expose accurate aria-pressed state',
    () => {
      const diffMod = require('../dist/chunks/diff-editor.js');
      const DiffManager = diffMod && diffMod.CodeLabDiffEditorManager;
      assert.equal(typeof DiffManager, 'function', 'Expected CodeLabDiffEditorManager from chunk');

      const { host, wb, cleanup } = mountWorkbench({
        files: { 'index.js': 'const a = 2;\n' }
      });
      try {
        wb.starterFiles = { 'index.js': 'const a = 1;\n' };
        wb.solutionFiles = { 'index.js': 'const a = 3;\n' };
        wb.monaco = {
          editor: {
            createDiffEditor: () => ({
              setModel() {},
              dispose() {}
            }),
            createModel: (val) => ({
              getValue: () => val,
              onDidChangeContent() {},
              dispose() {}
            })
          }
        };

        const mgr = new DiffManager(wb);
        assert.equal(mgr.openInlineDiff('index.js', 'starter'), true);
        const starterBtn = host.querySelector('#cl-diff-toggle-starter');
        const solutionBtn = host.querySelector('#cl-diff-toggle-solution');
        assert.ok(starterBtn && solutionBtn, 'Expected Starter and Solution diff toggle buttons');
        assert.equal(starterBtn.getAttribute('aria-pressed'), 'true');
        assert.equal(solutionBtn.getAttribute('aria-pressed'), 'false');

        assert.equal(mgr.openInlineDiff('index.js', 'solution'), true);
        const starterBtn2 = host.querySelector('#cl-diff-toggle-starter');
        const solutionBtn2 = host.querySelector('#cl-diff-toggle-solution');
        assert.equal(starterBtn2.getAttribute('aria-pressed'), 'false');
        assert.equal(solutionBtn2.getAttribute('aria-pressed'), 'true');
        mgr.closeInlineDiff();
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
