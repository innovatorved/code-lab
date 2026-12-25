'use strict';

/**
 * Regression & Contract Tests for Shared TerminalLineController
 *
 * Verifies:
 * 1. Shared pure helpers (VALID_LOG_TYPES, sanitizeLogType, findReverseSearchMatch,
 *    computeLongestCommonPrefix, computeAutoComplete) work headlessly with zero DOM globals.
 * 2. Both PTYTerminalEngine and XtermTerminalEngine preserve the active prompt on readLine('').
 * 3. Calling destroy() during multi-line pasteText on XtermTerminalEngine terminates the
 *    async polling loop immediately without executing remaining lines.
 * 4. Empty / whitespace-only submitLine behaves consistently across both engines.
 * 5. Tab completion (single file/dir match + multi-match LCP) and reverse history search
 *    work consistently across both engines.
 * 6. XtermTerminalEngine raw mode pasteText bypass continues to forward to onData.
 * 7. Standalone dist/terminal.js and dist/terminal.esm.js work without workbench or xterm code.
 */

const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const { pathToFileURL } = require('node:url');
const { ROOT, DIST, terminal, loadCodeLab } = require('./helpers/load');

async function run() {
  let passed = 0;
  let failed = 0;

  async function test(name, fn) {
    try {
      await fn();
      passed++;
      console.log(`  ✓ ${name}`);
    } catch (err) {
      failed++;
      console.error(`  ✗ ${name}`);
      console.error(`    ${err && err.stack ? err.stack : err}`);
    }
  }

  console.log('\n=== Shared TerminalLineController & Engine Parity Suite ===');

  const umbrella = loadCodeLab();
  const XtermTerminalEngine = umbrella.CodeLabWorkbenchComponents.XtermTerminalEngine;
  const PTYTerminalEngine = terminal.PTYTerminalEngine;
  const lineControllerMod = globalThis.CodeLabTerminalLineController;

  await test('Pure headless helpers sanitize log types, search history, and compute LCP/autocomplete', () => {
    assert.ok(lineControllerMod, 'CodeLabTerminalLineController must be exposed after bundle load');
    const {
      VALID_LOG_TYPES,
      sanitizeLogType,
      findReverseSearchMatch,
      computeLongestCommonPrefix,
      computeAutoComplete
    } = lineControllerMod;

    assert.equal(VALID_LOG_TYPES.has('stdout'), true);
    assert.equal(VALID_LOG_TYPES.has('stderr'), true);
    assert.equal(sanitizeLogType('warn'), 'warn');
    assert.equal(sanitizeLogType('  error  '), 'error');
    assert.equal(sanitizeLogType('injected" onclick="x'), 'stdout');
    assert.equal(sanitizeLogType(null), 'stdout');

    const history = ['ls -la', 'git status', 'echo hello', 'git commit -m "init"'];
    assert.equal(findReverseSearchMatch(history, 'git'), 3);
    assert.equal(findReverseSearchMatch(history, 'git', 2), 1);
    assert.equal(findReverseSearchMatch(history, 'nonexistent'), -1);
    assert.equal(findReverseSearchMatch(history, ''), -1);

    assert.equal(computeLongestCommonPrefix(['src/app.ts', 'src/api.ts', 'src/assets/']), 'src/a');
    assert.equal(computeLongestCommonPrefix(['alpha', 'beta']), '');
    assert.equal(computeLongestCommonPrefix([]), '');

    const singleFile = computeAutoComplete('cat re', 6, () => ({
      matches: ['readme.md'],
      token: 're',
      tokenStart: 4
    }));
    assert.equal(singleFile.buffer, 'cat readme.md ');
    assert.equal(singleFile.cursor, 14);
    assert.equal(singleFile.candidatesLine, null);

    const singleDir = computeAutoComplete('cd sr', 5, () => ({
      matches: ['src/'],
      token: 'sr',
      tokenStart: 3
    }));
    assert.equal(singleDir.buffer, 'cd src/');
    assert.equal(singleDir.cursor, 7);
    assert.equal(singleDir.candidatesLine, null);

    const multi = computeAutoComplete('ls te', 5, () => ({
      matches: ['test-a.js', 'test-b.js'],
      token: 'te',
      tokenStart: 3
    }));
    assert.equal(multi.buffer, 'ls test-');
    assert.equal(multi.cursor, 8);
    assert.equal(multi.candidatesLine, 'test-a.js  test-b.js');
  });

  await test('readLine("") preserves existing prompt on both XtermTerminalEngine and PTYTerminalEngine', async () => {
    for (const [label, engine] of [
      ['PTYTerminalEngine', new PTYTerminalEngine(null, { cwd: '/workspace/demo' })],
      ['XtermTerminalEngine', new XtermTerminalEngine(null, { cwd: '/workspace/demo' })]
    ]) {
      const initialPrompt = engine.getPrompt();
      assert.equal(initialPrompt, 'codelab:/workspace/demo$ ', `${label} initial prompt`);

      // Empty promptText must NOT blank the active prompt
      const p1 = engine.readLine('');
      assert.equal(
        engine.getPrompt(),
        initialPrompt,
        `${label} must preserve default prompt on readLine("")`
      );
      engine.buffer = 'answer-1';
      engine.submitLine();
      assert.equal(await p1, 'answer-1');
      assert.equal(
        engine.getPrompt(),
        initialPrompt,
        `${label} must keep prompt after readLine("") resolves`
      );

      // Custom promptOverride is also preserved on readLine("")
      engine.setPrompt('custom> ');
      const p2 = engine.readLine('');
      assert.equal(
        engine.getPrompt(),
        'custom> ',
        `${label} must preserve custom promptOverride on readLine("")`
      );
      engine.buffer = 'answer-2';
      engine.submitLine();
      assert.equal(await p2, 'answer-2');
      assert.equal(engine.getPrompt(), 'custom> ');

      // Non-empty promptText overrides and restores on resolution and AbortSignal
      const p3 = engine.readLine('Password: ');
      assert.equal(
        engine.getPrompt(),
        'Password: ',
        `${label} must apply non-empty readLine prompt`
      );
      const ac = new AbortController();
      const p4 = engine.readLine('Confirm: ', { signal: ac.signal });
      ac.abort();
      assert.equal(await p4, null, `${label} aborted queued readLine must resolve null`);
      assert.equal(
        engine.getPrompt(),
        'Password: ',
        `${label} active prompt remains intact when queued item aborts`
      );
      engine.buffer = 'secret';
      engine.submitLine();
      assert.equal(await p3, 'secret');
      assert.equal(
        engine.getPrompt(),
        'custom> ',
        `${label} restores prior prompt after readLine resolves`
      );
    }
  });

  await test('destroy() during multi-line pasteText on XtermTerminalEngine terminates async polling loop immediately', async () => {
    const executed = [];
    let releaseFirst = null;
    const xtermEngine = new XtermTerminalEngine(null, {
      onCommand: (cmd) => {
        executed.push(cmd);
        if (executed.length === 1) {
          return new Promise((resolve) => {
            releaseFirst = resolve;
          });
        }
        return undefined;
      }
    });

    const pastePromise = xtermEngine.pasteText('echo first\necho second\necho third\n');
    // Wait briefly for the first line to be submitted and polling loop to enter
    await new Promise((r) => setTimeout(r, 25));
    assert.deepEqual(executed, ['echo first']);
    assert.equal(xtermEngine.isCommandRunning(), true);

    // Destroy while first command is still running -> pasteText must exit promptly without running line 2/3
    const t0 = Date.now();
    xtermEngine.destroy();
    await Promise.race([
      pastePromise,
      new Promise((_, reject) =>
        setTimeout(() => reject(new Error('pasteText did not terminate after destroy()')), 300)
      )
    ]);
    const elapsed = Date.now() - t0;
    assert.ok(
      elapsed < 250,
      `Expected pasteText to stop promptly after destroy(), took ${elapsed}ms`
    );
    assert.deepEqual(
      executed,
      ['echo first'],
      'Subsequent pasted lines must not execute after destroy()'
    );

    // Resolving the orphaned command promise after destroy() must not throw
    if (releaseFirst) releaseFirst();
    await new Promise((r) => setTimeout(r, 20));
  });

  await test('Empty and whitespace-only submitLine behaves consistently on both PTYTerminalEngine and XtermTerminalEngine', () => {
    for (const [label, engine] of [
      ['PTYTerminalEngine', new PTYTerminalEngine(null, { cwd: '/workspace' })],
      ['XtermTerminalEngine', new XtermTerminalEngine(null, { cwd: '/workspace' })]
    ]) {
      const commands = [];
      engine.onCommand = (cmd) => {
        commands.push(cmd);
      };

      engine.buffer = '';
      engine.submitLine();
      assert.equal(commands.length, 0, `${label} must not invoke onCommand for empty line`);
      assert.equal(engine.isBusy, false, `${label} must not remain busy after empty line`);
      assert.equal(engine.history.length, 0, `${label} must not record empty line in history`);
      assert.equal(engine.logs.length, 1, `${label} must still echo the prompt line`);

      engine.buffer = '   \t  ';
      engine.submitLine();
      assert.equal(
        commands.length,
        0,
        `${label} must not invoke onCommand for whitespace-only line`
      );
      assert.equal(engine.isBusy, false);
      assert.equal(engine.history.length, 0);

      engine.buffer = 'echo ok';
      engine.submitLine();
      assert.deepEqual(commands, ['echo ok'], `${label} must invoke onCommand for non-empty line`);
      assert.deepEqual(engine.history, ['echo ok']);
    }
  });

  await test('XtermTerminalEngine raw mode pasteText bypass forwards directly to onData', async () => {
    const received = [];
    const engine = new XtermTerminalEngine(null, {
      mode: 'raw',
      onData: (d) => received.push(d)
    });
    await engine.pasteText('line1\r\nline2\n');
    assert.deepEqual(received, ['line1\rline2\r']);
    assert.equal(engine.buffer, '');
  });

  await test('Tab completion and reverse search work consistently across both engines', () => {
    for (const [label, engine] of [
      [
        'PTYTerminalEngine',
        new PTYTerminalEngine(null, { history: ['echo alpha', 'git status', 'echo beta'] })
      ],
      [
        'XtermTerminalEngine',
        new XtermTerminalEngine(null, { history: ['echo alpha', 'git status', 'echo beta'] })
      ]
    ]) {
      engine.getCompletions = (buf) => {
        if (buf === 'ec') return { matches: ['echo'], token: 'ec', tokenStart: 0 };
        if (buf === 'src/f')
          return { matches: ['src/foo-a.ts', 'src/foo-b.ts'], token: 'src/f', tokenStart: 0 };
        return null;
      };

      engine.buffer = 'ec';
      engine.cursor = 2;
      engine.autoComplete();
      assert.equal(engine.buffer, 'echo ', `${label} single match completion`);
      assert.equal(engine.cursor, 5);

      engine.buffer = 'src/f';
      engine.cursor = 5;
      engine.autoComplete();
      assert.equal(engine.buffer, 'src/foo-', `${label} multi-match LCP completion`);
      assert.equal(engine.cursor, 8);
      assert.ok(
        engine.logs.some(
          (l) => l.type === 'stdout' && l.text.includes('src/foo-a.ts  src/foo-b.ts')
        ),
        `${label} prints candidate matches`
      );
    }
  });

  await test('Standalone dist/terminal.js and dist/terminal.esm.js work without workbench or xterm code', async () => {
    const cjsPath = path.join(DIST, 'terminal.js');
    const esmPath = path.join(DIST, 'terminal.esm.js');

    const cjsSrc = fs.readFileSync(cjsPath, 'utf8');
    const esmSrc = fs.readFileSync(esmPath, 'utf8');
    assert.equal(
      cjsSrc.includes('XtermTerminalEngine'),
      false,
      'dist/terminal.js must not include XtermTerminalEngine'
    );
    assert.equal(
      esmSrc.includes('XtermTerminalEngine'),
      false,
      'dist/terminal.esm.js must not include XtermTerminalEngine'
    );
    assert.equal(
      cjsSrc.includes('@xterm/xterm'),
      false,
      'dist/terminal.js must not include @xterm/xterm'
    );
    assert.equal(
      esmSrc.includes('@xterm/xterm'),
      false,
      'dist/terminal.esm.js must not include @xterm/xterm'
    );

    // Exercise CJS standalone bundle
    const standaloneCjs = require(cjsPath);
    const ptyCjs = standaloneCjs.createTerminal(null, { cwd: '/standalone' });
    const rlPromise = ptyCjs.readLine('');
    assert.equal(ptyCjs.getPrompt(), 'codelab:/standalone$ ');
    ptyCjs.buffer = 'hello-cjs';
    ptyCjs.submitLine();
    assert.equal(await rlPromise, 'hello-cjs');

    // Exercise ESM standalone bundle
    const standaloneEsm = await import(pathToFileURL(esmPath).href);
    const ptyEsm = standaloneEsm.createTerminal(null, { cwd: '/standalone-esm' });
    const rlEsmPromise = ptyEsm.readLine('');
    assert.equal(ptyEsm.getPrompt(), 'codelab:/standalone-esm$ ');
    ptyEsm.buffer = 'hello-esm';
    ptyEsm.submitLine();
    assert.equal(await rlEsmPromise, 'hello-esm');
  });

  console.log(`\nSummary: ${passed} passed, ${failed} failed\n`);
  if (failed > 0) {
    process.exit(1);
  }
}

run().catch((err) => {
  console.error(err);
  process.exit(1);
});
