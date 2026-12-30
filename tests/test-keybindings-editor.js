#!/usr/bin/env node
'use strict';

/**
 * Interactive Keyboard Shortcuts Editor — Unit & Persistence Test Suite
 */

const assert = require('node:assert/strict');
const loader = require('./helpers/load.js');

const Modular = loader.modular;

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

  console.log(`\n${passed} passed, ${failures.length} failed.`);
  if (failures.length > 0) {
    process.exit(1);
  }
}

main();
