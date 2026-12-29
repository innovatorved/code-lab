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
const { doc, DOMEvent, localStorageMock } = require('./helpers/mock-dom.js');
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
    '[8] focused-group helpers and saveActiveFile target secondary even when primary shows Settings/Welcome',
    () => {
      const { host, wb, cleanup } = mountWorkbench({
        files: {
          'main.js': 'const a = 1;\n',
          'utils.js': 'const b = 2;\n'
        },
        activeFile: 'main.js'
      });
      try {
        wb.configuration.setUserSetting('files.autoSave', 'off');
        wb.splitEditor('horizontal', 'utils.js');
        assert.equal(wb.getActiveEditorGroup().id, 'secondary');
        assert.equal(wb.getFocusedFile(), 'utils.js');
        assert.equal(wb.getFocusedEditor(), null);
        assert.equal(wb.getFocusedFallbackEditor().id, 'cl-fallback-editor-secondary');

        // Open Settings in primary while keeping secondary focused
        wb.openSettings();
        wb.focusEditorGroup('secondary');
        assert.equal(wb.activeTab, '__settings__');
        assert.equal(wb.getActiveEditorGroup().id, 'secondary');
        assert.equal(wb.getFocusedFile(), 'utils.js');

        // Mark both files dirty, edit secondary, and save manual
        wb.files['main.js'] = 'const a = 10;\n';
        wb._markFileDirty('main.js');
        wb.files['utils.js'] = 'const b = 20;\n';
        wb._markFileDirty('utils.js');

        let toastMsg = null;
        const origToast = wb._showToast;
        wb._showToast = (msg) => {
          toastMsg = msg;
          if (typeof origToast === 'function') return origToast.call(wb, msg);
        };

        wb.saveActiveFile({ manual: true });
        assert.equal(wb._dirtyFiles.has('utils.js'), false, 'secondary file dirty flag cleared');
        assert.equal(wb._dirtyFiles.has('main.js'), true, 'primary file remains dirty');
        assert.equal(toastMsg, 'Saved utils.js');

        // Focus-change auto-save on secondary fallback blur
        wb.configuration.setUserSetting('files.autoSave', 'onFocusChange');
        wb.files['utils.js'] = 'const b = 30;\n';
        wb._markFileDirty('utils.js');
        const secFb = host.querySelector('#cl-fallback-editor-secondary');
        secFb.dispatchEvent(new DOMEvent('blur', { bubbles: false }));
        assert.equal(
          wb._dirtyFiles.has('utils.js'),
          false,
          'onFocusChange blur clears secondary dirty badge'
        );
      } finally {
        cleanup();
      }
    }
  );

  await runTest(
    '[9] formatActiveDocument and runActiveFile target focused secondary group in Monaco and fallback modes',
    async () => {
      const { host, wb, cleanup } = mountWorkbench({
        files: {
          'main.js': 'const primary = 1;\n',
          'data.json': '{"a":1,"b":2}'
        },
        activeFile: 'main.js'
      });
      try {
        wb.splitEditor('horizontal', 'data.json');
        wb.focusEditorGroup('secondary');
        await wb.formatActiveDocument();
        assert.equal(
          wb.files['data.json'],
          '{\n  "a": 1,\n  "b": 2\n}\n',
          'secondary JSON file must be formatted'
        );
        assert.equal(
          host.querySelector('#cl-fallback-editor-secondary').value,
          '{\n  "a": 1,\n  "b": 2\n}\n',
          'secondary fallback textarea synced with formatted content'
        );
        assert.equal(wb.files['main.js'], 'const primary = 1;\n', 'primary file untouched');

        // Verify runActiveFile targets focused secondary file
        let executedFile = null;
        wb._executeEntryFile = async (entry) => {
          executedFile = entry;
        };
        await wb.runActiveFile();
        assert.equal(executedFile, 'data.json', 'runActiveFile must run focused secondary file');
      } finally {
        cleanup();
      }
    }
  );

  await runTest(
    '[10] secondary fallback edit history, cross-pane sync, and topbar Edit/Selection commands target focused group',
    () => {
      // Fallback mode test
      const fbMount = mountWorkbench({
        files: {
          'main.js': 'const primary = 1;\n',
          'utils.js': 'const v = 1;\n'
        },
        activeFile: 'main.js'
      });
      try {
        const { host, wb } = fbMount;
        wb.splitEditor('horizontal', 'utils.js');
        wb.focusEditorGroup('secondary');
        const secFb = host.querySelector('#cl-fallback-editor-secondary');
        secFb.value = 'const v = 2;\n';
        secFb.selectionStart = 12;
        secFb.selectionEnd = 12;
        secFb.dispatchEvent(new DOMEvent('input', { bubbles: true }));
        assert.equal(wb.files['utils.js'], 'const v = 2;\n');

        // Undo via topbar command targets secondary fallback editor
        wb._executeTopbarMenuCommand('edit:undo');
        assert.equal(wb.files['utils.js'], 'const v = 1;\n');
        assert.equal(secFb.value, 'const v = 1;\n');
        assert.equal(wb.files['main.js'], 'const primary = 1;\n');

        // Redo via topbar command restores secondary edit
        wb._executeTopbarMenuCommand('edit:redo');
        assert.equal(wb.files['utils.js'], 'const v = 2;\n');
        assert.equal(secFb.value, 'const v = 2;\n');

        // Select All via topbar command selects secondary fallback editor
        let secSelected = false;
        let priSelected = false;
        secFb.select = () => {
          secSelected = true;
        };
        host.querySelector('#cl-fallback-editor').select = () => {
          priSelected = true;
        };
        wb._executeTopbarMenuCommand('selection:select-all');
        assert.equal(secSelected, true, 'select-all targets secondary fallback editor');
        assert.equal(priSelected, false, 'select-all does not target primary fallback editor');
      } finally {
        fbMount.cleanup();
      }

      // Monaco mode test
      const mockMonaco = createMockMonaco();
      const monacoMount = mountWorkbench({
        files: {
          'main.js': 'const primary = 1;\n',
          'utils.js': 'const secondary = 2;\n'
        },
        activeFile: 'main.js'
      });
      try {
        const { wb } = monacoMount;
        wb.monaco = mockMonaco;
        const priHost = monacoMount.host.querySelector('#cl-monaco-host');
        const priEd = mockMonaco.editor.create(priHost, {
          model: wb._getOrCreateModel('main.js')
        });
        wb._getPrimaryGroup().editor = priEd;
        wb.splitEditor('horizontal', 'utils.js');
        const secEd = wb._getSecondaryGroup().editor;
        assert.ok(secEd, 'secondary Monaco editor must exist');
        wb.focusEditorGroup('secondary');
        assert.equal(wb.getFocusedEditor(), secEd);

        const calls = { pri: [], sec: [] };
        priEd.trigger = (_src, cmd) => calls.pri.push(cmd);
        secEd.trigger = (_src, cmd) => calls.sec.push(cmd);
        priEd.getAction = (id) => ({ run: () => calls.pri.push(id) });
        secEd.getAction = (id) => ({ run: () => calls.sec.push(id) });
        priEd.setSelection = () => calls.pri.push('select-all');
        secEd.setSelection = () => calls.sec.push('select-all');
        priEd.getModel().getFullModelRange = () => ({ startLineNumber: 1, endLineNumber: 1 });
        secEd.getModel().getFullModelRange = () => ({ startLineNumber: 1, endLineNumber: 1 });

        wb._executeTopbarMenuCommand('edit:undo');
        wb._executeTopbarMenuCommand('edit:redo');
        wb._executeTopbarMenuCommand('edit:find');
        wb._executeTopbarMenuCommand('edit:replace');
        wb._executeTopbarMenuCommand('selection:select-all');

        assert.deepEqual(
          calls.pri,
          [],
          'primary Monaco editor must not receive secondary commands'
        );
        assert.deepEqual(calls.sec, [
          'undo',
          'redo',
          'actions.find',
          'editor.action.startFindReplaceAction',
          'select-all'
        ]);
      } finally {
        monacoMount.cleanup();
      }
    }
  );

  await runTest(
    '[11] secondary tabs use flattened ARIA markup, TablistController navigation, and keyboard close',
    () => {
      const { host, wb, cleanup } = mountWorkbench({
        files: {
          'main.js': '// main\n',
          'utils.js': '// utils\n',
          'styles.css': '/* css */\n'
        },
        activeFile: 'main.js'
      });
      try {
        wb.splitEditor('horizontal', 'utils.js');
        wb.openFile('styles.css', '', { groupId: 'secondary' });

        const secStrip = host.querySelector('#cl-tabs-secondary');
        assert.ok(secStrip, '#cl-tabs-secondary must exist');
        const tablist = secStrip.querySelector('[role="tablist"]');
        assert.ok(tablist, '#cl-tabs-secondary must have an inner role="tablist" owner');
        const tabButtons = Array.from(secStrip.querySelectorAll('[role="tab"]'));
        assert.equal(tabButtons.length, 2);
        const owned = (tablist.getAttribute('aria-owns') || '').split(/\s+/).filter(Boolean);
        assert.equal(owned.length, 2, 'aria-owns must list both secondary tab IDs');

        const wrappers = Array.from(secStrip.querySelectorAll('.codelab-tab'));
        for (const wrap of wrappers) {
          assert.equal(wrap.getAttribute('role'), 'presentation');
          const tabBtn = wrap.querySelector('button[role="tab"]');
          const closeBtn = wrap.querySelector('button.codelab-tab__close');
          assert.ok(tabBtn, 'must render <button role="tab">');
          assert.ok(closeBtn, 'must render sibling <button class="codelab-tab__close">');
          assert.equal(
            tabBtn.querySelectorAll('button, [role="button"], [tabindex]').length,
            0,
            'no nested interactive elements inside secondary role="tab"'
          );
          assert.equal(tabBtn.getAttribute('aria-controls'), 'cl-editor-panel-secondary');
        }

        // Home key moves active secondary tab from styles.css to utils.js
        const activeBtn = secStrip.querySelector('[role="tab"][aria-selected="true"]');
        activeBtn.dispatchEvent(
          new DOMEvent('keydown', { key: 'Home', bubbles: true, cancelable: true })
        );
        assert.equal(wb._getSecondaryGroup().activeFile, 'utils.js');

        // ArrowRight moves to styles.css
        const nowActive = secStrip.querySelector('[role="tab"][aria-selected="true"]');
        nowActive.dispatchEvent(
          new DOMEvent('keydown', { key: 'ArrowRight', bubbles: true, cancelable: true })
        );
        assert.equal(wb._getSecondaryGroup().activeFile, 'styles.css');

        // Enter on close button closes styles.css in secondary group
        const closeBtn = secStrip.querySelector(
          '.codelab-tab[data-cl-file="styles.css"] .codelab-tab__close'
        );
        closeBtn.dispatchEvent(
          new DOMEvent('keydown', { key: 'Enter', bubbles: true, cancelable: true })
        );
        assert.deepEqual(wb._getSecondaryGroup().openTabs, ['utils.js']);

        // Delete on last secondary tab closes secondary group cleanly
        const lastTabBtn = secStrip.querySelector('[role="tab"]');
        lastTabBtn.dispatchEvent(
          new DOMEvent('keydown', { key: 'Delete', bubbles: true, cancelable: true })
        );
        assert.equal(wb._isSplitOpen(), false);
        assert.equal(wb._secondaryTablistController, null);
      } finally {
        cleanup();
      }
    }
  );

  await runTest(
    '[12] #cl-splitter-editor exposes valid ARIA range attributes and supports orientation-synced keyboard resize',
    () => {
      const { host, wb, cleanup } = mountWorkbench();
      try {
        wb.splitEditor('horizontal', 'utils.js');
        const splitter = host.querySelector('#cl-splitter-editor');
        assert.ok(splitter, '#cl-splitter-editor must exist');
        assert.equal(splitter.getAttribute('role'), 'separator');
        assert.equal(splitter.getAttribute('tabindex'), '0');
        assert.equal(splitter.getAttribute('aria-orientation'), 'vertical');
        assert.equal(splitter.getAttribute('aria-valuemin'), '20');
        assert.equal(splitter.getAttribute('aria-valuemax'), '80');
        assert.equal(splitter.getAttribute('aria-valuenow'), '50');
        assert.equal(splitter.getAttribute('aria-valuetext'), '50%');

        // Horizontal split: ArrowRight increases ratio, ArrowLeft decreases, Home/End clamp, Enter resets
        splitter.dispatchEvent(
          new DOMEvent('keydown', { key: 'ArrowRight', bubbles: true, cancelable: true })
        );
        assert.equal(splitter.getAttribute('aria-valuenow'), '52');
        assert.equal(splitter.getAttribute('aria-valuetext'), '52%');

        splitter.dispatchEvent(
          new DOMEvent('keydown', { key: 'ArrowLeft', bubbles: true, cancelable: true })
        );
        assert.equal(splitter.getAttribute('aria-valuenow'), '50');

        splitter.dispatchEvent(
          new DOMEvent('keydown', { key: 'Home', bubbles: true, cancelable: true })
        );
        assert.equal(splitter.getAttribute('aria-valuenow'), '20');

        splitter.dispatchEvent(
          new DOMEvent('keydown', { key: 'End', bubbles: true, cancelable: true })
        );
        assert.equal(splitter.getAttribute('aria-valuenow'), '80');

        splitter.dispatchEvent(
          new DOMEvent('keydown', { key: 'Enter', bubbles: true, cancelable: true })
        );
        assert.equal(splitter.getAttribute('aria-valuenow'), '50');

        // Switch to vertical split: ArrowDown increases ratio, ArrowUp decreases
        wb.splitEditor('vertical', 'utils.js');
        assert.equal(splitter.getAttribute('aria-orientation'), 'horizontal');
        splitter.dispatchEvent(
          new DOMEvent('keydown', { key: 'ArrowDown', bubbles: true, cancelable: true })
        );
        assert.equal(splitter.getAttribute('aria-valuenow'), '52');
        splitter.dispatchEvent(
          new DOMEvent('keydown', { key: 'ArrowUp', bubbles: true, cancelable: true })
        );
        assert.equal(splitter.getAttribute('aria-valuenow'), '50');
      } finally {
        cleanup();
      }
    }
  );

  await runTest(
    '[13] same-group tab dragover suppresses .is-drop-target while opposite-group dragover highlights it',
    () => {
      const { host, wb, cleanup } = mountWorkbench();
      try {
        wb.splitEditor('horizontal', 'utils.js');
        const priTab = host.querySelector('#cl-tabs .codelab-tab[data-cl-file="main.js"]');
        const priStrip = host.querySelector('#cl-tabs');
        const secStrip = host.querySelector('#cl-tabs-secondary');

        const dragStartEv = new DOMEvent('dragstart', { bubbles: true, cancelable: true });
        dragStartEv.dataTransfer = {
          effectAllowed: '',
          types: ['text/x-codelab-tab'],
          setData() {}
        };
        priTab.dispatchEvent(dragStartEv);

        // Drag over source group (primary) -> must NOT apply .is-drop-target
        const sameOver = new DOMEvent('dragover', { bubbles: true, cancelable: true });
        sameOver.dataTransfer = { dropEffect: '', types: ['text/x-codelab-tab'] };
        priStrip.dispatchEvent(sameOver);
        assert.equal(
          priStrip.classList.contains('is-drop-target'),
          false,
          'source group must not highlight as drop target'
        );

        // Drag over opposite group (secondary) -> must apply .is-drop-target
        const oppOver = new DOMEvent('dragover', { bubbles: true, cancelable: true });
        oppOver.dataTransfer = { dropEffect: '', types: ['text/x-codelab-tab'] };
        secStrip.dispatchEvent(oppOver);
        assert.equal(
          secStrip.classList.contains('is-drop-target'),
          true,
          'opposite group must highlight as drop target'
        );

        // Dragging back over source group clears opposite highlight
        const backOver = new DOMEvent('dragover', { bubbles: true, cancelable: true });
        backOver.dataTransfer = { dropEffect: '', types: ['text/x-codelab-tab'] };
        priStrip.dispatchEvent(backOver);
        assert.equal(priStrip.classList.contains('is-drop-target'), false);
        assert.equal(secStrip.classList.contains('is-drop-target'), false);
      } finally {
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
