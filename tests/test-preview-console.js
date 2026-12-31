'use strict';

/**
 * Preview DevTools Console Suite:
 *  - Collapsed pill error & warning badges
 *  - Severity filter controls (all / info / warn / error) + live keyword search
 *  - Workspace file:line jump links & external CDN URL unlinked guard
 *  - Interactive JS REPL protocol (codelab:preview-eval / codelab:preview-eval-result)
 *  - Command history (Up/Down), missing iframe & timeout handling
 *  - Clear on reload toggle & 200-entry history cap
 *  - HTML/XSS escaping of logs, commands, and REPL output
 */

const assert = require('node:assert/strict');
const { doc, localStorageStore } = require('./helpers/mock-dom.js');
const { workbench } = require('./helpers/load');
const { CodeLabWorkbench } = workbench;

function makeContainer() {
  localStorageStore.clear();
  const el = doc.createElement('div');
  el.setAttribute('id', 'preview-console-test-root');
  return el;
}

async function setupPreviewWorkbench(files) {
  const wb = new CodeLabWorkbench(makeContainer(), {
    labId: 'preview-console-suite-' + Math.random().toString(36).slice(2, 8),
    files: files || {
      'index.html': '<!doctype html><html><body><h1>Hi</h1></body></html>',
      'src/app.js': 'const a = 1;\nconst b = 2;\nthrow new Error("boom");\n'
    }
  });
  wb.portTable.registerServer(3000, {
    name: 'dev',
    fetch: () =>
      new Response('<!doctype html><html><body><h1>Preview</h1></body></html>', {
        headers: { 'Content-Type': 'text/html' }
      })
  });
  await wb._openWebPreview(3000);
  return wb;
}

async function runSuite() {
  let passed = 0;
  let failed = 0;
  const failures = [];

  async function test(name, fn) {
    try {
      await fn();
      passed++;
      console.log(`  \x1b[32m✓\x1b[0m ${name}`);
    } catch (err) {
      failed++;
      failures.push({ name, err });
      console.log(`  \x1b[31m✗\x1b[0m ${name}`);
      console.log(`    ${err && err.message ? err.message : err}`);
    }
  }

  console.log('\n════════════════════════════════════════════════════════════════════════════');
  console.log('   Preview DevTools Console Suite (Filters, Jump Links, REPL, Reload)');
  console.log('════════════════════════════════════════════════════════════════════════════\n');

  await test('1. Collapsed pill displays distinct error and warning badges', async () => {
    const wb = await setupPreviewWorkbench();
    assert.equal(wb.previewState.consoleOpen, false);

    wb._previewViolationHandler({
      data: { type: 'codelab:preview-console', level: 'warn', args: ['deprecated api'] }
    });
    const pill = wb.container.querySelector('#cl-preview-console-pill');
    assert.ok(pill.classList.contains('has-warnings'), 'pill should have has-warnings class');
    assert.ok(!pill.classList.contains('has-errors'), 'pill should not have has-errors yet');
    assert.match(pill.innerHTML, /codelab-preview-console-badge--warn/);
    assert.match(pill.innerHTML, /1/);

    wb._previewViolationHandler({
      data: {
        type: 'codelab:preview-error',
        message: 'ReferenceError: foo is not defined',
        file: '/__preview/3000/src/app.js',
        line: 3,
        col: 7,
        stack: 'ReferenceError: foo is not defined\n    at /__preview/3000/src/app.js:3:7'
      }
    });
    assert.ok(pill.classList.contains('has-errors'), 'pill should turn red with has-errors');
    assert.match(pill.innerHTML, /codelab-preview-console-badge--error/);
    assert.match(pill.innerHTML, /codelab-preview-console-badge--warn/);
    wb.destroy();
  });

  await test('2. Severity filters and keyword search filter visible rows without losing buffered logs', async () => {
    const wb = await setupPreviewWorkbench();
    wb._togglePreviewConsole();

    wb._previewViolationHandler({
      data: { type: 'codelab:preview-console', level: 'log', args: ['boot complete'] }
    });
    wb._previewViolationHandler({
      data: { type: 'codelab:preview-console', level: 'warn', args: ['slow query warning'] }
    });
    wb._previewViolationHandler({
      data: { type: 'codelab:preview-console', level: 'error', args: ['fatal crash'] }
    });

    const body = wb.container.querySelector('#cl-preview-console-body');
    assert.equal(wb.previewState.consoleLogs.length, 3);
    assert.match(body.innerHTML, /boot complete/);
    assert.match(body.innerHTML, /slow query warning/);
    assert.match(body.innerHTML, /fatal crash/);

    wb._setPreviewConsoleFilter('warn');
    assert.equal(wb.previewState.consoleLogs.length, 3, 'buffered logs must remain intact');
    assert.match(body.innerHTML, /slow query warning/);
    assert.doesNotMatch(body.innerHTML, /boot complete/);
    assert.doesNotMatch(body.innerHTML, /fatal crash/);

    wb._setPreviewConsoleFilter('error');
    assert.match(body.innerHTML, /fatal crash/);
    assert.doesNotMatch(body.innerHTML, /slow query warning/);

    wb._setPreviewConsoleFilter('all');
    wb.previewState.consoleSearch = 'BOOT';
    wb._updatePreviewConsoleUI();
    assert.match(body.innerHTML, /boot complete/);
    assert.doesNotMatch(body.innerHTML, /fatal crash/);

    wb.previewState.consoleSearch = 'no-such-term';
    wb._updatePreviewConsoleUI();
    assert.match(body.innerHTML, /No matching console entries/);
    assert.equal(wb.previewState.consoleLogs.length, 3);
    wb.destroy();
  });

  await test('3. Workspace file:line links jump via openFile + _revealLineColInActiveEditor; CDN URLs stay unlinked', async () => {
    const wb = await setupPreviewWorkbench();
    wb._togglePreviewConsole();

    wb._previewViolationHandler({
      data: {
        type: 'codelab:preview-error',
        message: 'TypeError: boom',
        file: 'http://127.0.0.1:3000/src/app.js',
        line: 3,
        col: 5,
        stack: 'TypeError: boom\n    at http://127.0.0.1:3000/src/app.js:3:5'
      }
    });

    const body = wb.container.querySelector('#cl-preview-console-body');
    const strip = wb.container.querySelector('#cl-preview-console-error-strip');
    assert.match(body.innerHTML, /data-cl-action="preview-console-jump"/);
    assert.match(body.innerHTML, /src\/app\.js:3/);
    assert.match(strip.innerHTML, /src\/app\.js:3/);

    let openedFile = null;
    let revealed = null;
    const origOpen = wb.openFile.bind(wb);
    const origReveal = wb._revealLineColInActiveEditor.bind(wb);
    wb.openFile = (f, ...rest) => {
      openedFile = f;
      return origOpen(f, ...rest);
    };
    wb._revealLineColInActiveEditor = (ln, col) => {
      revealed = { ln, col };
      return origReveal(ln, col);
    };

    const jumped = wb._jumpToPreviewSource('src/app.js', 3, 5);
    assert.equal(jumped, true);
    assert.equal(openedFile, 'src/app.js');
    assert.deepEqual(revealed, { ln: 3, col: 5 });

    // External CDN URL must NOT be linked or jumpable
    wb._clearPreviewConsole();
    wb._previewViolationHandler({
      data: {
        type: 'codelab:preview-error',
        message: 'CDN script failed',
        file: 'https://cdn.jsdelivr.net/npm/lib@1.0.0/index.js',
        line: 12,
        col: 1,
        stack:
          'Error: CDN script failed\n    at https://cdn.jsdelivr.net/npm/lib@1.0.0/index.js:12:1'
      }
    });
    assert.doesNotMatch(body.innerHTML, /data-cl-action="preview-console-jump"/);
    assert.match(body.innerHTML, /codelab-preview-console__source-external/);
    assert.equal(
      wb._jumpToPreviewSource('https://cdn.jsdelivr.net/npm/lib@1.0.0/index.js', 12, 1),
      false
    );
    wb.destroy();
  });

  await test('4. JS REPL sends codelab:preview-eval, renders codelab:preview-eval-result, and navigates history', async () => {
    const wb = await setupPreviewWorkbench();
    wb._togglePreviewConsole();

    const iframe = wb.container.querySelector('#cl-preview-iframe');
    const posted = [];
    const mockWin = {
      postMessage(msg) {
        posted.push(msg);
      }
    };
    iframe.contentWindow = mockWin;

    const reqId = wb._evalPreviewExpression('1 + 2');
    assert.ok(reqId);
    assert.equal(posted.length, 1);
    assert.equal(posted[0].type, 'codelab:preview-eval');
    assert.equal(posted[0].reqId, reqId);
    assert.equal(posted[0].code, '1 + 2');

    // Simulate iframe response with matching event.source
    wb._previewViolationHandler({
      source: mockWin,
      data: { type: 'codelab:preview-eval-result', reqId, ok: true, value: '3' }
    });

    const body = wb.container.querySelector('#cl-preview-console-body');
    assert.match(body.innerHTML, /codelab-preview-console__row--repl-in/);
    assert.match(body.innerHTML, /codelab-preview-console__row--repl-out/);
    assert.match(body.innerHTML, /1 \+ 2/);
    assert.match(body.innerHTML, />3</);

    // Evaluate a second expression that errors
    const reqId2 = wb._evalPreviewExpression('throw new Error("bad")');
    wb._previewViolationHandler({
      source: mockWin,
      data: {
        type: 'codelab:preview-eval-result',
        reqId: reqId2,
        ok: false,
        error: 'Error: bad',
        stack: null
      }
    });
    assert.match(body.innerHTML, /codelab-preview-console__row--repl-error/);
    assert.match(body.innerHTML, /Error: bad/);

    // History navigation Up / Down
    const replInput = wb.container.querySelector('#cl-preview-console-repl');
    replInput.value = 'draft';
    wb._navigatePreviewReplHistory(replInput, -1);
    assert.equal(replInput.value, 'throw new Error("bad")');
    wb._navigatePreviewReplHistory(replInput, -1);
    assert.equal(replInput.value, '1 + 2');
    wb._navigatePreviewReplHistory(replInput, 1);
    assert.equal(replInput.value, 'throw new Error("bad")');
    wb._navigatePreviewReplHistory(replInput, 1);
    assert.equal(replInput.value, 'draft');
    wb.destroy();
  });

  await test('5. REPL handles missing iframe and pending evaluation timeouts gracefully', async () => {
    const wb = await setupPreviewWorkbench();
    wb._togglePreviewConsole();

    // No contentWindow on mock iframe -> immediate clear status error
    wb._evalPreviewExpression('window.location');
    const body = wb.container.querySelector('#cl-preview-console-body');
    assert.match(body.innerHTML, /No active preview frame available/);

    // Timeout handling when iframe does not respond
    const iframe = wb.container.querySelector('#cl-preview-iframe');
    iframe.contentWindow = { postMessage() {} };
    wb._previewEvalTimeoutMs = 30;
    wb._evalPreviewExpression('new Promise(() => {})');
    await new Promise((r) => setTimeout(r, 60));
    assert.match(body.innerHTML, /Evaluation timed out/);
    wb.destroy();
  });

  await test('6. Clear on reload toggle controls whether reload resets consoleLogs and runtimeError', async () => {
    const wb = await setupPreviewWorkbench();
    wb._previewViolationHandler({
      data: {
        type: 'codelab:preview-error',
        message: 'Initial error',
        file: 'src/app.js',
        line: 1,
        col: 1
      }
    });
    assert.equal(wb.previewState.consoleLogs.length, 1);
    assert.ok(wb.previewState.runtimeError);

    // Default consoleClearOnReload = true -> reload clears logs & runtimeError
    await wb._previewReload();
    assert.equal(wb.previewState.consoleLogs.length, 0);
    assert.equal(wb.previewState.runtimeError, null);

    // Toggle off -> reload preserves logs & runtimeError
    wb._togglePreviewConsoleClearOnReload();
    assert.equal(wb.previewState.consoleClearOnReload, false);
    wb._previewViolationHandler({
      data: {
        type: 'codelab:preview-error',
        message: 'Persisted error',
        file: 'src/app.js',
        line: 2,
        col: 1
      }
    });
    await wb._previewReload();
    assert.equal(wb.previewState.consoleLogs.length, 1);
    assert.equal(wb.previewState.runtimeError.message, 'Persisted error');
    wb.destroy();
  });

  await test('7. XSS escaping and 200-entry log cap are enforced', async () => {
    const wb = await setupPreviewWorkbench();
    wb._togglePreviewConsole();

    wb._previewViolationHandler({
      data: {
        type: 'codelab:preview-console',
        level: 'log',
        args: ['<img src=x onerror=alert(1)>']
      }
    });
    const body = wb.container.querySelector('#cl-preview-console-body');
    assert.equal(body.querySelector('img'), null, 'must not parse injected <img> element');
    const textEl = body.querySelector('.codelab-preview-console__text');
    assert.equal(textEl.textContent, '<img src=x onerror=alert(1)>');

    for (let i = 0; i < 230; i++) {
      wb._previewViolationHandler({
        data: { type: 'codelab:preview-console', level: 'log', args: [`line-${i}`] }
      });
    }
    assert.equal(wb.previewState.consoleLogs.length, 200, 'consoleLogs must be capped at 200');
    wb.destroy();
  });

  await test('8. Interactive REPL entries stay visible across error, warn, info, and text search filters', async () => {
    const wb = await setupPreviewWorkbench();

    // Seed info, warn, and error page logs before opening console from the error badge
    wb._previewViolationHandler({
      data: { type: 'codelab:preview-console', level: 'log', args: ['page-info-log'] }
    });
    wb._previewViolationHandler({
      data: { type: 'codelab:preview-console', level: 'warn', args: ['page-warn-log'] }
    });
    wb._previewViolationHandler({
      data: {
        type: 'codelab:preview-error',
        message: 'page-runtime-error',
        file: 'src/app.js',
        line: 3,
        col: 1
      }
    });

    // Opening via error-badge flow activates the error filter
    wb._togglePreviewConsole({ filterErrors: true });
    assert.equal(wb.previewState.consoleOpen, true);
    assert.equal(wb.previewState.consoleFilter, 'error');

    const iframe = wb.container.querySelector('#cl-preview-iframe');
    const mockWin = { postMessage() {} };
    iframe.contentWindow = mockWin;

    const body = wb.container.querySelector('#cl-preview-console-body');
    const pill = wb.container.querySelector('#cl-preview-console-pill');
    const warnCountEl = wb.container.querySelector(
      '[data-cl-action="preview-console-filter"][data-level="warn"] .codelab-preview-console__filter-count'
    );
    const errorCountEl = wb.container.querySelector(
      '[data-cl-action="preview-console-filter"][data-level="error"] .codelab-preview-console__filter-count'
    );

    // Evaluate a successful REPL expression while Error filter is active
    body.scrollHeight = 420;
    body.scrollTop = 0;
    const reqId = wb._evalPreviewExpression('20 + 22');
    assert.equal(wb.previewState.consoleFilter, 'error', 'REPL submit must preserve active filter');
    assert.match(body.innerHTML, /codelab-preview-console__row--repl-in/);
    assert.match(body.innerHTML, /20 \+ 22/);
    assert.equal(body.scrollTop, 420, 'console body must auto-scroll on REPL input');

    body.scrollHeight = 480;
    body.scrollTop = 0;
    wb._previewViolationHandler({
      source: mockWin,
      data: { type: 'codelab:preview-eval-result', reqId, ok: true, value: '42' }
    });
    assert.equal(wb.previewState.consoleFilter, 'error');
    assert.match(body.innerHTML, /page-runtime-error/);
    assert.doesNotMatch(body.innerHTML, /page-info-log/);
    assert.doesNotMatch(body.innerHTML, /page-warn-log/);
    assert.match(body.innerHTML, /codelab-preview-console__row--repl-in/);
    assert.match(body.innerHTML, /codelab-preview-console__row--repl-out/);
    assert.match(body.innerHTML, />42</);
    assert.doesNotMatch(body.innerHTML, /No matching console entries/);
    assert.equal(body.scrollTop, 480, 'console body must auto-scroll on REPL output');

    // Successful REPL entries must not distort warning or error counts
    assert.equal(warnCountEl.textContent, '1');
    assert.equal(errorCountEl.textContent, '1');
    assert.match(pill.innerHTML, /✕ 1/);
    assert.match(pill.innerHTML, /⚠ 1/);

    // Evaluate a throwing REPL expression -> repl-error row renders & stays visible across filters
    const reqIdErr = wb._evalPreviewExpression('missingFn()');
    wb._previewViolationHandler({
      source: mockWin,
      data: {
        type: 'codelab:preview-eval-result',
        reqId: reqIdErr,
        ok: false,
        error: 'ReferenceError: missingFn is not defined',
        stack: null
      }
    });
    assert.match(body.innerHTML, /codelab-preview-console__row--repl-error/);
    assert.match(body.innerHTML, /ReferenceError: missingFn is not defined/);

    // Switching to Warn filter hides page info/error logs while keeping all REPL rows visible
    wb._setPreviewConsoleFilter('warn');
    assert.match(body.innerHTML, /page-warn-log/);
    assert.doesNotMatch(body.innerHTML, /page-info-log/);
    assert.doesNotMatch(body.innerHTML, /page-runtime-error/);
    assert.match(body.innerHTML, /20 \+ 22/);
    assert.match(body.innerHTML, />42</);
    assert.match(body.innerHTML, /ReferenceError: missingFn is not defined/);

    // Switching to Info filter hides page warn/error logs while keeping all REPL rows visible
    wb._setPreviewConsoleFilter('info');
    assert.match(body.innerHTML, /page-info-log/);
    assert.doesNotMatch(body.innerHTML, /page-warn-log/);
    assert.doesNotMatch(body.innerHTML, /page-runtime-error/);
    assert.match(body.innerHTML, /20 \+ 22/);
    assert.match(body.innerHTML, />42</);
    assert.match(body.innerHTML, /ReferenceError: missingFn is not defined/);

    // Non-matching search query hides page logs while keeping REPL rows visible and avoiding empty state
    wb._setPreviewConsoleFilter('all');
    wb.previewState.consoleSearch = 'zzzz-unmatched-query';
    wb._updatePreviewConsoleUI();
    assert.doesNotMatch(body.innerHTML, /page-info-log/);
    assert.doesNotMatch(body.innerHTML, /page-warn-log/);
    assert.doesNotMatch(body.innerHTML, /page-runtime-error/);
    assert.doesNotMatch(body.innerHTML, /No matching console entries/);
    assert.match(body.innerHTML, /20 \+ 22/);
    assert.match(body.innerHTML, />42</);
    assert.match(body.innerHTML, /ReferenceError: missingFn is not defined/);

    // Submitting a new REPL command preserves the search query and renders immediately
    const reqIdSearch = wb._evalPreviewExpression('"still-visible"');
    wb._previewViolationHandler({
      source: mockWin,
      data: {
        type: 'codelab:preview-eval-result',
        reqId: reqIdSearch,
        ok: true,
        value: '"still-visible"'
      }
    });
    assert.equal(wb.previewState.consoleSearch, 'zzzz-unmatched-query');
    assert.match(body.innerHTML, /still-visible/);

    // Clearing the console removes both page logs and REPL entries while preserving active filter
    wb._clearPreviewConsole();
    assert.equal(wb.previewState.consoleLogs.length, 0);
    assert.equal(wb.previewState.consoleFilter, 'all');
    assert.match(body.innerHTML, /No console output from preview frame yet/);
    wb.destroy();
  });

  console.log(`\nSummary: ${passed} passed, ${failed} failed`);
  if (failed > 0) {
    process.exit(1);
  }
}

runSuite().catch((err) => {
  console.error(err);
  process.exit(1);
});
