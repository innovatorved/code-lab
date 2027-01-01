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
const { doc, localStorageMock, DOMEvent } = require('./helpers/mock-dom.js');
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

function createMockMonaco(mockOpts = {}) {
  const models = new Map();
  const editors = [];
  let themeSet = null;

  function makeModel(value, language, uri) {
    let text = String(value || '');
    const listeners = [];
    const undoStack = [];
    let setValueCalls = 0;
    let pushEditCalls = 0;
    let pushStackElementCalls = 0;

    const getLines = () => text.split('\n');

    const model = {
      uri,
      _language: language,
      _disposed: false,
      _getSetValueCalls: () => setValueCalls,
      _getPushEditCalls: () => pushEditCalls,
      _getPushStackElementCalls: () => pushStackElementCalls,
      _getUndoDepth: () => undoStack.length,
      _undo() {
        if (!undoStack.length) return false;
        text = undoStack.pop();
        for (const cb of listeners) cb();
        return true;
      },
      getValue: () => text,
      setValue(v) {
        setValueCalls++;
        undoStack.length = 0;
        text = String(v || '');
        for (const cb of listeners) cb();
      },
      getLineCount: () => getLines().length,
      onDidChangeContent(cb) {
        listeners.push(cb);
        return { dispose() {} };
      },
      dispose() {
        model._disposed = true;
      }
    };

    if (!mockOpts.minimalModel) {
      model.getLineMaxColumn = (lineNumber) => {
        const lines = getLines();
        const idx = Math.max(0, Math.min(lines.length - 1, lineNumber - 1));
        return (lines[idx] || '').length + 1;
      };
      model.getFullModelRange = () => {
        const lines = getLines();
        return {
          startLineNumber: 1,
          startColumn: 1,
          endLineNumber: lines.length,
          endColumn: (lines[lines.length - 1] || '').length + 1
        };
      };
      model.pushStackElement = () => {
        pushStackElementCalls++;
      };
      model.pushEditOperations = (beforeCursorState, edits, cursorStateComputer) => {
        pushEditCalls++;
        undoStack.push(text);
        if (Array.isArray(edits) && edits.length > 0 && typeof edits[0].text === 'string') {
          text = edits[0].text;
        }
        for (const cb of listeners) cb();
        return typeof cursorStateComputer === 'function'
          ? cursorStateComputer()
          : beforeCursorState;
      };
    }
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
        let position = { lineNumber: 1, column: 1 };
        let selections = [
          {
            selectionStartLineNumber: 1,
            selectionStartColumn: 1,
            positionLineNumber: 1,
            positionColumn: 1
          }
        ];
        let scrollTop = 0;
        let scrollLeft = 0;
        let formatActionHandler = null;
        let formatActionCalls = 0;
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
          _setFormatActionHandler(fn) {
            formatActionHandler = fn;
          },
          _getFormatActionCalls: () => formatActionCalls,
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
          saveViewState: () => ({ scrollTop, scrollLeft }),
          restoreViewState(vs) {
            if (vs && typeof vs.scrollTop === 'number') scrollTop = vs.scrollTop;
            if (vs && typeof vs.scrollLeft === 'number') scrollLeft = vs.scrollLeft;
          },
          setPosition(pos) {
            if (pos) {
              position = { lineNumber: pos.lineNumber, column: pos.column };
              selections = [
                {
                  selectionStartLineNumber: pos.lineNumber,
                  selectionStartColumn: pos.column,
                  positionLineNumber: pos.lineNumber,
                  positionColumn: pos.column
                }
              ];
            }
          },
          revealLineInCenter() {},
          getPosition: () => ({ ...position }),
          getSelection: () => (selections[0] ? { ...selections[0] } : null),
          getSelections: () => selections.map((s) => ({ ...s })),
          setSelections(nextSels) {
            if (Array.isArray(nextSels) && nextSels.length > 0) {
              selections = nextSels.map((s) => ({ ...s }));
              position = {
                lineNumber: selections[0].positionLineNumber,
                column: selections[0].positionColumn
              };
            }
          },
          getScrollTop: () => scrollTop,
          setScrollTop(v) {
            scrollTop = v;
          },
          getScrollLeft: () => scrollLeft,
          setScrollLeft(v) {
            scrollLeft = v;
          },
          addCommand(binding, handler) {
            commands.push({ binding, handler });
          },
          trigger() {},
          getAction(id) {
            if (
              id === 'editor.action.formatDocument' &&
              typeof formatActionHandler === 'function'
            ) {
              return {
                async run() {
                  formatActionCalls++;
                  await formatActionHandler(instance);
                }
              };
            }
            return null;
          },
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
    '[8] formatActiveDocument uses pushEditOperations (preserving undo stack) and keeps clamped cursor/scroll across split editors',
    async () => {
      const initialJson = '{\n\n\n\n  "b": 1,\n  "a": 2\n\n\n}';
      const editedJson = '{\n\n\n\n  "b": 1,\n  "a": 42\n\n\n}';
      const { wb, cleanup } = mountWorkbench({
        files: { 'config.json': initialJson },
        activeFile: 'config.json'
      });
      try {
        const mockMonaco = createMockMonaco();
        wb.monaco = mockMonaco;
        const model = wb._getOrCreateModel('config.json');
        const primaryEditor = mockMonaco.editor.create(wb._primaryEditorHost, {
          ...wb._getMonacoEditorOptions(),
          model
        });
        wb._getPrimaryGroup().editor = primaryEditor;
        wb._attachMonacoEditorListeners(primaryEditor, 'primary');

        // Split same file into secondary pane so both editors share `model`
        wb.splitEditor('horizontal', 'config.json');
        const secondaryEditor = wb._getSecondaryGroup().editor;
        assert.strictEqual(primaryEditor.getModel(), secondaryEditor.getModel());

        // Simulate a prior user edit via pushEditOperations (so undo stack has depth 1)
        model.pushEditOperations(
          null,
          [{ range: model.getFullModelRange(), text: editedJson }],
          () => null
        );
        assert.equal(model._getUndoDepth(), 1);

        // Place cursors past the formatted line count & set distinct scroll offsets in both panes
        primaryEditor.setPosition({ lineNumber: 8, column: 20 });
        primaryEditor.setScrollTop(120);
        primaryEditor.setScrollLeft(16);
        secondaryEditor.setPosition({ lineNumber: 7, column: 12 });
        secondaryEditor.setScrollTop(240);
        secondaryEditor.setScrollLeft(8);

        await wb.formatActiveDocument();

        const expectedFormatted = '{\n  "b": 1,\n  "a": 42\n}\n';
        assert.equal(wb.files['config.json'], expectedFormatted);
        assert.equal(primaryEditor.getValue(), expectedFormatted);
        assert.equal(secondaryEditor.getValue(), expectedFormatted);

        // Must use pushEditOperations rather than destructive setValue
        assert.equal(model._getSetValueCalls(), 0, 'format must not call model.setValue');
        assert.equal(model._getPushEditCalls(), 2, '1 prior user edit + 1 format edit');
        assert.ok(model._getPushStackElementCalls() >= 1, 'pushStackElement should bracket format');

        // Cursor positions must be clamped to the shorter formatted model bounds
        const maxLines = model.getLineCount();
        assert.ok(primaryEditor.getPosition().lineNumber <= maxLines);
        assert.ok(
          primaryEditor.getPosition().column <=
            model.getLineMaxColumn(primaryEditor.getPosition().lineNumber)
        );
        assert.ok(secondaryEditor.getPosition().lineNumber <= maxLines);
        assert.ok(
          secondaryEditor.getPosition().column <=
            model.getLineMaxColumn(secondaryEditor.getPosition().lineNumber)
        );

        // Scroll offsets preserved across both primary and secondary split editors
        assert.equal(primaryEditor.getScrollTop(), 120);
        assert.equal(primaryEditor.getScrollLeft(), 16);
        assert.equal(secondaryEditor.getScrollTop(), 240);
        assert.equal(secondaryEditor.getScrollLeft(), 8);

        // Undo stack preserved: first undo reverts format, second undo reverts prior user edit
        assert.equal(model._undo(), true);
        assert.equal(model.getValue(), editedJson);
        assert.equal(model._undo(), true);
        assert.equal(model.getValue(), initialJson);
      } finally {
        cleanup();
      }
    }
  );

  await runTest(
    '[11] same-group tab reordering updates openTabs, toggles drop indicators, and persists order',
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
    '[9] editor.formatOnSave preserves undo history and clears dirty state on saveActiveFile',
    async () => {
      const { wb, cleanup } = mountWorkbench({
        files: { 'settings.json': '{"x":1}' },
        activeFile: 'settings.json'
      });
      try {
        wb.configuration.setUserSetting('files.autoSave', 'off');
        wb.configuration.setUserSetting('editor.formatOnSave', true);

        const mockMonaco = createMockMonaco();
        wb.monaco = mockMonaco;
        const model = wb._getOrCreateModel('settings.json');
        const primaryEditor = mockMonaco.editor.create(wb._primaryEditorHost, {
          ...wb._getMonacoEditorOptions(),
          model
        });
        wb._getPrimaryGroup().editor = primaryEditor;
        wb._attachMonacoEditorListeners(primaryEditor, 'primary');

        // User edit makes file dirty
        model.pushEditOperations(
          null,
          [{ range: model.getFullModelRange(), text: '{"x":2,"y":3}' }],
          () => null
        );
        assert.equal(wb._dirtyFiles.has('settings.json'), true);

        wb.saveActiveFile({ manual: true });
        await new Promise((r) => setTimeout(r, 10));

        assert.equal(wb.files['settings.json'], '{\n  "x": 2,\n  "y": 3\n}\n');
        assert.equal(wb._dirtyFiles.has('settings.json'), false, 'dirty state cleared after save');
        assert.equal(model._getSetValueCalls(), 0, 'formatOnSave must not wipe undo via setValue');
        assert.equal(model._undo(), true);
        assert.equal(model.getValue(), '{"x":2,"y":3}');
      } finally {
        cleanup();
      }
    }
  );

  await runTest(
    '[12] tab pinning keeps pinned tabs at left, blocks unpinned drag before pinned, preserves pinned on bulk close, and cleans up on rename/delete/close',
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
    '[10] formatActiveDocument falls back to setValue on minimal mocks without pushEditOperations',
    async () => {
      const { wb, cleanup } = mountWorkbench({
        files: { 'minimal.json': '{"a":1}' },
        activeFile: 'minimal.json'
      });
      try {
        const mockMonaco = createMockMonaco({ minimalModel: true });
        wb.monaco = mockMonaco;
        const model = wb._getOrCreateModel('minimal.json');
        const primaryEditor = mockMonaco.editor.create(wb._primaryEditorHost, {
          ...wb._getMonacoEditorOptions(),
          model
        });
        wb._getPrimaryGroup().editor = primaryEditor;

        await wb.formatActiveDocument();
        assert.equal(wb.files['minimal.json'], '{\n  "a": 1\n}\n');
        assert.equal(model.getValue(), '{\n  "a": 1\n}\n');
        assert.equal(model._getSetValueCalls(), 1);
      } finally {
        cleanup();
      }
    }
  );

  await runTest(
    '[11] formatActiveDocument syncs both primary and secondary fallback textareas and preserves fallback undo',
    async () => {
      const raw = '{"k":1,"v":2}';
      const { host, wb, cleanup } = mountWorkbench({
        files: { 'split.json': raw },
        activeFile: 'split.json'
      });
      try {
        wb.splitEditor('horizontal', 'split.json');
        const primaryFb = host.querySelector('#cl-fallback-editor');
        const secFb = host.querySelector('#cl-fallback-editor-secondary');
        assert.ok(primaryFb && secFb);

        primaryFb.selectionStart = 5;
        primaryFb.selectionEnd = 5;
        primaryFb.scrollTop = 40;
        secFb.selectionStart = 9;
        secFb.selectionEnd = 9;
        secFb.scrollTop = 80;

        await wb.formatActiveDocument();

        const formatted = '{\n  "k": 1,\n  "v": 2\n}\n';
        assert.equal(wb.files['split.json'], formatted);
        assert.equal(primaryFb.value, formatted);
        assert.equal(secFb.value, formatted);
        assert.equal(primaryFb.scrollTop, 40);
        assert.equal(secFb.scrollTop, 80);

        // Fallback undo restores pre-format JSON
        assert.equal(wb._applyFallbackHistoryStep('undo'), true);
        assert.equal(wb.files['split.json'], raw);
        assert.equal(primaryFb.value, raw);
      } finally {
        cleanup();
      }
    }
  );

  await runTest(
    '[12] formatActiveDocument delegates HTML/CSS/SCSS/LESS (case-insensitive) to Monaco without redundant writes and falls back cleanly',
    async () => {
      const webFiles = {
        'index.html': '<div>hi</div>   ',
        'page.htm': '<p>hello</p>  ',
        'UPPER.HTML': '<span>up</span> ',
        'styles.css': 'body{color:red}  ',
        'theme.scss': '$c: #fff;  ',
        'vars.less': '@c: #000;  '
      };
      const { wb, cleanup } = mountWorkbench({
        files: webFiles,
        activeFile: 'index.html'
      });
      try {
        const mockMonaco = createMockMonaco();
        wb.monaco = mockMonaco;
        const primaryEditor = mockMonaco.editor.create(wb._primaryEditorHost, {
          ...wb._getMonacoEditorOptions(),
          model: wb._getOrCreateModel('index.html')
        });
        wb._getPrimaryGroup().editor = primaryEditor;
        wb._attachMonacoEditorListeners(primaryEditor, 'primary');

        // Configure Monaco formatDocument action to apply an undo-preserving edit directly
        primaryEditor._setFormatActionHandler((ed) => {
          const m = ed.getModel();
          const formatted = m.getValue().trim() + '\n/* formatted */\n';
          m.pushEditOperations(
            null,
            [{ range: m.getFullModelRange(), text: formatted }],
            () => null
          );
        });

        let expectedActionCalls = 0;
        for (const name of Object.keys(webFiles)) {
          wb.openFile(name);
          const model = wb._getOrCreateModel(name);
          primaryEditor.setModel(model);
          await wb.formatActiveDocument();
          expectedActionCalls++;
          assert.equal(primaryEditor._getFormatActionCalls(), expectedActionCalls);
          assert.equal(
            model._getSetValueCalls(),
            0,
            `${name}: must not call setValue after Monaco formatDocument`
          );
          assert.equal(
            model._getPushEditCalls(),
            1,
            `${name}: syncFormattedToEditors must skip redundant model write`
          );
          assert.ok(wb.files[name].endsWith('\n/* formatted */\n'));
        }

        // When Monaco formatDocument action is unavailable, whitespace normalization fallback runs
        primaryEditor._setFormatActionHandler(null);
        wb.setFile('fallback.scss', '$gap: 8px;   \r\n.box { margin: $gap; }\t', { open: true });
        const fbModel = wb._getOrCreateModel('fallback.scss');
        primaryEditor.setModel(fbModel);
        await wb.formatActiveDocument();
        assert.equal(wb.files['fallback.scss'], '$gap: 8px;\n.box { margin: $gap; }\n');
        assert.equal(fbModel._getSetValueCalls(), 0);
        assert.equal(fbModel._getPushEditCalls(), 1);
      } finally {
        cleanup();
      }
    }
  );

  await runTest(
    '[13] formatActiveDocument formats Markdown and YAML files with line-ending normalization and trailing-whitespace rules',
    async () => {
      const mdRaw =
        '# Heading   \r\n' +
        'Keep two-space break  \r\n' +
        'Normalize three spaces   \r\n' +
        'Strip single space \r\n' +
        '   \r\n' +
        '```ts  \r\n' +
        'const a = 1;  \r\n' +
        '```  \r\n' +
        '~~~\r\n' +
        'code inside tilde   \r\n' +
        '~~~\r\n' +
        'After fence  \r\n\r\n';
      const mdExpected =
        '# Heading  \n' +
        'Keep two-space break  \n' +
        'Normalize three spaces  \n' +
        'Strip single space\n' +
        '\n' +
        '```ts\n' +
        'const a = 1;\n' +
        '```\n' +
        '~~~\n' +
        'code inside tilde\n' +
        '~~~\n' +
        'After fence  \n';

      const yamlRaw = 'service: api   \r\nports:\t\r\n  - 8080  \r\n\r\n\r\n';
      const yamlExpected = 'service: api\nports:\n  - 8080\n';

      const { wb, cleanup } = mountWorkbench({
        files: {
          'README.md': mdRaw,
          'GUIDE.markdown': 'Hello  \r\nWorld ',
          'config.yaml': yamlRaw,
          'ci.yml': 'on: push   '
        },
        activeFile: 'README.md'
      });
      try {
        await wb.formatActiveDocument();
        assert.equal(wb.files['README.md'], mdExpected);

        wb.openFile('GUIDE.markdown');
        await wb.formatActiveDocument();
        assert.equal(wb.files['GUIDE.markdown'], 'Hello  \nWorld\n');

        wb.openFile('config.yaml');
        await wb.formatActiveDocument();
        assert.equal(wb.files['config.yaml'], yamlExpected);

        wb.openFile('ci.yml');
        await wb.formatActiveDocument();
        assert.equal(wb.files['ci.yml'], 'on: push\n');
      } finally {
        cleanup();
      }
    }
  );

  await runTest(
    '[13] tab and explorer context menus wire Copy Path, Copy Relative Path, Reveal in Explorer, and Find in Folder',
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

  await runTest(
    '[SplitterController] standalone ARIA sync, keyboard/pointer/dblclick resize, stepBy/reset, and clean disposal',
    () => {
      const mod = CodeLab.modular || globalThis.CodeLabModular;
      assert.ok(
        mod && typeof mod.SplitterController === 'function',
        'SplitterController must be exported'
      );
      const SplitterController = mod.SplitterController;

      const el = doc.createElement('div');
      const shell = doc.createElement('div');
      let value = 50;
      let orient = 'vertical';
      let inverted = false;
      let commits = 0;
      let dragMoves = 0;
      let dragEnds = 0;

      const ctrl = new SplitterController({
        element: el,
        orientation: () => orient,
        invertDirection: () => inverted,
        label: 'Resize panes',
        controls: 'pane-2',
        getBounds: () => ({ min: 20, max: 80 }),
        getValue: () => value,
        setValue: (v) => {
          value = v;
        },
        resetValue: () => {
          value = 50;
        },
        unit: '%',
        step: 2,
        largeStep: 10,
        resizeClass: 'is-resizing',
        resizeContainer: shell,
        onDragMove: () => {
          dragMoves++;
          value = 64;
        },
        onDragEnd: () => {
          dragEnds++;
        },
        onCommit: () => {
          commits++;
        }
      });

      // Initial ARIA sync
      assert.equal(el.getAttribute('role'), 'separator');
      assert.equal(el.getAttribute('tabindex'), '0');
      assert.equal(el.getAttribute('aria-label'), 'Resize panes');
      assert.equal(el.getAttribute('aria-controls'), 'pane-2');
      assert.equal(el.getAttribute('aria-orientation'), 'vertical');
      assert.equal(el.getAttribute('aria-valuemin'), '20');
      assert.equal(el.getAttribute('aria-valuemax'), '80');
      assert.equal(el.getAttribute('aria-valuenow'), '50');
      assert.equal(el.getAttribute('aria-valuetext'), '50%');

      // Keyboard arrows, Shift largeStep, Home, End, Enter
      el.dispatchEvent(
        new DOMEvent('keydown', { key: 'ArrowRight', bubbles: true, cancelable: true })
      );
      assert.equal(value, 52);
      assert.equal(el.getAttribute('aria-valuenow'), '52');
      el.dispatchEvent(
        new DOMEvent('keydown', {
          key: 'ArrowRight',
          shiftKey: true,
          bubbles: true,
          cancelable: true
        })
      );
      assert.equal(value, 62);
      el.dispatchEvent(new DOMEvent('keydown', { key: 'Home', bubbles: true, cancelable: true }));
      assert.equal(value, 20);
      el.dispatchEvent(new DOMEvent('keydown', { key: 'End', bubbles: true, cancelable: true }));
      assert.equal(value, 80);
      el.dispatchEvent(new DOMEvent('keydown', { key: 'Enter', bubbles: true, cancelable: true }));
      assert.equal(value, 50);

      // Horizontal + invertDirection
      orient = 'horizontal';
      inverted = true;
      ctrl.sync();
      assert.equal(el.getAttribute('aria-orientation'), 'horizontal');
      el.dispatchEvent(
        new DOMEvent('keydown', { key: 'ArrowDown', bubbles: true, cancelable: true })
      );
      assert.equal(value, 52);
      el.dispatchEvent(
        new DOMEvent('keydown', { key: 'ArrowUp', bubbles: true, cancelable: true })
      );
      assert.equal(value, 50);

      // Programmatic stepBy & reset
      assert.equal(ctrl.stepBy(-10), 40);
      assert.equal(el.getAttribute('aria-valuetext'), '40%');
      ctrl.reset();
      assert.equal(value, 50);
      assert.ok(commits >= 9);

      // Double-click reset
      value = 34;
      el.dispatchEvent(new DOMEvent('dblclick', { bubbles: true, cancelable: true }));
      assert.equal(value, 50);

      // Pointer drag lifecycle
      el.dispatchEvent(
        new DOMEvent('pointerdown', { pointerId: 1, bubbles: true, cancelable: true })
      );
      assert.equal(el.classList.contains('is-dragging'), true);
      assert.equal(shell.classList.contains('is-resizing'), true);
      el.dispatchEvent(new DOMEvent('pointermove', { pointerId: 1, clientX: 200, bubbles: true }));
      assert.equal(dragMoves, 1);
      assert.equal(el.getAttribute('aria-valuenow'), '64');
      el.dispatchEvent(new DOMEvent('pointerup', { pointerId: 1, bubbles: true }));
      assert.equal(dragEnds, 1);
      assert.equal(el.classList.contains('is-dragging'), false);
      assert.equal(shell.classList.contains('is-resizing'), false);

      // Dispose removes all listeners without leaks
      ctrl.dispose();
      const beforeDisposeVal = value;
      el.dispatchEvent(new DOMEvent('keydown', { key: 'Home', bubbles: true, cancelable: true }));
      el.dispatchEvent(new DOMEvent('dblclick', { bubbles: true, cancelable: true }));
      el.dispatchEvent(
        new DOMEvent('pointerdown', { pointerId: 2, bubbles: true, cancelable: true })
      );
      assert.equal(value, beforeDisposeVal, 'disposed controller must ignore subsequent events');
      assert.equal(el.classList.contains('is-dragging'), false);
    }
  );

  await runTest(
    '[SplitterController] workbench wires #cl-splitter-editor, aria-controls, single-pointer resize buttons, and disposes on close',
    () => {
      const { host, wb, cleanup } = mountWorkbench();
      try {
        wb.splitEditor('horizontal', 'utils.js');
        assert.ok(wb._editorSplitterController, '_editorSplitterController must be mounted');

        const splitter = host.querySelector('#cl-splitter-editor');
        assert.ok(splitter);
        assert.equal(splitter.getAttribute('aria-controls'), 'cl-editor-group-secondary');

        const secPanel = host.querySelector('#cl-editor-panel-secondary');
        assert.ok(secPanel);
        assert.equal(secPanel.getAttribute('role'), 'tabpanel');

        const actionsEl = host.querySelector('#cl-file-tabs-actions-secondary');
        assert.ok(actionsEl);
        const shrinkBtn = actionsEl.querySelector('[data-cl-action="split-resize-decrease"]');
        const resetBtn = actionsEl.querySelector('[data-cl-action="split-resize-reset"]');
        const expandBtn = actionsEl.querySelector('[data-cl-action="split-resize-increase"]');
        assert.ok(
          shrinkBtn && shrinkBtn.getAttribute('aria-label'),
          'shrink button must have aria-label'
        );
        assert.ok(
          resetBtn && resetBtn.getAttribute('aria-label'),
          'reset button must have aria-label'
        );
        assert.ok(
          expandBtn && expandBtn.getAttribute('aria-label'),
          'expand button must have aria-label'
        );

        // Single-pointer clicks adjust and reset split ratio
        shrinkBtn.click();
        assert.equal(Math.round(wb.splitRatio * 100), 40);
        assert.equal(splitter.getAttribute('aria-valuenow'), '40');
        assert.equal(splitter.getAttribute('aria-valuetext'), '40%');

        expandBtn.click();
        expandBtn.click();
        assert.equal(Math.round(wb.splitRatio * 100), 60);
        assert.equal(splitter.getAttribute('aria-valuenow'), '60');

        resetBtn.click();
        assert.equal(Math.round(wb.splitRatio * 100), 50);
        assert.equal(splitter.getAttribute('aria-valuenow'), '50');

        // Closing split disposes both secondary controllers
        wb.closeEditorGroup('secondary');
        assert.equal(wb._editorSplitterController, null);
        assert.equal(wb._secondaryTablistController, null);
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
