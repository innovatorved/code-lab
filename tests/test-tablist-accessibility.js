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

  await runTest(
    '5. TablistController restores focus on Enter and Space when onActivate re-renders the tablist',
    () => {
      const TablistController =
        (CodeLab.CodeLabModular && CodeLab.CodeLabModular.TablistController) ||
        (globalThis.CodeLabModular && globalThis.CodeLabModular.TablistController);
      assert.equal(typeof TablistController, 'function', 'TablistController must be exported');

      const host = doc.createElement('div');
      doc.body.appendChild(host);
      let focusCalls = [];
      let renderCount = 0;

      let controller = null;
      function renderTabs(activeIdx) {
        if (controller) controller.dispose();
        renderCount++;
        host.innerHTML = '';
        const list = doc.createElement('div');
        list.setAttribute('role', 'tablist');
        const labels = ['Preview', 'Raw / JSON', 'Headers'];
        for (let i = 0; i < labels.length; i++) {
          const btn = doc.createElement('button');
          btn.setAttribute('type', 'button');
          btn.setAttribute('role', 'tab');
          btn.setAttribute('data-idx', String(i));
          btn.setAttribute('aria-selected', i === activeIdx ? 'true' : 'false');
          btn.textContent = labels[i];
          btn.focus = () => {
            focusCalls.push({ renderCount, idx: i });
          };
          list.appendChild(btn);
        }
        host.appendChild(list);
        controller = new TablistController({
          container: list,
          getLiveContainer: () => host.querySelector('[role="tablist"]'),
          onActivate: (_tab, idx) => {
            renderTabs(idx);
          }
        });
        return list;
      }

      try {
        const list1 = renderTabs(0);
        const firstTab = list1.querySelectorAll('[role="tab"]')[0];
        firstTab.dispatchEvent(
          new DOMEvent('keydown', { key: 'Enter', bubbles: true, cancelable: true })
        );
        assert.equal(focusCalls.length, 1, 'Enter must restore focus to the live tab');
        assert.equal(focusCalls[0].idx, 0);
        assert.equal(focusCalls[0].renderCount, 2);

        const list2 = host.querySelector('[role="tablist"]');
        const secondTab = list2.querySelectorAll('[role="tab"]')[1];
        secondTab.dispatchEvent(
          new DOMEvent('keydown', { key: ' ', bubbles: true, cancelable: true })
        );
        assert.equal(focusCalls.length, 2, 'Space must restore focus to the live tab');
        assert.equal(focusCalls[1].idx, 1);
        assert.equal(focusCalls[1].renderCount, 3);
      } finally {
        if (controller) controller.dispose();
        host.remove();
      }
    }
  );

  await runTest(
    '6. Ports panel exposes aria-pressed, port-scoped aria-labels, and semantic table headers',
    () => {
      const { host, wb, cleanup } = mountWorkbench();
      try {
        wb.portTable.registerServer(3000, {
          name: 'api-1',
          fetch: () =>
            new Response('{"ok":true}', {
              headers: { 'content-type': 'application/json', 'x-node': '1' }
            })
        });
        wb.portTable.registerServer(3001, {
          name: 'api-2',
          fetch: () =>
            new Response('{"ok":true}', {
              headers: { 'content-type': 'application/json', 'x-node': '2' }
            })
        });
        wb.httpClientState.activeResponseTab = 'headers';
        wb.httpClientState.lastResponse = {
          status: 200,
          statusText: 'OK',
          durationMs: 4.2,
          size: 11,
          headers: { 'content-type': 'application/json', 'x-node': '1' },
          body: '{"ok":true}'
        };
        wb.switchDrawerTab('ports');

        // 1. .codelab-ports-table column headers have scope="col"
        const portHeaders = Array.from(host.querySelectorAll('.codelab-ports-table thead th'));
        assert.equal(portHeaders.length, 6, 'Expected 6 .codelab-ports-table column headers');
        for (const th of portHeaders) {
          assert.equal(
            th.getAttribute('scope'),
            'col',
            'Every .codelab-ports-table header must have scope="col"'
          );
        }

        // 2. Chaos toggles expose aria-pressed (except crash/recover) & all row buttons have unique port-scoped aria-labels
        const lat3000 = host.querySelector('[data-cl-action="chaos-latency"][data-port="3000"]');
        const err3000 = host.querySelector('[data-cl-action="chaos-error"][data-port="3000"]');
        const crash3000 = host.querySelector('[data-cl-action="chaos-crash"][data-port="3000"]');
        assert.equal(lat3000.getAttribute('aria-pressed'), 'false');
        assert.equal(err3000.getAttribute('aria-pressed'), 'false');
        assert.equal(
          crash3000.getAttribute('aria-pressed'),
          null,
          'chaos-crash omits aria-pressed because its label switches between Crash and Recover'
        );

        const rowButtons = Array.from(
          host.querySelectorAll('.codelab-ports-table tbody button[data-cl-action]')
        );
        assert.ok(rowButtons.length >= 12, 'Expected row action buttons for both ports');
        const labels = rowButtons.map((b) => b.getAttribute('aria-label') || '');
        for (const label of labels) {
          assert.ok(label.length > 0, 'Every port row button must have an aria-label');
        }
        assert.equal(
          new Set(labels).size,
          labels.length,
          'Port row buttons must have unique port-scoped aria-labels across rows'
        );

        // Toggle latency + crash on 3000 and verify updated ARIA states and Heal label
        wb.portTable.setChaosRule(3000, { latencyMs: 200, crashed: true });
        wb._renderDrawerBody();
        const lat3000Active = host.querySelector(
          '[data-cl-action="chaos-latency"][data-port="3000"]'
        );
        const crash3000Active = host.querySelector(
          '[data-cl-action="chaos-crash"][data-port="3000"]'
        );
        const heal3000 = host.querySelector('[data-cl-action="chaos-heal"][data-port="3000"]');
        assert.equal(lat3000Active.getAttribute('aria-pressed'), 'true');
        assert.equal(crash3000Active.getAttribute('aria-pressed'), null);
        assert.match(crash3000Active.getAttribute('aria-label') || '', /Recover.*3000/);
        assert.match(heal3000.getAttribute('aria-label') || '', /Heal.*3000/);

        // 3. .codelab-headers-table has <thead> with scope="col" and tbody <th scope="row">
        const headersColThs = Array.from(host.querySelectorAll('.codelab-headers-table thead th'));
        assert.equal(headersColThs.length, 2, 'Expected Header and Value column headers');
        for (const th of headersColThs) {
          assert.equal(th.getAttribute('scope'), 'col');
        }
        const headersRowThs = Array.from(
          host.querySelectorAll('.codelab-headers-table tbody th.codelab-header-key')
        );
        assert.equal(headersRowThs.length, 2, 'Expected <th scope="row"> for each response header');
        for (const th of headersRowThs) {
          assert.equal(th.getAttribute('scope'), 'row');
        }
      } finally {
        cleanup();
      }
    }
  );

  await runTest(
    '7. Shared a11y-controls helpers enforce ARIA labels, aria-hidden SVGs, Label-in-Name, and aria-pressed sync',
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
    '8. Breadcrumbs render as semantic <nav> landmarks and Guide expand button satisfies Label-in-Name',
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
    '9. Web Preview toolbar icon buttons have aria-label and toggle buttons sync aria-pressed',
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
    '11. Guided Lab pane separates guide view and step pill tabpanels and exposes progressbar, headings, check statuses, and hint disclosure',
    () => {
      const { host, wb, cleanup } = mountWorkbench({
        mode: 'guided',
        steps: [
          {
            id: 's1',
            title: 'Initialize Worker Pool',
            concept: 'Workers isolate CPU-bound tasks from the main thread.',
            instructions: 'Create a pool of workers.',
            targetFile: 'index.js',
            testNames: ['spawns workers', 'handles errors', 'drains queue'],
            hint: 'Use `new Worker()` inside a loop.'
          },
          {
            id: 's2',
            title: 'Schedule Jobs',
            instructions: 'Dispatch tasks to idle workers.',
            targetFile: 'index.js'
          }
        ],
        files: {
          'index.js': 'console.log(1);\n',
          'README.md': '# Architecture Brief\nOverview.'
        }
      });
      try {
        // 1. Distinct tabpanel ownership for .codelab-guide__tabs vs .codelab-step-pills
        const guideStepsTab = host.querySelector('.codelab-guide__tabs [data-cl-guidetab="steps"]');
        const guideReadmeTab = host.querySelector(
          '.codelab-guide__tabs [data-cl-guidetab="readme"]'
        );
        const guidePanel = host.querySelector('#cl-guide-panel');
        const guideContent = host.querySelector('#cl-guide-content');
        const firstStepTab = host.querySelector('.codelab-step-pills [data-cl-step="0"]');

        assert.ok(guidePanel, 'Expected #cl-guide-panel wrapper to exist');
        assert.ok(guideContent, 'Expected #cl-guide-content to exist');
        assert.equal(guideStepsTab.getAttribute('aria-controls'), 'cl-guide-panel');
        assert.equal(guideReadmeTab.getAttribute('aria-controls'), 'cl-guide-panel');
        assert.equal(guidePanel.getAttribute('role'), 'tabpanel');
        assert.equal(guidePanel.getAttribute('aria-labelledby'), guideStepsTab.getAttribute('id'));

        assert.equal(firstStepTab.getAttribute('aria-controls'), 'cl-guide-content');
        assert.equal(guideContent.getAttribute('role'), 'tabpanel');
        assert.equal(guideContent.getAttribute('aria-labelledby'), firstStepTab.getAttribute('id'));
        assert.notEqual(
          guidePanel.getAttribute('aria-labelledby'),
          guideContent.getAttribute('aria-labelledby'),
          '#cl-guide-panel and #cl-guide-content must have distinct aria-labelledby IDs'
        );

        // 2. Progress bar semantics
        wb.completedSteps.add('s1');
        wb.lastTestResults = [
          { name: 'spawns workers', status: 'pass' },
          { name: 'handles errors', status: 'fail' }
        ];
        wb._renderGuidePane();

        const progressBar = host.querySelector('.codelab-step-progress-bar');
        const progressFill = host.querySelector('.codelab-step-progress-bar__fill');
        assert.ok(progressBar, 'Expected .codelab-step-progress-bar');
        assert.equal(progressBar.getAttribute('role'), 'progressbar');
        assert.equal(progressBar.getAttribute('aria-label'), 'Lab completion progress');
        assert.equal(progressBar.getAttribute('aria-valuemin'), '0');
        assert.equal(progressBar.getAttribute('aria-valuemax'), '2');
        assert.equal(progressBar.getAttribute('aria-valuenow'), '1');
        assert.equal(progressBar.getAttribute('aria-valuetext'), '1 of 2 steps completed');
        assert.equal(progressFill.getAttribute('aria-hidden'), 'true');

        // 3. Semantic headings (h2 / h3)
        const stepTitle = host.querySelector('.codelab-step-title');
        const conceptHeading = host.querySelector('.codelab-step-concept__label');
        const checksHeading = host.querySelector('.codelab-step-checks__title');
        assert.equal(stepTitle.tagName, 'H2');
        assert.equal(conceptHeading.tagName, 'H3');
        assert.equal(checksHeading.tagName, 'H3');

        // 4. Semantic check list (ul / li) with hidden glyphs and sr-only statuses
        const checkList = host.querySelector('.codelab-step-checks__list');
        assert.ok(checkList, 'Expected .codelab-step-checks__list');
        assert.equal(checkList.tagName, 'UL');
        const checkItems = Array.from(checkList.querySelectorAll('.codelab-check-item'));
        assert.equal(checkItems.length, 3);
        const expectedStatuses = ['Passed: ', 'Failed: ', 'Not run: '];
        checkItems.forEach((item, idx) => {
          assert.equal(item.tagName, 'LI');
          const iconEl = item.querySelector('.codelab-check-icon');
          const srEl = item.querySelector('.codelab-sr-only');
          assert.equal(iconEl.getAttribute('aria-hidden'), 'true');
          assert.equal(srEl.textContent, expectedStatuses[idx]);
        });

        // 5. Hint disclosure state and toggling
        const hintBox = host.querySelector('#cl-hint-box');
        const hintToggle = host.querySelector('.codelab-hint-toggle');
        const hintBody = host.querySelector('.codelab-hint-body');
        const hintLabel = hintToggle.querySelector('.codelab-hint-toggle__label');
        assert.equal(hintToggle.getAttribute('aria-expanded'), 'false');
        const hintBodyId = hintBody.getAttribute('id');
        assert.ok(
          hintBodyId &&
            hintBodyId.startsWith(wb._getA11yIdPrefix()) &&
            hintBodyId.endsWith('-hint-body'),
          'Hint body ID must be prefixed with workbench a11y prefix'
        );
        assert.equal(hintToggle.getAttribute('aria-controls'), hintBodyId);
        assert.ok(hintBody.hasAttribute('hidden'), 'Hint body must start hidden');
        assert.equal(hintLabel.textContent, 'Show ▾');

        hintToggle.dispatchEvent(new DOMEvent('click', { bubbles: true, cancelable: true }));
        assert.ok(hintBox.classList.contains('open'));
        assert.equal(hintToggle.getAttribute('aria-expanded'), 'true');
        assert.equal(hintBody.hasAttribute('hidden'), false);
        assert.equal(hintLabel.textContent, 'Hide ▴');

        hintToggle.dispatchEvent(new DOMEvent('click', { bubbles: true, cancelable: true }));
        assert.equal(hintBox.classList.contains('open'), false);
        assert.equal(hintToggle.getAttribute('aria-expanded'), 'false');
        assert.equal(hintBody.hasAttribute('hidden'), true);
        assert.equal(hintLabel.textContent, 'Show ▾');

        // 6. Switching to Architecture Brief drops role="tabpanel" and aria-labelledby on #cl-guide-content
        wb.guideTab = 'readme';
        wb._renderGuidePane();
        assert.equal(guidePanel.getAttribute('role'), 'tabpanel');
        assert.equal(guidePanel.getAttribute('aria-labelledby'), guideReadmeTab.getAttribute('id'));
        assert.equal(guideContent.getAttribute('role'), null);
        assert.equal(guideContent.getAttribute('aria-labelledby'), null);

        // 7. Empty steps also drops role="tabpanel" and aria-labelledby on #cl-guide-content
        wb.guideTab = 'steps';
        wb.steps = [];
        wb._renderGuidePane();
        assert.equal(guidePanel.getAttribute('role'), 'tabpanel');
        assert.equal(guidePanel.getAttribute('aria-labelledby'), guideStepsTab.getAttribute('id'));
        assert.equal(guideContent.getAttribute('role'), null);
        assert.equal(guideContent.getAttribute('aria-labelledby'), null);
      } finally {
        cleanup();
      }
    }
  );

  await runTest(
    '10. Diff editor Starter and Solution toggles expose accurate aria-pressed state',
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
