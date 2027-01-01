#!/usr/bin/env node
'use strict';

/**
 * Interactive Keyboard Shortcuts Editor — Unit & Persistence Test Suite
 */

const assert = require('node:assert/strict');
const { doc, DOMEvent } = require('./helpers/mock-dom.js');
const loader = require('./helpers/load.js');

const Modular = loader.modular;

const sampleEl = doc.createElement('div');
const MockElProto = Object.getPrototypeOf(sampleEl);
MockElProto.focus = function focus() {
  if (this.ownerDocument) {
    this.ownerDocument.activeElement = this;
  }
};

let passed = 0;
const failures = [];

async function runTest(name, fn) {
  try {
    await fn();
    passed++;
    console.log(`  ✓ ${name}`);
  } catch (err) {
    failures.push({ name, err });
    console.error(`  ✗ ${name}: ${err && err.stack ? err.stack : err}`);
  }
}

async function main() {
  console.log('Keyboard Shortcuts Editor Unit Suite:');

  await runTest(
    'buildKeybindingRows merges effective rules and unbound registered commands',
    () => {
      const ctx = new Modular.ContextKeyService();
      const cmds = new Modular.CommandRegistry();
      const kb = new Modular.KeybindingService(ctx);

      cmds.registerCommand({
        id: 'workbench.action.togglePanel',
        title: 'View: Toggle Panel Visibility',
        category: 'View',
        handler: () => {}
      });
      cmds.registerCommand({
        id: 'codeLab.runCode',
        title: 'CodeLab: Run Code',
        category: 'CodeLab',
        handler: () => {}
      });
      cmds.registerCommand({
        id: 'codeLab.runSql',
        title: 'SQL: Run Query',
        category: 'SQL',
        when: "editorLangId == 'sql'",
        handler: () => {}
      });

      kb.registerKeybinding({
        key: 'Mod+j',
        command: 'workbench.action.togglePanel',
        source: 'default'
      });
      kb.registerKeybinding({
        key: 'Mod+Enter',
        command: 'codeLab.runSql',
        when: "editorLangId == 'sql'",
        source: 'plugin'
      });

      const rows = Modular.buildKeybindingRows(
        kb.getEffectiveRules(),
        cmds.getCommands(),
        [],
        false
      );
      assert.equal(rows.length, 3);

      const panelRow = rows.find((r) => r.commandId === 'workbench.action.togglePanel');
      assert.ok(panelRow);
      assert.equal(panelRow.source, 'default');
      assert.equal(panelRow.badge, 'Ctrl+J');
      assert.equal(panelRow.isUnbound, false);

      const sqlRow = rows.find((r) => r.commandId === 'codeLab.runSql');
      assert.ok(sqlRow);
      assert.equal(sqlRow.source, 'plugin');
      assert.equal(sqlRow.when, "editorLangId == 'sql'");

      const runRow = rows.find((r) => r.commandId === 'codeLab.runCode');
      assert.ok(runRow);
      assert.equal(runRow.isUnbound, true);
      assert.equal(runRow.source, 'unbound');
      assert.equal(runRow.badge, '');

      kb.dispose();
      cmds.dispose();
      ctx.dispose();
    }
  );

  await runTest(
    'filterKeybindingRows filters by title, command ID, chord, when, and @source prefixes',
    () => {
      const rows = [
        {
          rowId: 'r1',
          commandId: 'workbench.action.togglePanel',
          title: 'View: Toggle Panel Visibility',
          category: 'View',
          key: 'Mod+j',
          normalizedKey: 'mod+j',
          badge: 'Ctrl+J',
          when: '',
          source: 'default',
          hasUserOverride: false,
          isUnbound: false
        },
        {
          rowId: 'r2',
          commandId: 'codeLab.runCode',
          title: 'CodeLab: Run Code',
          category: 'CodeLab',
          key: 'Alt+r',
          normalizedKey: 'alt+r',
          badge: 'Alt+R',
          when: 'editorTextFocus',
          source: 'user',
          hasUserOverride: true,
          isUnbound: false
        },
        {
          rowId: 'r3',
          commandId: 'codeLab.runSql',
          title: 'SQL: Run Query',
          category: 'SQL',
          key: 'Mod+Enter',
          normalizedKey: 'mod+enter',
          badge: 'Ctrl+↵',
          when: "editorLangId == 'sql'",
          source: 'plugin',
          hasUserOverride: false,
          isUnbound: false
        }
      ];

      assert.equal(Modular.filterKeybindingRows(rows, '').length, 3);
      assert.equal(Modular.filterKeybindingRows(rows, 'togglePanel').length, 1);
      assert.equal(Modular.filterKeybindingRows(rows, 'alt+r').length, 1);
      assert.equal(Modular.filterKeybindingRows(rows, 'editorLangId').length, 1);
      assert.deepEqual(
        Modular.filterKeybindingRows(rows, '@source:user').map((r) => r.commandId),
        ['codeLab.runCode']
      );
      assert.deepEqual(
        Modular.filterKeybindingRows(rows, '@source:default').map((r) => r.commandId),
        ['workbench.action.togglePanel']
      );
      assert.deepEqual(
        Modular.filterKeybindingRows(rows, '@source:plugin sql').map((r) => r.commandId),
        ['codeLab.runSql']
      );
    }
  );

  await runTest(
    'findKeybindingConflicts detects overlapping/empty when clauses and ignores disjoint when clauses',
    () => {
      const commandsById = new Map([
        [
          'workbench.action.togglePanel',
          { id: 'workbench.action.togglePanel', title: 'Toggle Panel', handler: () => {} }
        ],
        ['codeLab.runSql', { id: 'codeLab.runSql', title: 'SQL: Run Query', handler: () => {} }],
        ['codeLab.runTs', { id: 'codeLab.runTs', title: 'TS: Run File', handler: () => {} }]
      ]);
      const effective = [
        { key: 'Mod+j', command: 'workbench.action.togglePanel', source: 'default' },
        {
          key: 'Mod+Enter',
          command: 'codeLab.runSql',
          when: "editorLangId == 'sql'",
          source: 'default'
        }
      ];

      // Empty when conflicts with any rule on the same normalized chord
      const c1 = Modular.findKeybindingConflicts(
        effective,
        commandsById,
        'codeLab.runCode',
        '',
        'mod+j',
        false
      );
      assert.equal(c1.length, 1);
      assert.equal(c1[0].commandId, 'workbench.action.togglePanel');

      // Disjoint equality when clause does not conflict
      const c2 = Modular.findKeybindingConflicts(
        effective,
        commandsById,
        'codeLab.runTs',
        "editorLangId == 'ts'",
        'mod+enter',
        false
      );
      assert.equal(c2.length, 0);

      // Same when clause conflicts
      const c3 = Modular.findKeybindingConflicts(
        effective,
        commandsById,
        'codeLab.explainSql',
        "editorLangId == 'sql'",
        'mod+enter',
        false
      );
      assert.equal(c3.length, 1);
      assert.equal(c3[0].commandId, 'codeLab.runSql');

      // Editing the same command does not conflict with itself
      const c4 = Modular.findKeybindingConflicts(
        effective,
        commandsById,
        'workbench.action.togglePanel',
        '',
        'mod+j',
        false
      );
      assert.equal(c4.length, 0);
    }
  );

  await runTest(
    'isLoneModifierKey and formatPortableChord handle modifiers and portable Mod normalization',
    () => {
      assert.equal(Modular.isLoneModifierKey('Control'), true);
      assert.equal(Modular.isLoneModifierKey('Meta'), true);
      assert.equal(Modular.isLoneModifierKey('Alt'), true);
      assert.equal(Modular.isLoneModifierKey('Shift'), true);
      assert.equal(Modular.isLoneModifierKey('k'), false);
      assert.equal(Modular.isLoneModifierKey('F8'), false);

      assert.equal(Modular.formatPortableChord('mod+shift+k'), 'Mod+Shift+k');
      assert.equal(Modular.formatPortableChord('mod+enter'), 'Mod+Enter');
      assert.equal(Modular.formatPortableChord('alt+f8'), 'Alt+F8');
      assert.equal(Modular.formatPortableChord('mod+ '), 'Mod+Space');
    }
  );

  await runTest(
    'parseKeybindingsJsonc preserves valid JSONC and flags syntax errors cleanly',
    () => {
      const valid =
        '// Custom bindings\n[\n  { "key": "Mod+k", "command": "codeLab.runCode", },\n]\n';
      const parsedValid = Modular.parseKeybindingsJsonc(valid);
      assert.equal(parsedValid.hasSyntaxError, false);
      assert.equal(parsedValid.rules.length, 1);
      assert.equal(parsedValid.rules[0].key, 'Mod+k');
      assert.equal(parsedValid.headerComment, '// Custom bindings\n');

      const serialized = Modular.serializeKeybindingsJsonc(
        parsedValid.rules,
        parsedValid.headerComment
      );
      assert.ok(serialized.startsWith('// Custom bindings\n['));

      const broken = '[\n  { "key": "Mod+k" "command": "codeLab.runCode" }\n]';
      const parsedBroken = Modular.parseKeybindingsJsonc(broken);
      assert.equal(parsedBroken.hasSyntaxError, true);
      assert.ok(parsedBroken.errorMessage && parsedBroken.errorMessage.includes('Syntax error'));

      const nonArray = '{ "key": "Mod+k" }';
      const parsedNonArray = Modular.parseKeybindingsJsonc(nonArray);
      assert.equal(parsedNonArray.hasSyntaxError, true);
    }
  );

  await runTest(
    'applyKeybindingRebind, applyKeybindingUnbind, and applyKeybindingReset preserve other rules',
    () => {
      const existing = [{ key: 'Alt+x', command: 'other.command' }];
      const defaultRow = {
        rowId: 'rule:0:workbench.action.togglePanel:mod+j',
        commandId: 'workbench.action.togglePanel',
        title: 'View: Toggle Panel Visibility',
        category: 'View',
        key: 'Mod+j',
        normalizedKey: 'mod+j',
        badge: 'Ctrl+J',
        when: '',
        source: 'default',
        hasUserOverride: false,
        isUnbound: false
      };

      // Rebind default rule -> writes -command for old chord + new rule, preserves other.command
      const afterRebind = Modular.applyKeybindingRebind(existing, defaultRow, 'mod+shift+j');
      assert.equal(afterRebind.length, 3);
      assert.deepEqual(afterRebind[0], { key: 'Alt+x', command: 'other.command' });
      assert.deepEqual(afterRebind[1], { key: 'Mod+j', command: '-workbench.action.togglePanel' });
      assert.deepEqual(afterRebind[2], {
        key: 'Mod+Shift+j',
        command: 'workbench.action.togglePanel'
      });

      // Unbind default rule -> appends -command
      const afterUnbind = Modular.applyKeybindingUnbind(existing, defaultRow);
      assert.equal(afterUnbind.length, 2);
      assert.deepEqual(afterUnbind[1], { key: 'Mod+j', command: '-workbench.action.togglePanel' });

      // Reset command -> removes both +command and -command overrides while keeping other.command
      const afterReset = Modular.applyKeybindingReset(afterRebind, 'workbench.action.togglePanel');
      assert.deepEqual(afterReset, [{ key: 'Alt+x', command: 'other.command' }]);
    }
  );

  await runTest(
    'eventToChord and KeybindingService.resolve normalize Ctrl+Shift+~ / Backquote to Ctrl+Shift+` and honor unbinds',
    () => {
      const ctx = new Modular.ContextKeyService();
      const kb = new Modular.KeybindingService(ctx);

      kb.registerKeybinding({
        key: 'Ctrl+Shift+`',
        command: 'workbench.action.terminal.new',
        source: 'default'
      });

      const resolvedTilde = kb.resolve({
        key: '~',
        code: 'Backquote',
        ctrlKey: true,
        shiftKey: true
      });
      assert.ok(resolvedTilde, 'Ctrl+Shift+~ (Backquote) should resolve to terminal.new');
      assert.equal(resolvedTilde.command, 'workbench.action.terminal.new');

      // Unbinding Ctrl+Shift+` stops resolution
      kb.setUserKeybindings([{ key: 'Ctrl+Shift+`', command: '-workbench.action.terminal.new' }]);
      const afterUnbind = kb.resolve({
        key: '~',
        code: 'Backquote',
        ctrlKey: true,
        shiftKey: true
      });
      assert.equal(afterUnbind, undefined, 'Unbound Ctrl+Shift+` must not resolve');
      assert.equal(kb.lookupKeybinding('workbench.action.terminal.new'), undefined);

      kb.dispose();
      ctx.dispose();
    }
  );

  await runTest(
    'KeybindingsEditorController renders accessible headings, live regions, button labels, inert recorder, and restores focus',
    () => {
      const ctx = new Modular.ContextKeyService();
      const cmds = new Modular.CommandRegistry();
      const kb = new Modular.KeybindingService(ctx);

      cmds.registerCommand({
        id: 'workbench.action.togglePanel',
        title: 'View: Toggle Panel Visibility',
        category: 'View',
        handler: () => {}
      });
      cmds.registerCommand({
        id: 'workbench.action.toggleSidebarVisibility',
        title: 'View: Toggle Primary Side Bar Visibility',
        category: 'View',
        handler: () => {}
      });

      kb.registerKeybinding({
        key: 'Mod+j',
        command: 'workbench.action.togglePanel',
        source: 'default'
      });
      kb.registerKeybinding({
        key: 'Mod+b',
        command: 'workbench.action.toggleSidebarVisibility',
        source: 'default'
      });

      let jsonc = '[]\n';
      const host = doc.createElement('div');
      doc.body.appendChild(host);

      const ctrl = new Modular.KeybindingsEditorController({
        keybindings: kb,
        commands: cmds,
        isMac: false,
        readKeybindingsJsonc: () => jsonc,
        writeKeybindingsJsonc: (nextJsonc, nextRules) => {
          jsonc = nextJsonc;
          kb.setUserKeybindings(nextRules);
        },
        onOpenJson: () => {},
        onClose: () => {}
      });

      ctrl.mount(host);

      // 1. Dialog heading, aria-labelledby, live count status, and command-specific button labels
      const dialog = host.querySelector('dialog.codelab-dialog--keybindings');
      assert.ok(dialog);
      assert.equal(dialog.getAttribute('aria-labelledby'), 'cl-kb-dialog-title');

      const heading = host.querySelector('h2#cl-kb-dialog-title');
      assert.ok(heading);
      assert.equal(heading.textContent, 'Keyboard Shortcuts');

      const countEl = host.querySelector('[data-cl-kb-role="count"]');
      assert.ok(countEl);
      assert.equal(countEl.getAttribute('role'), 'status');
      assert.equal(countEl.getAttribute('aria-live'), 'polite');

      const panelRow = host.querySelector('tr[data-cl-kb-command="workbench.action.togglePanel"]');
      assert.ok(panelRow);
      const editBtn = panelRow.querySelector('[data-cl-kb-action="edit"]');
      const unbindBtn = panelRow.querySelector('[data-cl-kb-action="unbind"]');
      assert.equal(
        editBtn.getAttribute('aria-label'),
        'Edit keybinding for View: Toggle Panel Visibility'
      );
      assert.equal(
        unbindBtn.getAttribute('aria-label'),
        'Unbind keybinding for View: Toggle Panel Visibility'
      );

      // 2. Clicking a row updates .is-selected without replacing row DOM nodes
      panelRow.dispatchEvent(new DOMEvent('click', { bubbles: true }));
      assert.ok(
        host.querySelector('tr[data-cl-kb-command="workbench.action.togglePanel"]') === panelRow,
        'row selection should update class in place without rebuilding tbody'
      );
      assert.equal(panelRow.classList.contains('is-selected'), true);

      // 3. Opening recorder mounts once with <h3>, textbox capture box, persistent status, and inert siblings
      editBtn.dispatchEvent(new DOMEvent('click', { bubbles: true }));
      const recorder = host.querySelector('[data-cl-kb-recorder="active"]');
      assert.ok(recorder);
      assert.equal(recorder.getAttribute('aria-labelledby'), 'cl-kb-recorder-title');
      assert.ok(recorder.querySelector('h3#cl-kb-recorder-title'));

      const captureBox = recorder.querySelector('[data-cl-kb-role="capture-box"]');
      const statusNode = recorder.querySelector('[data-cl-kb-role="recorder-status"]');
      assert.ok(captureBox);
      assert.ok(statusNode);
      assert.equal(captureBox.getAttribute('role'), 'textbox');
      assert.equal(captureBox.getAttribute('aria-readonly'), 'true');
      assert.equal(
        captureBox.getAttribute('aria-label'),
        'Keybinding input for View: Toggle Panel Visibility'
      );
      assert.equal(statusNode.getAttribute('role'), 'status');
      assert.equal(statusNode.getAttribute('aria-live'), 'polite');
      assert.ok(doc.activeElement === captureBox, 'capture box should receive initial focus');

      const headerEl = host.querySelector('.cl-kb-header');
      const toolbarEl = host.querySelector('.cl-kb-toolbar');
      const bodyEl = host.querySelector('.cl-kb-body');
      assert.equal(headerEl.hasAttribute('inert'), true);
      assert.equal(toolbarEl.hasAttribute('inert'), true);
      assert.equal(bodyEl.hasAttribute('inert'), true);

      // 4. Recording multiple chords updates persistent capture box & status node in place
      const conflictKey = new DOMEvent('keydown', { bubbles: true, cancelable: true });
      conflictKey.key = 'b';
      conflictKey.ctrlKey = true;
      doc.dispatchEvent(conflictKey);
      assert.ok(
        host.querySelector('[data-cl-kb-role="capture-box"]') === captureBox,
        'capture box node must persist across keystrokes'
      );
      assert.ok(
        host.querySelector('[data-cl-kb-role="recorder-status"]') === statusNode,
        'status live region must persist across keystrokes'
      );
      assert.ok(statusNode.textContent.includes('1 existing command has this keybinding'));

      const nonConflictKey = new DOMEvent('keydown', { bubbles: true, cancelable: true });
      nonConflictKey.key = 'p';
      nonConflictKey.altKey = true;
      nonConflictKey.shiftKey = true;
      doc.dispatchEvent(nonConflictKey);
      assert.ok(statusNode.textContent.includes('Alt+Shift+p'));
      assert.equal(statusNode.textContent.includes('existing command'), false);

      // 5. Focused recorder button lets Enter/Space pass natively and does not record other chords
      const cancelBtn = recorder.querySelector('[data-cl-kb-action="recorder-cancel"]');
      cancelBtn.focus();
      const spaceOnCancel = new DOMEvent('keydown', { bubbles: true, cancelable: true });
      spaceOnCancel.key = ' ';
      spaceOnCancel.code = 'Space';
      doc.dispatchEvent(spaceOnCancel);
      assert.equal(
        spaceOnCancel.defaultPrevented,
        false,
        'Space on Cancel button must allow native button activation'
      );

      const chordOnCancel = new DOMEvent('keydown', { bubbles: true, cancelable: true });
      chordOnCancel.key = 'k';
      chordOnCancel.altKey = true;
      doc.dispatchEvent(chordOnCancel);
      assert.equal(chordOnCancel.defaultPrevented, true);
      assert.ok(
        statusNode.textContent.includes('Alt+Shift+p'),
        'pressing a chord while Cancel button is focused must not overwrite recorded chord'
      );

      // 6. Confirming via Enter on capture box saves, removes inert, and focuses updated row Edit button
      captureBox.focus();
      const enterConfirm = new DOMEvent('keydown', { bubbles: true, cancelable: true });
      enterConfirm.key = 'Enter';
      doc.dispatchEvent(enterConfirm);
      assert.equal(host.querySelector('[data-cl-kb-recorder="active"]'), null);
      assert.equal(headerEl.hasAttribute('inert'), false);
      assert.equal(toolbarEl.hasAttribute('inert'), false);
      assert.equal(bodyEl.hasAttribute('inert'), false);

      const updatedEditBtn = host.querySelector(
        'tr[data-cl-kb-command="workbench.action.togglePanel"] [data-cl-kb-action="edit"]'
      );
      assert.ok(
        doc.activeElement === updatedEditBtn,
        'confirmRecording should restore focus to updated row Edit button'
      );

      // 7. Unbind restores focus to updated row Edit button
      const updatedUnbindBtn = host.querySelector(
        'tr[data-cl-kb-command="workbench.action.togglePanel"] [data-cl-kb-action="unbind"]'
      );
      updatedUnbindBtn.dispatchEvent(new DOMEvent('click', { bubbles: true }));
      const postUnbindEditBtn = host.querySelector(
        'tr[data-cl-kb-command="workbench.action.togglePanel"] [data-cl-kb-action="edit"]'
      );
      assert.ok(
        doc.activeElement === postUnbindEditBtn,
        'handleUnbind should restore focus to updated row Edit button'
      );

      // 8. Filtering by @source:user then Reset removes row and falls back to search input
      const searchInput = host.querySelector('[data-cl-kb-role="search"]');
      searchInput.value = '@source:user';
      searchInput.dispatchEvent(new DOMEvent('input', { bubbles: true }));
      const resetBtn = host.querySelector(
        'tr[data-cl-kb-command="workbench.action.togglePanel"] [data-cl-kb-action="reset"]'
      );
      assert.ok(resetBtn);
      assert.equal(
        resetBtn.getAttribute('aria-label'),
        'Reset keybinding for View: Toggle Panel Visibility'
      );
      resetBtn.dispatchEvent(new DOMEvent('click', { bubbles: true }));
      assert.ok(
        doc.activeElement === searchInput,
        'handleReset should focus search input when filtered table becomes empty'
      );

      ctrl.dispose();
      host.remove();
      kb.dispose();
      cmds.dispose();
      ctx.dispose();
    }
  );

  console.log(`\n${passed} passed, ${failures.length} failed.`);
  if (failures.length > 0) {
    process.exit(1);
  }
}

main();
