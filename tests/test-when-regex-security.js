#!/usr/bin/env node
'use strict';

/**
 * When-Clause Regex Security & ReDoS Regression Suite
 *
 * Verifies:
 *   1. Benign `=~` regex patterns continue to match accurately (including escaped
 *      parens, character classes with quantifiers, non-overlapping alternations,
 *      case-insensitive flags, and cached global/sticky flags).
 *   2. Nested quantifiers, overlapping alternations inside quantified groups,
 *      backreferences, excessive quantifier bounds, and oversized expressions /
 *      patterns / inputs fail closed to `false` in < 5ms without throwing.
 *   3. `KeybindingService.resolve` rejects ReDoS payloads in < 20ms and returns
 *      `undefined`.
 *   4. `Workbench._syncDotCodelabConfig` drops `.codelab/keybindings.json` rules
 *      with oversized, non-string, or unsafe `when` clauses, preserves valid
 *      rules, and emits (and clears) warning diagnostics on `.codelab/keybindings.json`.
 */

const assert = require('node:assert/strict');
const { performance } = require('node:perf_hooks');
const loader = require('./helpers/load.js');

const CodeLab = loader.loadCodeLab();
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
  console.log('When-Clause Regex Security & ReDoS Regression Suite:');

  await runTest('benign =~ regex patterns match as expected', () => {
    const ctx = new Modular.ContextKeyService();
    ctx.setContext('activeFile', 'src/app/main.ts');
    ctx.setContext('marker', 'MARKER_TEST');
    ctx.setContext('parens', '(foo)(foo)');
    ctx.setContext('symbols', '+*?()');
    ctx.setContext('alt', 'foobarfoo');

    assert.equal(ctx.evaluateWhen("'MARKER_TEST' =~ /^MARKER_/"), true);
    assert.equal(ctx.evaluateWhen('marker =~ /^MARKER_/'), true);
    assert.equal(ctx.evaluateWhen('activeFile =~ /\\.ts$/'), true);
    assert.equal(ctx.evaluateWhen('activeFile =~ /\\.py$/'), false);
    assert.equal(ctx.evaluateWhen("activeFile =~ '/\\.(ts|tsx|js|jsx)$/'"), true);
    assert.equal(ctx.evaluateWhen("activeFile =~ '/^SRC\\//i'"), true);

    // Escaped parentheses and character classes containing metacharacters must NOT false-positive
    assert.equal(Modular.isSafeWhenRegex('^(\\(foo\\))+$'), true);
    assert.equal(Modular.isSafeWhenRegex('^\\(foo\\)+$'), true);
    assert.equal(Modular.isSafeWhenRegex('^[+*?()]+$'), true);
    assert.equal(ctx.evaluateWhen("parens =~ '/^(\\\\(foo\\\\))+$/'"), true);
    assert.equal(ctx.evaluateWhen("parens =~ '/^\\\\(foo\\\\)/'"), true);
    assert.equal(ctx.evaluateWhen("symbols =~ '/^[+*?()]+$/'"), true);
    // Disjoint-prefix quantified alternation is safe and allowed
    assert.equal(ctx.evaluateWhen("alt =~ '/^(foo|bar)+$/'"), true);

    // Cached global /g regex must not alternate true/false due to lastIndex mutation
    assert.equal(ctx.evaluateWhen("marker =~ '/MARKER/g'"), true);
    assert.equal(ctx.evaluateWhen("marker =~ '/MARKER/g'"), true);
    assert.equal(ctx.evaluateWhen("marker =~ '/MARKER/g'"), true);

    ctx.dispose();
  });

  await runTest(
    'nested quantifiers, overlapping alternations, and backreferences return false in < 5ms',
    () => {
      const ctx = new Modular.ContextKeyService();
      const evilInput = `${'a'.repeat(30)}!`;
      ctx.setContext('payload', evilInput);

      const unsafePatterns = [
        '^(a+)+$',
        '^(a*)*$',
        '^(a+)*$',
        '^(a*)+$',
        '^(a+){2,}$',
        '^(a{1,5})+$',
        '^((a+))+$',
        '^(?:a+)+$',
        '^(a|a)+$',
        '^(a|aa)+$',
        '^(a|ab)+$',
        '^([a-z]|[a-c])+$',
        '^(\\w|\\d)+$',
        '^(.*|a)+$',
        '^(a)\\1+$',
        '^(?<x>a)\\k<x>$',
        '^a{100000}$',
        '^.*.*.*!$'
      ];

      for (const pattern of unsafePatterns) {
        const t0 = performance.now();
        const result = ctx.evaluateWhen(`payload =~ '${pattern}'`);
        const elapsed = performance.now() - t0;
        assert.equal(result, false, `Pattern ${pattern} must return false`);
        assert.ok(elapsed < 5, `Pattern ${pattern} took ${elapsed.toFixed(2)}ms (expected < 5ms)`);
        assert.equal(
          Modular.isSafeWhenRegex(pattern),
          false,
          `isSafeWhenRegex must reject ${pattern}`
        );
      }

      // Case-insensitive overlapping alternation must also be rejected
      assert.equal(Modular.isSafeWhenRegex('^(a|A)+$', 'i'), false);
      assert.equal(ctx.evaluateWhen("payload =~ '/^(a|A)+$/i'"), false);

      ctx.dispose();
    }
  );

  await runTest(
    'oversized when expressions, patterns, inputs, invalid flags, and non-strings fail closed without throwing',
    () => {
      const ctx = new Modular.ContextKeyService();
      const maxExpr = Modular.MAX_WHEN_EXPRESSION_LENGTH;
      const maxRegex = Modular.MAX_WHEN_REGEX_LENGTH;
      const maxInput = Modular.MAX_WHEN_REGEX_INPUT_LENGTH;

      // Oversized when expression
      const hugeExpr = `'${'a'.repeat(maxExpr + 20)}' == 'x'`;
      assert.equal(ctx.evaluateWhen(hugeExpr), false);
      assert.equal(Modular.validateWhenExpression(hugeExpr).valid, false);

      // Oversized regex pattern
      const hugePattern = 'a'.repeat(maxRegex + 10);
      ctx.setContext('val', hugePattern);
      assert.equal(ctx.evaluateWhen(`val =~ '${hugePattern}'`), false);
      assert.equal(Modular.isSafeWhenRegex(hugePattern), false);

      // Oversized lhsVal input
      ctx.setContext('bigVal', 'a'.repeat(maxInput + 50));
      assert.equal(ctx.evaluateWhen('bigVal =~ /^a/'), false);

      // Invalid regex syntax & duplicate flags fail closed without throwing
      assert.equal(ctx.evaluateWhen("val =~ '/[unclosed/'"), false);
      assert.equal(ctx.evaluateWhen("val =~ '/abc/ii'"), false);
      assert.equal(Modular.validateWhenExpression("val =~ '/[unclosed/'").valid, false);
      assert.equal(Modular.validateWhenExpression("val =~ '/abc/ii'").valid, false);

      // Non-string when values fail closed without throwing
      assert.equal(ctx.evaluateWhen(123), false);
      assert.equal(ctx.evaluateWhen({ bad: true }), false);
      assert.equal(ctx.evaluateWhen(['a']), false);
      assert.equal(Modular.validateWhenExpression(123).valid, false);
      assert.equal(Modular.validateWhenExpression({ bad: true }).valid, false);

      ctx.dispose();
    }
  );

  await runTest(
    'KeybindingService.resolve prevents ReDoS exponential backtracking (< 20ms)',
    () => {
      const ctx = new Modular.ContextKeyService();
      const keybindings = new Modular.KeybindingService(ctx);

      const rawKb = JSON.stringify([
        { key: 'Enter', command: 'noop', when: `'${'a'.repeat(25)}!' =~ '^(a+)+$'` }
      ]);
      const parsed = Modular.parseJsonc(rawKb);
      keybindings.setUserKeybindings(parsed.value);

      const t0 = performance.now();
      const resolved = keybindings.resolve({ key: 'Enter' });
      const elapsed = performance.now() - t0;

      assert.equal(resolved, undefined);
      assert.ok(
        elapsed < 20,
        `KeybindingService.resolve took ${elapsed.toFixed(2)}ms (expected < 20ms)`
      );

      keybindings.dispose();
      ctx.dispose();
    }
  );

  await runTest(
    'Workbench._syncDotCodelabConfig drops unsafe .codelab/keybindings.json rules and emits warning diagnostics',
    () => {
      const Workbench = CodeLab.Workbench;
      assert.ok(Workbench && typeof Workbench.prototype._syncDotCodelabConfig === 'function');

      const ctx = new Modular.ContextKeyService();
      const keybindings = new Modular.KeybindingService(ctx);
      const configuration = new Modular.ConfigurationService();
      const diagnosticsStore = CodeLab.createDiagnosticsStore();

      const fakeWb = {
        files: {
          '.codelab/keybindings.json': JSON.stringify([
            { key: 'Mod+k', command: 'valid.cmd', when: 'activeFile =~ /\\.ts$/' },
            { key: 'Enter', command: 'evil.redos', when: `'${'a'.repeat(25)}!' =~ '^(a+)+$'` },
            { key: 'Mod+l', command: 'evil.oversized', when: 'a'.repeat(600) },
            { key: 'Mod+m', command: 'evil.nonstring', when: { notAString: true } }
          ])
        },
        configuration,
        keybindings,
        _diagnosticsStore: diagnosticsStore,
        _isBooting: true,
        _ensureDiagnosticsStore() {
          return this._diagnosticsStore;
        }
      };

      Workbench.prototype._syncDotCodelabConfig.call(fakeWb, { isInitialMount: false });

      const effective = keybindings.getEffectiveRules();
      assert.equal(effective.length, 1, 'Only the single valid rule should be loaded');
      assert.equal(effective[0].command, 'valid.cmd');

      const kbDiags = diagnosticsStore.getByFile('.codelab/keybindings.json');
      assert.equal(
        kbDiags.length,
        3,
        'Three warning diagnostics should be emitted for dropped rules'
      );
      for (const d of kbDiags) {
        assert.equal(d.severity, 'warning');
        assert.equal(d.source, 'keybindings');
      }

      // Fixing .codelab/keybindings.json clears the warning diagnostics
      fakeWb.files['.codelab/keybindings.json'] = JSON.stringify([
        { key: 'Mod+k', command: 'valid.cmd', when: 'activeFile =~ /\\.ts$/' }
      ]);
      Workbench.prototype._syncDotCodelabConfig.call(fakeWb, { isInitialMount: false });

      assert.equal(
        diagnosticsStore.getByFile('.codelab/keybindings.json').length,
        0,
        'Diagnostics should clear once .codelab/keybindings.json is valid'
      );

      keybindings.dispose();
      configuration.dispose();
      ctx.dispose();
    }
  );

  console.log(`\nWhen-Clause Regex Security Suite: ${passed} passed, ${failures.length} failed.`);
  if (failures.length > 0) {
    process.exit(1);
  }
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});
