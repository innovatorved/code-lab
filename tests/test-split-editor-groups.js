#!/usr/bin/env node
'use strict';

/**
 * ═══════════════════════════════════════════════════════════════════════════════
 * Dual-Pane Split Editor Groups Verification Suite
 * (tests/test-split-editor-groups.js)
 * ═══════════════════════════════════════════════════════════════════════════════
 * Covers:
 *   1. Dual-pane EditorGroup state model & active group delegation
 *   2. Lazy secondary Monaco creation, shared text models, config propagation, and disposal
 *   3. Split Right / Split Down, focus switching, tab movement, and collapse on last-tab close
 *   4. Commands, palette entries, and Mod+\ keybinding registration
 *   5. Snapshot persistence (orientation, ratio, secondary tabs) & legacy snapshot fallback
 * ═══════════════════════════════════════════════════════════════════════════════
 */

const assert = require('node:assert/strict');
const { doc, localStorageMock } = require('./helpers/mock-dom.js');
const loader = require('./helpers/load.js');

const CodeLab = loader.loadCodeLab();

let passed = 0;
let failed = 0;
const failures = [];

async function runTest(name, fn) {
  try {
    await fn();
    passed++;
    console.log(`  \x1b[32m✓\x1b[0m ${name}`);
  } catch (err) {
    failed++;
    failures.push({ name, err });
    console.error(`  \x1b[31m✗\x1b[0m ${name}`);
    console.error(`    ${err && err.stack ? err.stack : err}`);
  }
}

function createMockMonaco() {
  const models = new Map();
  const editors = [];
  let themeSet = null;

  function makeModel(value, language, uri) {
    let text = String(value || '');
    const listeners = [];
    const model = {
      uri,
      _language: language,
      _disposed: false,
      getValue: () => text,
      setValue(v) {
        text = String(v || '');
        for (const cb of listeners) cb();
      },
      getLineCount: () => text.split('\n').length,
      onDidChangeContent(cb) {
        listeners.push(cb);
        return { dispose() {} };
      },
      dispose() {
        model._disposed = true;
      }
    };
    return model;
  }

  const monaco = {
    KeyMod: { CtrlCmd: 2048, Shift: 1024, Alt: 512 },
    KeyCode: {
      Enter: 3,
      KeyS: 49,
      KeyF: 36,
      KeyH: 38,
      KeyK: 41,
      KeyP: 46,
      Backslash: 88,
      US_BACKSLASH: 88
    },
    Uri: {
      parse: (str) => ({ toString: () => str })
    },
    editor: {
      _editors: editors,
      _models: models,
      _getTheme: () => themeSet,
      defineTheme() {},
      setTheme(t) {
        themeSet = t;
      },
      setModelMarkers() {},
      getModel(uri) {
        return models.get(uri.toString()) || null;
      },
      createModel(value, language, uri) {
        const m = makeModel(value, language, uri);
        models.set(uri.toString(), m);
        return m;
      },
      create(container, opts) {
        let currentModel = opts && opts.model ? opts.model : null;
        let currentOpts = { ...(opts || {}) };
        let disposed = false;
        let layoutCount = 0;
        const focusListeners = [];
        const changeListeners = [];
        const cursorListeners = [];
        const commands = [];

        const instance = {
          _container: container,
          _getOptions: () => currentOpts,
          _isDisposed: () => disposed,
          _getLayoutCount: () => layoutCount,
          _getCommands: () => commands,
          _triggerFocus() {
            for (const cb of focusListeners) cb();
          },
          getModel: () => currentModel,
          setModel(m) {
            currentModel = m;
          },
          getValue: () => (currentModel ? currentModel.getValue() : ''),
          setValue(v) {
            if (currentModel) currentModel.setValue(v);
            for (const cb of changeListeners) cb();
          },
          updateOptions(next) {
            currentOpts = { ...currentOpts, ...(next || {}) };
          },
          layout() {
            layoutCount++;
          },
          focus() {},
          saveViewState: () => ({ scrollTop: 0 }),
          restoreViewState() {},
          setPosition() {},
          revealLineInCenter() {},
          getPosition: () => ({ lineNumber: 1, column: 1 }),
          getSelection: () => null,
          addCommand(binding, handler) {
            commands.push({ binding, handler });
          },
          trigger() {},
          getAction: () => null,
          onDidChangeModelContent(cb) {
            changeListeners.push(cb);
            return { dispose() {} };
          },
          onDidChangeCursorPosition(cb) {
            cursorListeners.push(cb);
            return { dispose() {} };
          },
          onDidFocusEditorWidget(cb) {
            focusListeners.push(cb);
            return { dispose() {} };
          },
          dispose() {
            disposed = true;
          }
        };
        editors.push(instance);
        return instance;
      }
    }
  };
  return monaco;
}

function mountWorkbench(options = {}) {
  const host = doc.createElement('div');
  doc.body.appendChild(host);
  const wb = CodeLab.create(host, {
    labId: options.labId || `split-${Date.now()}-${Math.random().toString(36).slice(2, 7)}`,
    persistState: options.persistState !== undefined ? options.persistState : false,
    files: options.files || {
      'main.js': 'console.log("main");\n',
      'utils.js': 'export const add = (a, b) => a + b;\n',
      'styles.css': 'body { color: #111; }\n'
    },
    activeFile: options.activeFile || 'main.js',
    ...options
  });
  return {
    host,
    wb,
    cleanup() {
      try {
        wb.destroy();
      } catch (_e) {
        void _e;
      }
      if (host.parentNode) host.parentNode.removeChild(host);
    }
  };
}

async function main() {
  console.log('\n════════════════════════════════════════════════════════════════════════════');
  console.log('   Dual-Pane Split Editor Groups Verification Suite');
  console.log('════════════════════════════════════════════════════════════════════════════\n');

  await runTest(
    '[1] starts in single-pane mode with one editor group and one .codelab-editor-col',
    () => {
      const { host, wb, cleanup } = mountWorkbench();
      try {
        assert.equal(wb.editorGroups.length, 1);
        assert.equal(wb._isSplitOpen(), false);
        assert.equal(wb.activeGroupId, 'primary');
        assert.equal(wb.activeFile, 'main.js');
        assert.equal(host.querySelectorAll('.codelab-editor-col').length, 1);
        assert.equal(host.querySelector('#cl-splitter-editor'), null);
        assert.equal(host.querySelector('#cl-editor-group-secondary'), null);
      } finally {
        cleanup();
      }
    }
  );

  await runTest(
    '[2] splitEditor opens secondary pane, caps at 2 groups, and delegates activeFile/openTabs/editor',
    () => {
      const { host, wb, cleanup } = mountWorkbench();
      try {
        // Narrow primary tabs to just main.js so we can clearly verify group isolation
        wb.closeOtherTabs('main.js', 'primary');
        assert.deepEqual(wb.openTabs, ['main.js']);

        wb.splitEditor('horizontal', 'utils.js');
        assert.equal(wb.editorGroups.length, 2);
        assert.equal(wb._isSplitOpen(), true);
        assert.equal(wb.splitOrientation, 'horizontal');
        assert.equal(wb.activeGroupId, 'secondary');
        assert.equal(wb.activeFile, 'utils.js');
        assert.deepEqual(wb.openTabs, ['utils.js']);
        assert.equal(host.querySelectorAll('.codelab-editor-col').length, 2);
        assert.ok(host.querySelector('#cl-splitter-editor'));

        // Splitting again switches orientation to vertical without adding a 3rd group
        wb.splitEditor('vertical', 'styles.css');
        assert.equal(wb.editorGroups.length, 2);
        assert.equal(wb.splitOrientation, 'vertical');
        assert.equal(wb.activeGroupId, 'secondary');
        assert.equal(wb.activeFile, 'styles.css');
        assert.ok(wb.openTabs.includes('utils.js'));
        assert.ok(wb.openTabs.includes('styles.css'));

        // Focusing primary delegates activeFile/openTabs back to primary group
        wb.focusEditorGroup('primary');
        assert.equal(wb.activeGroupId, 'primary');
        assert.equal(wb.activeFile, 'main.js');
        assert.deepEqual(wb.openTabs, ['main.js']);
      } finally {
        cleanup();
      }
    }
  );

  await runTest(
    '[3] lazily creates secondary Monaco editor, shares ITextModel, propagates config, and disposes cleanly',
    () => {
      const { wb, cleanup } = mountWorkbench();
      try {
        const mockMonaco = createMockMonaco();
        wb.monaco = mockMonaco;

        // Mount primary Monaco manually as if _initEditor loaded Monaco
        const primaryModel = wb._getOrCreateModel('main.js');
        const primaryEditor = mockMonaco.editor.create(wb._primaryEditorHost, {
          ...wb._getMonacoEditorOptions(),
          model: primaryModel
        });
        wb._getPrimaryGroup().editor = primaryEditor;
        wb._attachMonacoEditorListeners(primaryEditor, 'primary');

        assert.equal(
          mockMonaco.editor._editors.length,
          1,
          'only primary editor created before split'
        );

        // Split with the same file ('main.js') -> secondary Monaco is lazily created and shares the exact model
        wb.splitEditor('horizontal', 'main.js');
        assert.equal(
          mockMonaco.editor._editors.length,
          2,
          'secondary Monaco editor created lazily on split'
        );
        const secondaryEditor = wb._getSecondaryGroup().editor;
        assert.ok(secondaryEditor);
        assert.strictEqual(
          wb.editor,
          secondaryEditor,
          'wb.editor delegates to focused secondary group'
        );
        assert.strictEqual(
          primaryEditor.getModel(),
          secondaryEditor.getModel(),
          'primary and secondary editors must share the exact same Monaco ITextModel'
        );

        // Editing via shared model is immediately reflected in both editors
        secondaryEditor.setValue('console.log("synced");\n');
        assert.equal(primaryEditor.getValue(), 'console.log("synced");\n');

        // Configuration changes propagate to ALL mounted Monaco instances
        wb.configuration.setUserSetting('editor.fontSize', 18);
        wb.configuration.setUserSetting('editor.wordWrap', 'off');
        wb.configuration.setUserSetting('editor.minimap.enabled', true);
        wb.configuration.setUserSetting('editor.tabSize', 4);
        wb._applyConfigurationChanges(null);

        assert.equal(primaryEditor._getOptions().fontSize, 18);
        assert.equal(secondaryEditor._getOptions().fontSize, 18);
        assert.equal(primaryEditor._getOptions().wordWrap, 'off');
        assert.equal(secondaryEditor._getOptions().wordWrap, 'off');
        assert.deepEqual(primaryEditor._getOptions().minimap, { enabled: true });
        assert.deepEqual(secondaryEditor._getOptions().minimap, { enabled: true });
        assert.equal(primaryEditor._getOptions().tabSize, 4);
        assert.equal(secondaryEditor._getOptions().tabSize, 4);

        // Closing the secondary group disposes the secondary Monaco instance cleanly
        wb.closeEditorGroup('secondary');
        assert.equal(
          secondaryEditor._isDisposed(),
          true,
          'secondary Monaco editor disposed on close'
        );
        assert.equal(primaryEditor._isDisposed(), false, 'primary Monaco editor remains alive');
        assert.equal(wb.editorGroups.length, 1);
        assert.strictEqual(wb.editor, primaryEditor);
      } finally {
        cleanup();
      }
    }
  );

  await runTest(
    '[4] moveTabToGroup, moveEditorToNextGroup, and closing last secondary tab collapse cleanly',
    () => {
      const { host, wb, cleanup } = mountWorkbench();
      try {
        wb.closeOtherTabs('main.js', 'primary');
        wb.openFile('utils.js');
        wb.splitEditor('horizontal', 'styles.css');
        assert.equal(wb.editorGroups.length, 2);

        // Move utils.js from primary to secondary
        wb.moveTabToGroup('utils.js', 'primary', 'secondary');
        assert.ok(!wb._getPrimaryGroup().openTabs.includes('utils.js'));
        assert.ok(wb._getSecondaryGroup().openTabs.includes('utils.js'));
        assert.equal(wb.activeGroupId, 'secondary');
        assert.equal(wb.activeFile, 'utils.js');

        // Move active secondary tab back to primary via moveEditorToNextGroup
        wb.moveEditorToNextGroup();
        assert.equal(wb.activeGroupId, 'primary');
        assert.ok(wb._getPrimaryGroup().openTabs.includes('utils.js'));
        assert.ok(!wb._getSecondaryGroup().openTabs.includes('utils.js'));

        // Close remaining tab ('styles.css') in secondary -> secondary group collapses automatically
        wb.closeTab('styles.css', 'secondary');
        assert.equal(wb.editorGroups.length, 1);
        assert.equal(wb._isSplitOpen(), false);
        assert.equal(wb.activeGroupId, 'primary');
        assert.equal(host.querySelectorAll('.codelab-editor-col').length, 1);
      } finally {
        cleanup();
      }
    }
  );

  await runTest(
    '[5] file rename and deletion update both primary and secondary groups consistently',
    () => {
      const { wb, cleanup } = mountWorkbench();
      try {
        wb.splitEditor('horizontal', 'utils.js');
        assert.equal(wb._getSecondaryGroup().activeFile, 'utils.js');

        // Rename utils.js -> helpers.js
        wb.moveFile('utils.js', 'helpers.js');
        assert.equal(wb._getSecondaryGroup().activeFile, 'helpers.js');
        assert.ok(wb._getSecondaryGroup().openTabs.includes('helpers.js'));

        // Deleting the only file open in secondary collapses secondary cleanly
        wb.deleteFile('helpers.js');
        assert.equal(wb.editorGroups.length, 1);
        assert.equal(wb.activeGroupId, 'primary');
      } finally {
        cleanup();
      }
    }
  );

  await runTest(
    '[6] registers all 6 split-editor commands in palette & commands map plus Mod+\\ keybinding',
    async () => {
      const { wb, cleanup } = mountWorkbench();
      try {
        const requiredCommands = [
          ['workbench.action.splitEditorRight', 'View: Split Editor Right'],
          ['workbench.action.splitEditorDown', 'View: Split Editor Down'],
          ['workbench.action.focusFirstEditorGroup', 'View: Focus First Editor Group'],
          ['workbench.action.focusSecondEditorGroup', 'View: Focus Second Editor Group'],
          ['workbench.action.moveEditorToNextGroup', 'View: Move Editor into Next Group'],
          ['workbench.action.closeEditorGroup', 'View: Close Editor Group']
        ];
        const palette = wb._getPaletteCommands();
        for (const [id, label] of requiredCommands) {
          assert.ok(
            wb.commands.hasCommand(id),
            `command "${id}" must be registered in wb.commands`
          );
          const entry = palette.find((c) => c.label === label);
          assert.ok(entry, `palette entry for "${label}" must exist`);
        }

        // Check Mod+\ keybinding resolves to workbench.action.splitEditorRight
        const boundKey = wb.keybindings.lookupKeybinding('workbench.action.splitEditorRight');
        assert.equal(
          boundKey,
          'Mod+\\',
          'Mod+\\ keybinding must be registered for splitEditorRight'
        );
        const resolved = wb.keybindings.resolve({
          ctrlKey: true,
          metaKey: false,
          altKey: false,
          shiftKey: false,
          key: '\\'
        });
        assert.ok(resolved, 'Ctrl+\\ event must resolve to a keybinding rule');
        assert.equal(resolved.command, 'workbench.action.splitEditorRight');

        // Execute commands end-to-end
        await wb.commands.executeCommand('workbench.action.splitEditorRight');
        assert.equal(wb.editorGroups.length, 2);
        assert.equal(wb.splitOrientation, 'horizontal');

        await wb.commands.executeCommand('workbench.action.focusFirstEditorGroup');
        assert.equal(wb.activeGroupId, 'primary');

        await wb.commands.executeCommand('workbench.action.focusSecondEditorGroup');
        assert.equal(wb.activeGroupId, 'secondary');

        await wb.commands.executeCommand('workbench.action.splitEditorDown');
        assert.equal(wb.splitOrientation, 'vertical');

        await wb.commands.executeCommand('workbench.action.closeEditorGroup');
        assert.equal(wb.editorGroups.length, 1);
      } finally {
        cleanup();
      }
    }
  );

  await runTest(
    '[7] persists split layout in snapshot and restores cleanly; handles legacy single-pane snapshots',
    () => {
      const labId = `split-persist-${Date.now()}`;
      let storageKey = '';

      // 1. Mount, split, adjust ratio, and save snapshot
      const m1 = mountWorkbench({ labId, persistState: true });
      try {
        storageKey = m1.wb._storageKey();
        localStorageMock.removeItem(storageKey);
        m1.wb.splitEditor('vertical', 'utils.js');
        m1.wb.splitRatio = 0.62;
        const { state: snap } = m1.wb._buildSavedStateSnapshot();
        assert.ok(snap.editorLayout, 'snapshot state must include editorLayout when split is open');
        assert.equal(snap.editorLayout.orientation, 'vertical');
        assert.equal(snap.editorLayout.ratio, 0.62);
        assert.deepEqual(snap.editorLayout.secondary.openTabs, ['utils.js']);
        assert.equal(snap.editorLayout.secondary.activeFile, 'utils.js');
        localStorageMock.setItem(storageKey, JSON.stringify(snap));
      } finally {
        m1.cleanup();
      }

      // 2. Remount and verify dual-pane state restored
      const m2 = mountWorkbench({ labId, persistState: true });
      try {
        assert.equal(m2.wb.editorGroups.length, 2);
        assert.equal(m2.wb.splitOrientation, 'vertical');
        assert.equal(m2.wb.splitRatio, 0.62);
        assert.deepEqual(m2.wb._getSecondaryGroup().openTabs, ['utils.js']);
        assert.equal(m2.wb._getSecondaryGroup().activeFile, 'utils.js');
      } finally {
        m2.cleanup();
      }

      // 3. Legacy single-pane snapshot (no editorLayout field) restores cleanly
      const legacyLabId = `split-legacy-${Date.now()}`;
      const legacyKey = storageKey.replace(labId, legacyLabId);
      localStorageMock.setItem(
        legacyKey,
        JSON.stringify({
          files: { 'main.js': 'console.log("legacy");\n', 'utils.js': 'export const x = 1;\n' },
          activeFile: 'main.js',
          openTabs: ['main.js', 'utils.js']
        })
      );
      const m3 = mountWorkbench({ labId: legacyLabId, persistState: true });
      try {
        assert.equal(m3.wb.editorGroups.length, 1);
        assert.equal(m3.wb._isSplitOpen(), false);
        assert.equal(m3.wb.activeGroupId, 'primary');
        assert.equal(m3.wb.activeFile, 'main.js');
        assert.deepEqual(m3.wb.openTabs, ['main.js', 'utils.js']);
      } finally {
        m3.cleanup();
        localStorageMock.removeItem(storageKey);
        localStorageMock.removeItem(legacyKey);
      }
    }
  );

  await runTest(
    '[8] same-group tab reordering updates openTabs, toggles drop indicators, and persists order',
    () => {
      const labId = `reorder-persist-${Date.now()}`;
      let storageKey = '';
      const m1 = mountWorkbench({ labId, persistState: true });
      try {
        storageKey = m1.wb._storageKey();
        localStorageMock.removeItem(storageKey);
        assert.deepEqual(m1.wb.openTabs, ['main.js', 'utils.js', 'styles.css']);

        // Direct helper reorder: move styles.css before main.js
        assert.equal(m1.wb.reorderTabInGroup('primary', 'styles.css', 'main.js', 'before'), true);
        assert.deepEqual(m1.wb.openTabs, ['styles.css', 'main.js', 'utils.js']);

        // Move styles.css after utils.js
        assert.equal(m1.wb.reorderTabInGroup('primary', 'styles.css', 'utils.js', 'after'), true);
        assert.deepEqual(m1.wb.openTabs, ['main.js', 'utils.js', 'styles.css']);

        // Verify DOM dragover/drop indicators and same-group drop reordering
        const tabs = m1.host.querySelectorAll('.codelab-tab[data-cl-file]');
        assert.equal(tabs.length, 3);
        const mainTab = tabs[0];
        const stylesTab = tabs[2];
        mainTab.getBoundingClientRect = () => ({
          left: 0,
          width: 100,
          right: 100,
          top: 0,
          height: 35
        });

        m1.wb._draggedTab = { file: 'styles.css', fromGroupId: 'primary' };
        let prevented = false;
        const dragOverEvt = {
          target: mainTab,
          clientX: 20, // left half -> before
          dataTransfer: { types: ['text/x-codelab-tab'], dropEffect: '' },
          preventDefault() {
            prevented = true;
          }
        };
        m1.host.dispatchEvent({ ...dragOverEvt, type: 'dragover' });
        assert.equal(prevented, true);
        assert.equal(mainTab.classList.contains('is-drop-before'), true);
        assert.equal(mainTab.classList.contains('is-drop-after'), false);

        // Hover right half -> after
        m1.host.dispatchEvent({
          type: 'dragover',
          target: mainTab,
          clientX: 80,
          dataTransfer: { types: ['text/x-codelab-tab'], dropEffect: '' },
          preventDefault() {}
        });
        assert.equal(mainTab.classList.contains('is-drop-after'), true);
        assert.equal(mainTab.classList.contains('is-drop-before'), false);

        // Drop styles.css after main.js
        m1.host.dispatchEvent({
          type: 'drop',
          target: mainTab,
          clientX: 80,
          dataTransfer: {
            getData: () => JSON.stringify({ file: 'styles.css', fromGroupId: 'primary' })
          },
          preventDefault() {}
        });
        assert.deepEqual(m1.wb.openTabs, ['main.js', 'styles.css', 'utils.js']);
        assert.equal(stylesTab.classList.contains('is-drop-after'), false);

        // Persist and remount
        const { state: snap } = m1.wb._buildSavedStateSnapshot();
        localStorageMock.setItem(storageKey, JSON.stringify(snap));
      } finally {
        m1.cleanup();
      }

      const m2 = mountWorkbench({ labId, persistState: true });
      try {
        assert.deepEqual(m2.wb.openTabs, ['main.js', 'styles.css', 'utils.js']);
      } finally {
        m2.cleanup();
        localStorageMock.removeItem(storageKey);
      }
    }
  );

  await runTest(
    '[9] tab pinning keeps pinned tabs at left, blocks unpinned drag before pinned, preserves pinned on bulk close, and cleans up on rename/delete/close',
    () => {
      const labId = `pin-persist-${Date.now()}`;
      let storageKey = '';
      const m1 = mountWorkbench({
        labId,
        persistState: true,
        files: {
          'main.js': 'console.log(1);\n',
          'utils.js': 'export const a = 1;\n',
          'styles.css': 'body {}\n',
          'extra.js': 'export const b = 2;\n'
        },
        activeFile: 'main.js'
      });
      try {
        storageKey = m1.wb._storageKey();
        localStorageMock.removeItem(storageKey);

        // Pin styles.css -> moves to left end of openTabs and renders data-pinned + pin badge
        assert.equal(m1.wb.togglePinTab('styles.css', 'primary'), true);
        assert.deepEqual(m1.wb._getPrimaryGroup().pinnedTabs, ['styles.css']);
        assert.equal(m1.wb.openTabs[0], 'styles.css');
        const pinnedTabEl = m1.host.querySelector('.codelab-tab[data-cl-file="styles.css"]');
        assert.ok(pinnedTabEl);
        assert.equal(pinnedTabEl.getAttribute('data-pinned'), 'true');
        assert.ok(pinnedTabEl.querySelector('.codelab-tab__pin'));

        // Prevent dragging an unpinned tab before a pinned tab
        assert.equal(m1.wb.reorderTabInGroup('primary', 'utils.js', 'styles.css', 'before'), false);
        assert.equal(m1.wb.openTabs[0], 'styles.css');

        // Close to the Right of main.js closes utils.js and extra.js, keeps styles.css & main.js
        m1.wb.closeTabsToRight('main.js', 'primary');
        assert.deepEqual(m1.wb.openTabs, ['styles.css', 'main.js']);

        // Re-open utils.js and extra.js; mark utils.js dirty; Close Saved keeps pinned + dirty
        m1.wb.openFile('utils.js');
        m1.wb.openFile('extra.js');
        m1.wb._dirtyFiles.add('utils.js');
        m1.wb.closeSavedTabs('primary');
        assert.deepEqual(m1.wb.openTabs, ['styles.css', 'utils.js']);

        // Re-open main.js and extra.js; Close Others on extra.js keeps pinned styles.css + extra.js
        m1.wb.openFile('main.js');
        m1.wb.openFile('extra.js');
        m1.wb.closeOtherTabs('extra.js', 'primary');
        assert.deepEqual(m1.wb.openTabs, ['styles.css', 'extra.js']);

        // Close All keeps pinned styles.css open
        m1.wb.closeAllTabs('primary');
        assert.deepEqual(m1.wb.openTabs, ['styles.css']);

        // Persist pinnedTabs snapshot before mutating via rename/close/delete
        const { state: snap } = m1.wb._buildSavedStateSnapshot();
        assert.deepEqual(snap.pinnedTabs, ['styles.css']);

        // Rename pinned file updates pinnedTabs
        m1.wb.moveFile('styles.css', 'theme.css');
        assert.deepEqual(m1.wb._getPrimaryGroup().pinnedTabs, ['theme.css']);

        // Closing pinned file cleans up pinnedTabs
        m1.wb.closeTab('theme.css', 'primary');
        assert.deepEqual(m1.wb._getPrimaryGroup().pinnedTabs, []);

        // Pinning then deleting cleans up pinnedTabs
        m1.wb.openFile('theme.css');
        m1.wb.togglePinTab('theme.css', 'primary');
        assert.deepEqual(m1.wb._getPrimaryGroup().pinnedTabs, ['theme.css']);
        m1.wb.deleteFile('theme.css');
        assert.deepEqual(m1.wb._getPrimaryGroup().pinnedTabs, []);

        // Write earlier snapshot for remount restoration test
        localStorageMock.setItem(storageKey, JSON.stringify(snap));
      } finally {
        m1.cleanup();
      }

      const m2 = mountWorkbench({
        labId,
        persistState: true,
        files: {
          'main.js': 'console.log(1);\n',
          'utils.js': 'export const a = 1;\n',
          'styles.css': 'body {}\n',
          'extra.js': 'export const b = 2;\n'
        }
      });
      try {
        assert.deepEqual(m2.wb._getPrimaryGroup().pinnedTabs, ['styles.css']);
        assert.equal(m2.wb.openTabs[0], 'styles.css');
      } finally {
        m2.cleanup();
        localStorageMock.removeItem(storageKey);
      }
    }
  );

  await runTest(
    '[10] tab and explorer context menus wire Copy Path, Copy Relative Path, Reveal in Explorer, and Find in Folder',
    () => {
      const { host, wb, cleanup } = mountWorkbench({
        files: {
          'src/nested/app.js': 'export const greeting = "hi";\n',
          'main.js': 'console.log("root");\n'
        },
        activeFile: 'src/nested/app.js'
      });
      const prevNavigator = global.navigator;
      try {
        const copied = [];
        Object.defineProperty(global, 'navigator', {
          configurable: true,
          value: {
            clipboard: {
              writeText(text) {
                copied.push(text);
                return Promise.resolve();
              }
            }
          }
        });

        // 1. Tab context menu actions
        const tabEl = host.querySelector('.codelab-tab[data-cl-file="src/nested/app.js"]');
        assert.ok(tabEl);
        wb._openContextMenuForTarget(tabEl);
        const tabMenuActions = Array.from(host.querySelectorAll('[data-ctx-action]')).map(
          (el) => el.dataset.ctxAction
        );
        for (const expected of [
          'toggle-pin-tab',
          'close-tabs-to-right',
          'close-saved-tabs',
          'copy-path',
          'copy-relative-path',
          'reveal-in-explorer'
        ]) {
          assert.ok(tabMenuActions.includes(expected), `tab menu must include ${expected}`);
        }

        // Click Copy Path & Copy Relative Path from menu
        const copyPathBtn = host.querySelector('[data-ctx-action="copy-path"]');
        copyPathBtn.click();
        assert.equal(copied[copied.length - 1], '/workspace/src/nested/app.js');

        wb._openContextMenuForTarget(tabEl);
        const copyRelBtn = host.querySelector('[data-ctx-action="copy-relative-path"]');
        copyRelBtn.click();
        assert.equal(copied[copied.length - 1], 'src/nested/app.js');

        // 2. Reveal in Explorer expands collapsed parent folders and activates Explorer view
        wb.collapsedFolders.add('src');
        wb.collapsedFolders.add('src/nested');
        wb.setSidebarView('search', { ensureOpen: true });
        assert.equal(wb.activeSidebarView, 'search');

        wb._openContextMenuForTarget(tabEl);
        const revealBtn = host.querySelector('[data-ctx-action="reveal-in-explorer"]');
        revealBtn.click();
        assert.equal(wb.activeSidebarView, 'explorer');
        assert.equal(wb.collapsedFolders.has('src'), false);
        assert.equal(wb.collapsedFolders.has('src/nested'), false);

        // 3. Explorer file menu includes Copy Path and Copy Relative Path
        const fileEl = host.querySelector('.codelab-file-item[data-cl-file="src/nested/app.js"]');
        assert.ok(fileEl);
        wb._openContextMenuForTarget(fileEl);
        const fileMenuActions = Array.from(host.querySelectorAll('[data-ctx-action]')).map(
          (el) => el.dataset.ctxAction
        );
        assert.ok(fileMenuActions.includes('copy-path'));
        assert.ok(fileMenuActions.includes('copy-relative-path'));
        wb.closeContextMenu();

        // 4. Explorer folder menu includes Find in Folder, Copy Path, Copy Relative Path
        const folderEl = host.querySelector('.codelab-folder-item[data-cl-folder="src/nested"]');
        assert.ok(folderEl);
        wb._openContextMenuForTarget(folderEl);
        const folderMenuActions = Array.from(host.querySelectorAll('[data-ctx-action]')).map(
          (el) => el.dataset.ctxAction
        );
        assert.ok(folderMenuActions.includes('find-in-folder'));
        assert.ok(folderMenuActions.includes('copy-path'));
        assert.ok(folderMenuActions.includes('copy-relative-path'));

        // Click Find in Folder -> calls openSearchView with include: 'src/nested/**'
        const findInFolderBtn = host.querySelector('[data-ctx-action="find-in-folder"]');
        findInFolderBtn.click();
        assert.equal(wb.activeSidebarView, 'search');
        assert.equal(wb._searchState.include, 'src/nested/**');
        const incInput = host.querySelector('#cl-search-include');
        if (incInput) {
          assert.equal(incInput.value, 'src/nested/**');
        }
      } finally {
        Object.defineProperty(global, 'navigator', {
          configurable: true,
          value: prevNavigator
        });
        cleanup();
      }
    }
  );

  console.log('\n────────────────────────────────────────────────────────────────────────────');
  console.log(`  Results: ${passed} passed, ${failed} failed`);
  console.log('────────────────────────────────────────────────────────────────────────────\n');

  if (failed > 0) {
    process.exitCode = 1;
  }
}

main();
