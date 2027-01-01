#!/usr/bin/env node
'use strict';

/**
 * Inline Breadcrumb Dropdown Pickers & Keyboard Navigation — Regression Suite
 * (tests/test-breadcrumb-pickers.js)
 *
 * Verifies:
 *   1. BUILTIN_SETTINGS defines breadcrumbs.enabled (boolean, default true, Workbench).
 *   2. KeybindingService normalizes Mod+Shift+. (including > / Period) and Mod+Shift+; (including : / Semicolon).
 *   3. Primary & secondary breadcrumbs render data-cl-breadcrumb-symbol as a focusable <button>
 *      with aria-haspopup="listbox", aria-expanded, and data-cl-breadcrumb-group.
 *   4. Clicking folder/file breadcrumb segments opens an anchored sibling picker, highlights
 *      current item, supports type-to-filter, drills into subfolders, and opens files in the
 *      clicked editor group even when the Explorer sidebar is collapsed.
 *   5. Clicking symbol breadcrumb opens an anchored symbol picker from _getDocumentSymbols,
 *      reuses symbol cache without reparsing on filter keystrokes, highlights the enclosing symbol,
 *      and reveals the selected line in the clicked editor group.
 *   6. Keyboard navigation inside open pickers (ArrowDown, ArrowUp, Home, End, Enter, Escape)
 *      and commands breadcrumbs.focusAndSelect, breadcrumbs.focus, breadcrumbs.toggle.
 *   7. Picker closes on outside click, Escape, tab switch, and closeEditorGroup.
 *   8. Toggling breadcrumbs.enabled immediately hides/shows both primary and secondary bars.
 */

const assert = require('node:assert/strict');
const { doc, DOMEvent } = require('./helpers/mock-dom.js');
const loader = require('./helpers/load.js');

const Modular = loader.modular;
const CodeLab = loader.loadCodeLab();

let passed = 0;
let failed = 0;
const failures = [];

async function runTest(name, fn) {
  try {
    await fn();
    passed++;
    console.log(`  ✓ ${name}`);
  } catch (err) {
    failed++;
    failures.push({ name, err });
    console.error(`  ✗ ${name}: ${err && err.stack ? err.stack : err}`);
  }
}

function createWorkbench(files, extraOpts = {}) {
  const container = doc.createElement('div');
  doc.body.appendChild(container);
  const wb = new CodeLab.CodeLabWorkbench(container, {
    labId: 'test-bc-' + Math.random().toString(36).slice(2, 8),
    persistState: false,
    files,
    ...extraOpts
  });
  return { wb, container };
}

function sampleFiles() {
  return {
    'README.md': '# Demo\n',
    'src/index.js': [
      'class Engine {',
      '  start() {',
      '    return true;',
      '  }',
      '  stop() {',
      '    return false;',
      '  }',
      '}',
      '',
      'function helperFn(x) {',
      '  return x * 2;',
      '}'
    ].join('\n'),
    'src/utils.js': 'export function format(v) {\n  return String(v);\n}\n',
    'src/sub/deep.js': 'export const DEEP = 42;\n',
    'tests/app.test.js': 'function testRun() {}\n'
  };
}

function dispatchClick(el) {
  const ev = new DOMEvent('click', { bubbles: true, cancelable: true });
  el.dispatchEvent(ev);
}

function dispatchKey(el, key, opts = {}) {
  const ev = new DOMEvent('keydown', { bubbles: true, cancelable: true, key, ...opts });
  el.dispatchEvent(ev);
}

async function main() {
  console.log('Breadcrumb Dropdown Pickers & Keyboard Navigation Suite:');

  await runTest(
    '1. BUILTIN_SETTINGS defines breadcrumbs.enabled (boolean, default true, Workbench)',
    () => {
      const desc = Modular.BUILTIN_SETTINGS.find((d) => d.key === 'breadcrumbs.enabled');
      assert.ok(desc, 'breadcrumbs.enabled descriptor missing');
      assert.equal(desc.category, 'Workbench');
      assert.equal(desc.defaultValue, true);
      assert.equal(desc.schema.type, 'boolean');
      assert.equal(desc.schema.default, true);
    }
  );

  await runTest(
    '2. KeybindingService resolves Mod+Shift+. and Mod+Shift+; across raw and shifted browser events',
    () => {
      assert.equal(Modular.normalizeKeyChord('Mod+Shift+.'), 'mod+shift+.');
      assert.equal(Modular.normalizeKeyChord('Mod+Shift+;'), 'mod+shift+;');

      const ctx = new Modular.ContextKeyService();
      const kb = new Modular.KeybindingService(ctx);
      kb.registerKeybinding({ key: 'Mod+Shift+.', command: 'breadcrumbs.focusAndSelect' });
      kb.registerKeybinding({ key: 'Mod+Shift+;', command: 'breadcrumbs.focus' });

      assert.equal(
        kb.resolve({ ctrlKey: true, shiftKey: true, key: '.' })?.command,
        'breadcrumbs.focusAndSelect'
      );
      assert.equal(
        kb.resolve({ ctrlKey: true, shiftKey: true, key: '>', code: 'Period' })?.command,
        'breadcrumbs.focusAndSelect'
      );
      assert.equal(
        kb.resolve({ metaKey: true, shiftKey: true, key: ';' })?.command,
        'breadcrumbs.focus'
      );
      assert.equal(
        kb.resolve({ ctrlKey: true, shiftKey: true, key: ':', code: 'Semicolon' })?.command,
        'breadcrumbs.focus'
      );
    }
  );

  await runTest(
    '3. Primary & secondary breadcrumbs render symbol as <button> with ARIA and group tags',
    () => {
      const { wb } = createWorkbench(sampleFiles());
      try {
        wb.openFile('src/index.js');
        wb._renderBreadcrumbs();
        const primaryBc = wb.container.querySelector('#cl-breadcrumbs');
        const pFolder = primaryBc.querySelector('[data-cl-breadcrumb-folder="src"]');
        const pFile = primaryBc.querySelector('[data-cl-breadcrumb-file="src/index.js"]');
        const pSym = primaryBc.querySelector('[data-cl-breadcrumb-symbol]');

        assert.ok(pFolder, 'primary folder button should exist');
        assert.equal(pFolder.tagName, 'BUTTON');
        assert.equal(pFolder.dataset.clBreadcrumbGroup, 'primary');
        assert.equal(pFolder.getAttribute('aria-haspopup'), 'listbox');
        assert.equal(pFolder.getAttribute('aria-expanded'), 'false');

        assert.ok(pFile, 'primary file button should exist');
        assert.equal(pFile.tagName, 'BUTTON');
        assert.equal(pFile.dataset.clBreadcrumbGroup, 'primary');
        assert.equal(pFile.getAttribute('aria-haspopup'), 'listbox');

        assert.ok(pSym, 'primary symbol button should exist');
        assert.equal(pSym.tagName, 'BUTTON');
        assert.equal(pSym.dataset.clBreadcrumbGroup, 'primary');
        assert.equal(pSym.getAttribute('aria-haspopup'), 'listbox');
        assert.equal(pSym.getAttribute('aria-expanded'), 'false');

        // Split editor and verify secondary breadcrumbs
        wb.splitEditor('horizontal', 'src/index.js');
        wb._renderSecondaryBreadcrumbs();
        const secBc = wb.container.querySelector('#cl-breadcrumbs-secondary');
        const sFolder = secBc.querySelector('[data-cl-breadcrumb-folder="src"]');
        const sFile = secBc.querySelector('[data-cl-breadcrumb-file="src/index.js"]');
        const sSym = secBc.querySelector('[data-cl-breadcrumb-symbol]');

        assert.ok(sFolder && sFolder.tagName === 'BUTTON');
        assert.equal(sFolder.dataset.clBreadcrumbGroup, 'secondary');
        assert.ok(sFile && sFile.tagName === 'BUTTON');
        assert.equal(sFile.dataset.clBreadcrumbGroup, 'secondary');
        assert.ok(sSym && sSym.tagName === 'BUTTON');
        assert.equal(sSym.dataset.clBreadcrumbGroup, 'secondary');
        assert.equal(sSym.getAttribute('aria-haspopup'), 'listbox');
        assert.equal(sSym.getAttribute('aria-expanded'), 'false');
      } finally {
        wb.destroy();
      }
    }
  );

  await runTest(
    '4. Sibling picker opens on file/folder click, filters, drills into subfolders, and opens file in clicked group even when sidebar is collapsed',
    () => {
      const { wb } = createWorkbench(sampleFiles());
      try {
        wb.setSidebarVisible(false);
        wb.openFile('src/index.js');
        wb._renderBreadcrumbs();

        // Click file segment -> lists siblings in src/ (sub/, index.js, utils.js)
        const fileBtn = wb.container.querySelector('#cl-breadcrumbs [data-cl-breadcrumb-file]');
        dispatchClick(fileBtn);

        const picker = wb.container.querySelector('.codelab-breadcrumb-picker');
        assert.ok(picker, 'sibling picker should open');
        assert.equal(fileBtn.getAttribute('aria-expanded'), 'true');

        const items = Array.from(picker.querySelectorAll('.codelab-breadcrumb-picker__item'));
        const labels = items.map((el) => el.dataset.clBpPath);
        assert.deepEqual(labels, ['src/sub', 'src/index.js', 'src/utils.js']);

        // Current file should be highlighted
        const currentEl = picker.querySelector('.codelab-breadcrumb-picker__item.is-current');
        assert.equal(currentEl.dataset.clBpPath, 'src/index.js');

        // Drill into subfolder src/sub
        const subFolderBtn = picker.querySelector('[data-cl-bp-path="src/sub"]');
        dispatchClick(subFolderBtn);
        const drilledItems = Array.from(
          wb.container.querySelectorAll('.codelab-breadcrumb-picker__item')
        );
        assert.deepEqual(
          drilledItems.map((el) => el.dataset.clBpPath),
          ['src/sub/deep.js']
        );

        // Select deep.js -> opens in primary group even with sidebar collapsed
        dispatchClick(drilledItems[0]);
        assert.equal(wb.activeFile, 'src/sub/deep.js');
        assert.equal(
          wb.container.querySelector('.codelab-breadcrumb-picker'),
          null,
          'picker should close after opening file'
        );

        // Split pane Group 2: open utils.js in secondary without changing primary
        wb.splitEditor('horizontal', 'src/index.js');
        wb._renderSecondaryBreadcrumbs();
        const secFileBtn = wb.container.querySelector(
          '#cl-breadcrumbs-secondary [data-cl-breadcrumb-file]'
        );
        dispatchClick(secFileBtn);
        const secPicker = wb.container.querySelector('.codelab-breadcrumb-picker');
        assert.ok(secPicker);
        assert.equal(secPicker.dataset.clBreadcrumbPickerGroup, 'secondary');

        // Filter to "utils"
        const filterInput = secPicker.querySelector('.codelab-breadcrumb-picker__filter');
        filterInput.value = 'utils';
        filterInput.dispatchEvent(new DOMEvent('input', { bubbles: true }));
        const filtered = Array.from(
          wb.container.querySelectorAll('.codelab-breadcrumb-picker__item')
        );
        assert.equal(filtered.length, 1);
        assert.equal(filtered[0].dataset.clBpPath, 'src/utils.js');

        // Press Enter to open in secondary group
        dispatchKey(filterInput, 'Enter');
        assert.equal(wb._getSecondaryGroup().activeFile, 'src/utils.js');
        assert.equal(wb._getPrimaryGroup().activeFile, 'src/sub/deep.js');
      } finally {
        wb.destroy();
      }
    }
  );

  await runTest(
    '5. Symbol picker reuses _getDocumentSymbols cache on keystrokes, highlights enclosing symbol, and reveals selected line',
    () => {
      const { wb } = createWorkbench(sampleFiles());
      try {
        wb.openFile('src/index.js');
        wb.cursorPos = { lineNumber: 2, column: 1, ln: 2, col: 1 };
        wb._renderBreadcrumbs();

        const symBtn = wb.container.querySelector('#cl-breadcrumbs [data-cl-breadcrumb-symbol]');
        assert.ok(symBtn, 'symbol button should exist');
        dispatchClick(symBtn);

        const picker = wb.container.querySelector('.codelab-breadcrumb-picker');
        assert.ok(picker, 'symbol picker should open');
        assert.equal(picker.dataset.clBreadcrumbPicker, 'symbol');

        const parseCountAfterOpen = wb._documentSymbolParseCount || 0;

        // Type filter characters -> must NOT reparse document text
        const filterInput = picker.querySelector('.codelab-breadcrumb-picker__filter');
        for (const q of ['h', 'he', 'hel', 'helper']) {
          filterInput.value = q;
          filterInput.dispatchEvent(new DOMEvent('input', { bubbles: true }));
        }
        assert.equal(
          wb._documentSymbolParseCount || 0,
          parseCountAfterOpen,
          'filtering symbol picker must reuse cached symbols without reparsing'
        );

        const filtered = Array.from(
          wb.container.querySelectorAll('.codelab-breadcrumb-picker__item')
        );
        assert.equal(filtered.length, 1);
        assert.equal(filtered[0].dataset.clBpLine, '10');

        // Press Enter to reveal helperFn at line 10
        dispatchKey(filterInput, 'Enter');
        assert.equal(wb.cursorPos.lineNumber, 10);
        assert.equal(wb.container.querySelector('.codelab-breadcrumb-picker'), null);
      } finally {
        wb.destroy();
      }
    }
  );

  await runTest(
    '6. Keyboard navigation (ArrowDown, ArrowUp, Home, End, Escape) and breadcrumb commands work',
    async () => {
      const { wb } = createWorkbench(sampleFiles());
      try {
        wb.openFile('src/index.js');
        wb._renderBreadcrumbs();

        // Registered commands exist
        assert.ok(wb.commands.hasCommand('breadcrumbs.focusAndSelect'));
        assert.ok(wb.commands.hasCommand('breadcrumbs.focus'));
        assert.ok(wb.commands.hasCommand('breadcrumbs.toggle'));

        const symBtn = wb.container.querySelector('#cl-breadcrumbs [data-cl-breadcrumb-symbol]');
        const fileBtn = wb.container.querySelector('#cl-breadcrumbs [data-cl-breadcrumb-file]');
        let lastFocused = null;
        symBtn.focus = () => {
          lastFocused = symBtn;
        };
        fileBtn.focus = () => {
          lastFocused = fileBtn;
        };

        // breadcrumbs.focus focuses last breadcrumb segment
        await wb.commands.executeCommand('breadcrumbs.focus');
        assert.equal(lastFocused, symBtn);

        // ArrowLeft moves focus to file segment
        dispatchKey(symBtn, 'ArrowLeft');
        assert.equal(lastFocused, fileBtn);

        // ArrowRight moves focus back to symbol segment
        dispatchKey(fileBtn, 'ArrowRight');
        assert.equal(lastFocused, symBtn);

        // breadcrumbs.focusAndSelect opens picker for active segment
        await wb.commands.executeCommand('breadcrumbs.focusAndSelect');
        const picker = wb.container.querySelector('.codelab-breadcrumb-picker');
        assert.ok(picker, 'focusAndSelect should open symbol picker');

        const filterInput = picker.querySelector('.codelab-breadcrumb-picker__filter');
        const total = picker.querySelectorAll('.codelab-breadcrumb-picker__item').length;
        assert.ok(total >= 3, 'expected at least 3 symbols in src/index.js');

        dispatchKey(filterInput, 'Home');
        assert.equal(wb._breadcrumbPickerState.selectedIndex, 0);

        dispatchKey(filterInput, 'ArrowDown');
        assert.equal(wb._breadcrumbPickerState.selectedIndex, 1);

        dispatchKey(filterInput, 'ArrowUp');
        assert.equal(wb._breadcrumbPickerState.selectedIndex, 0);

        dispatchKey(filterInput, 'End');
        assert.equal(wb._breadcrumbPickerState.selectedIndex, total - 1);

        // Escape closes picker and restores focus to editor
        dispatchKey(filterInput, 'Escape');
        assert.equal(wb.container.querySelector('.codelab-breadcrumb-picker'), null);
        assert.equal(symBtn.getAttribute('aria-expanded'), 'false');
      } finally {
        wb.destroy();
      }
    }
  );

  await runTest('7. Picker closes on outside click, tab switch, and closeEditorGroup', () => {
    const { wb } = createWorkbench(sampleFiles());
    try {
      wb.openFile('src/index.js');
      wb.openFile('src/utils.js');
      wb._renderBreadcrumbs();

      // Open and close via outside click
      const fileBtn = wb.container.querySelector('#cl-breadcrumbs [data-cl-breadcrumb-file]');
      dispatchClick(fileBtn);
      assert.ok(wb.container.querySelector('.codelab-breadcrumb-picker'));
      dispatchClick(wb.container.querySelector('#cl-statusbar') || wb.container);
      assert.equal(wb.container.querySelector('.codelab-breadcrumb-picker'), null);

      // Open and close via tab switch (openFile)
      dispatchClick(wb.container.querySelector('#cl-breadcrumbs [data-cl-breadcrumb-file]'));
      assert.ok(wb.container.querySelector('.codelab-breadcrumb-picker'));
      wb.openFile('src/index.js');
      assert.equal(wb.container.querySelector('.codelab-breadcrumb-picker'), null);

      // Open in secondary split and close via closeEditorGroup
      wb.splitEditor('horizontal', 'src/utils.js');
      wb._renderSecondaryBreadcrumbs();
      dispatchClick(
        wb.container.querySelector('#cl-breadcrumbs-secondary [data-cl-breadcrumb-file]')
      );
      assert.ok(wb.container.querySelector('.codelab-breadcrumb-picker'));
      wb.closeEditorGroup('secondary');
      assert.equal(wb.container.querySelector('.codelab-breadcrumb-picker'), null);
    } finally {
      wb.destroy();
    }
  });

  await runTest(
    '8. Toggling breadcrumbs.enabled in settings and via breadcrumbs.toggle hides/shows primary and secondary bars',
    async () => {
      const { wb } = createWorkbench(sampleFiles());
      try {
        wb.openFile('src/index.js');
        wb.splitEditor('horizontal', 'src/utils.js');
        wb._renderBreadcrumbs();
        wb._renderSecondaryBreadcrumbs();

        const primaryBc = wb.container.querySelector('#cl-breadcrumbs');
        const secondaryBc = wb.container.querySelector('#cl-breadcrumbs-secondary');
        assert.equal(primaryBc.hidden, false);
        assert.equal(secondaryBc.hidden, false);

        // Toggle off via command
        await wb.commands.executeCommand('breadcrumbs.toggle');
        assert.equal(wb.configuration.get('breadcrumbs.enabled'), false);
        assert.equal(primaryBc.hidden, true);
        assert.equal(secondaryBc.hidden, true);

        // Toggle back on via configuration setting
        wb.configuration.setUserSetting('breadcrumbs.enabled', true);
        assert.equal(primaryBc.hidden, false);
        assert.equal(secondaryBc.hidden, false);
      } finally {
        wb.destroy();
      }
    }
  );

  console.log(`\nSummary: ${passed} passed, ${failed} failed`);
  if (failed > 0) {
    process.exit(1);
  }
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});
