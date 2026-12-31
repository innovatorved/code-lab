#!/usr/bin/env node
'use strict';

/**
 * Status Bar Quick Pickers — Unit Test Suite
 * Verifies settings schemas, two-key chord keybindings, and language metadata helpers.
 */

const assert = require('node:assert/strict');
const loader = require('./helpers/load.js');

const Modular = loader.modular;
const Workbench = loader.workbench;
const Components = Workbench.CodeLabWorkbenchComponents || globalThis.CodeLabWorkbenchComponents;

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
  console.log('Status Bar Quick Pickers Unit Suite:');

  await runTest(
    'BUILTIN_SETTINGS defines editor.insertSpaces, editor.detectIndentation, and files.eol',
    () => {
      const byKey = new Map(Modular.BUILTIN_SETTINGS.map((d) => [d.key, d]));

      const insertSpaces = byKey.get('editor.insertSpaces');
      assert.ok(insertSpaces, 'editor.insertSpaces descriptor missing');
      assert.equal(insertSpaces.category, 'Editor');
      assert.equal(insertSpaces.defaultValue, true);
      assert.equal(insertSpaces.schema.type, 'boolean');

      const detectIndent = byKey.get('editor.detectIndentation');
      assert.ok(detectIndent, 'editor.detectIndentation descriptor missing');
      assert.equal(detectIndent.category, 'Editor');
      assert.equal(detectIndent.defaultValue, true);
      assert.equal(detectIndent.schema.type, 'boolean');

      const filesEol = byKey.get('files.eol');
      assert.ok(filesEol, 'files.eol descriptor missing');
      assert.equal(filesEol.category, 'Files');
      assert.equal(filesEol.defaultValue, 'auto');
      assert.deepEqual(filesEol.schema.enum, ['auto', '\n', '\r\n']);
    }
  );

  await runTest(
    'KeybindingService resolves two-key chords like Ctrl+K M and formats badges',
    () => {
      assert.equal(Modular.normalizeKeyChord('Mod+k m'), 'mod+k m');
      assert.equal(Modular.normalizeKeyChord('Ctrl+K M'), 'mod+k m');
      assert.equal(Modular.formatShortcutBadge('Mod+k m', false), 'Ctrl+K M');
      assert.equal(Modular.formatShortcutBadge('Mod+k m', true), '⌘K M');

      const ctx = new Modular.ContextKeyService();
      const kb = new Modular.KeybindingService(ctx);
      kb.registerKeybinding({
        key: 'Mod+k m',
        command: 'workbench.action.editor.changeLanguageMode'
      });

      // First chord key sets pending chord without executing
      const step1 = kb.resolve({ key: 'k', ctrlKey: true });
      assert.equal(step1, undefined);
      assert.equal(kb.hasPendingChord(), true);

      // Modifier-only key in between does not cancel chord
      assert.equal(kb.resolve({ key: 'Shift', shiftKey: true }), undefined);
      assert.equal(kb.hasPendingChord(), true);

      // Second chord key resolves the command and clears pending chord
      const step2 = kb.resolve({ key: 'm' });
      assert.ok(step2, 'Expected second chord key to resolve command');
      assert.equal(step2.command, 'workbench.action.editor.changeLanguageMode');
      assert.equal(kb.hasPendingChord(), false);

      // Pressing Escape cancels a pending chord
      assert.equal(kb.resolve({ key: 'k', ctrlKey: true }), undefined);
      assert.equal(kb.hasPendingChord(), true);
      assert.equal(kb.resolve({ key: 'Escape' }), undefined);
      assert.equal(kb.hasPendingChord(), false);
    }
  );

  await runTest(
    'SUPPORTED_MONACO_LANGUAGES and getLanguageDisplayLabelById cover core modes',
    () => {
      assert.ok(Array.isArray(Components.SUPPORTED_MONACO_LANGUAGES));
      assert.ok(Components.SUPPORTED_MONACO_LANGUAGES.length >= 15);
      const ids = new Set(Components.SUPPORTED_MONACO_LANGUAGES.map((l) => l.id));
      for (const id of [
        'plaintext',
        'javascript',
        'typescript',
        'json',
        'html',
        'css',
        'markdown',
        'python',
        'cpp',
        'sql',
        'shell',
        'yaml'
      ]) {
        assert.ok(ids.has(id), `Expected ${id} in SUPPORTED_MONACO_LANGUAGES`);
      }
      assert.equal(Components.getLanguageDisplayLabelById('javascript'), 'JavaScript');
      assert.equal(Components.getLanguageDisplayLabelById('plaintext'), 'Plain Text');
      assert.equal(Components.getLanguageDisplayLabelById('cpp'), 'C++');
      assert.equal(Components.getLanguageDisplayLabelById('shell'), 'Shell Script');
    }
  );

  console.log(`\nStatus Bar Quick Pickers Unit Suite: ${passed} passed, ${failures.length} failed`);
  if (failures.length > 0) {
    process.exit(1);
  }
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});
