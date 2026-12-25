#!/usr/bin/env node
'use strict';

/**
 * ═══════════════════════════════════════════════════════════════════════════════
 * Shared Escape-then-Tab Helper & Persistent Accessibility Instructions Suite
 *
 * Verifies WCAG 2.2 SC 2.1.2 (No Keyboard Trap), SC 3.3.2 (Labels or Instructions),
 * and SC 4.1.3 (Status Messages) across:
 *   1. `@code-lab/core` headless `createTabEscapeController` & `updateAriaDescribedByTokens`
 *   2. `@code-lab/sql` `createSqlEditor` in both `inline` and `playground` modes
 *      (including `aria-describedby` preservation across `setDiagnostics`/`clearDiagnostics`)
 *   3. Workbench `#cl-fallback-editor` and `#cl-repl-input` (non-xterm)
 *   4. `XtermTerminalEngine` in `line` mode (`Escape`) and `raw` mode (`Shift+Escape`
 *      toggles while plain `Escape` forwards to guest PTY)
 * ═══════════════════════════════════════════════════════════════════════════════
 */

const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { execFileSync } = require('node:child_process');

const { DOMEvent, doc, localStorageStore } = require('./helpers/mock-dom.js');
const loader = require('./helpers/load.js');

const CodeLab = loader.loadCodeLab();
const CodeLabSql = loader.sqlStandalone;
const Modular = loader.modular;
const { CodeLabWorkbench } = CodeLab;

let passed = 0;
const failures = [];

async function runTest(name, fn) {
  try {
    await fn();
    passed++;
    console.log(`  ✓ ${name}`);
  } catch (err) {
    failures.push({ name, err });
    console.error(`  ✗ ${name}`);
    console.error(`    ${err && err.stack ? err.stack : err}`);
  }
}

function fireKey(target, init) {
  const ev = new DOMEvent('keydown', { bubbles: true, cancelable: true });
  Object.assign(ev, {
    key: init.key,
    ctrlKey: Boolean(init.ctrlKey),
    metaKey: Boolean(init.metaKey),
    shiftKey: Boolean(init.shiftKey),
    altKey: Boolean(init.altKey),
    isComposing: Boolean(init.isComposing),
    keyCode: init.keyCode || 0
  });
  target.dispatchEvent(ev);
  return ev;
}

async function main() {
  console.log('\n════════════════════════════════════════════════════════════════════════════');
  console.log('   Shared Escape-then-Tab Helper & WCAG 2.2 Keyboard Escape Suite');
  console.log('════════════════════════════════════════════════════════════════════════════\n');

  await runTest(
    '[E1] @code-lab/core createTabEscapeController handles toggle, Tab/Shift+Tab, IME, popups, printable reset, blur, and raw shift-escape',
    () => {
      const events = [];
      const ctrl = Modular.createTabEscapeController({
        trigger: 'escape',
        onModeChange: (enabled, reason) => events.push({ enabled, reason })
      });

      assert.equal(ctrl.tabMovesFocus, false);
      assert.equal(ctrl.instructionText, 'Press Escape then Tab to move focus');
      assert.equal(ctrl.handleKeyDown({ key: 'Tab' }), 'intercept-tab');
      assert.equal(ctrl.handleKeyDown({ key: 'Tab', shiftKey: true }), 'intercept-tab');

      // IME guard: must ignore composition keystrokes
      assert.equal(ctrl.handleKeyDown({ key: 'Escape', isComposing: true }), 'none');
      assert.equal(ctrl.handleKeyDown({ key: 'Escape', keyCode: 229 }), 'none');
      assert.equal(ctrl.tabMovesFocus, false);

      // Open popup guard: Escape closes popup first without toggling focus-exit mode
      assert.equal(ctrl.handleKeyDown({ key: 'Escape' }, { hasOpenPopup: true }), 'none');
      assert.equal(ctrl.tabMovesFocus, false);

      // Unmodified Escape enables focus-exit mode
      assert.equal(ctrl.handleKeyDown({ key: 'Escape' }), 'toggle');
      assert.equal(ctrl.tabMovesFocus, true);
      assert.equal(ctrl.handleKeyDown({ key: 'Tab' }), 'allow-tab');
      assert.equal(ctrl.handleKeyDown({ key: 'Tab', shiftKey: true }), 'allow-tab');

      // Printable character resets focus-exit mode back to normal
      assert.equal(ctrl.handleKeyDown({ key: 'a' }), 'none');
      assert.equal(ctrl.tabMovesFocus, false);
      assert.equal(ctrl.handleKeyDown({ key: 'Tab' }), 'intercept-tab');

      // Blur resets active state with reason 'blur'
      assert.equal(ctrl.handleKeyDown({ key: 'Escape' }), 'toggle');
      assert.equal(ctrl.tabMovesFocus, true);
      ctrl.handleBlur();
      assert.equal(ctrl.tabMovesFocus, false);

      // readOnly always allows Tab
      assert.equal(ctrl.handleKeyDown({ key: 'Tab' }, { readOnly: true }), 'allow-tab');

      // Switch to raw PTY trigger ('shift-escape'): plain Escape does NOT toggle
      ctrl.setTrigger('shift-escape');
      assert.equal(ctrl.instructionText, 'Press Shift+Escape then Tab to move focus');
      assert.equal(ctrl.handleKeyDown({ key: 'Escape' }), 'none');
      assert.equal(ctrl.tabMovesFocus, false);
      assert.equal(ctrl.handleKeyDown({ key: 'Escape', shiftKey: true }), 'toggle');
      assert.equal(ctrl.tabMovesFocus, true);
      assert.equal(ctrl.handleKeyDown({ key: 'Tab' }), 'allow-tab');

      assert.deepEqual(events.slice(0, 4), [
        { enabled: true, reason: 'toggle' },
        { enabled: false, reason: 'input' },
        { enabled: true, reason: 'toggle' },
        { enabled: false, reason: 'blur' }
      ]);
    }
  );

  await runTest(
    '[E2] @code-lab/core updateAriaDescribedByTokens preserves hint IDs when adding/removing diagnostics',
    () => {
      const { updateAriaDescribedByTokens } = Modular;
      assert.equal(updateAriaDescribedByTokens(null, ['hint-1']), 'hint-1');
      assert.equal(updateAriaDescribedByTokens('hint-1', ['hint-1', 'diag-1']), 'hint-1 diag-1');
      assert.equal(
        updateAriaDescribedByTokens('hint-1 diag-1 custom-1', ['hint-1'], ['diag-1']),
        'hint-1 custom-1'
      );
      assert.equal(updateAriaDescribedByTokens('diag-1', ['hint-1'], ['diag-1']), 'hint-1');
    }
  );

  await runTest(
    '[E3] SQL editor links persistent aria-describedby hint in BOTH inline and playground modes and preserves it across diagnostics',
    () => {
      for (const mode of ['inline', 'playground']) {
        const host = doc.createElement('div');
        doc.body.appendChild(host);
        const editor = CodeLabSql.createSqlEditor(host, {
          mode,
          dialect: 'postgres',
          value: 'SELECT 1;'
        });

        const textarea = host.querySelector('.cl-sql-textarea');
        const describedBy = textarea.getAttribute('aria-describedby') || '';
        const hintId = describedBy.split(/\s+/).filter(Boolean)[0];
        assert.ok(hintId, `${mode} mode textarea must have aria-describedby`);

        const hintEl = host.querySelector(`#${hintId}`);
        assert.ok(hintEl, `${mode} mode aria-describedby must resolve to an element`);
        assert.match(
          hintEl.textContent,
          /Escape then Tab/i,
          `${mode} mode hint must describe Escape then Tab`
        );

        // Setting and clearing diagnostics must keep hintId intact
        editor.setDiagnostics([{ severity: 'error', message: 'syntax error', line: 1 }]);
        const withDiag = (textarea.getAttribute('aria-describedby') || '').split(/\s+/);
        assert.ok(
          withDiag.includes(hintId),
          `${mode} mode must preserve hintId when diagnostics are shown`
        );
        assert.ok(
          withDiag.some((id) => id.endsWith('-diagnostics')),
          `${mode} mode must include diagId`
        );

        editor.clearDiagnostics();
        const afterClear = (textarea.getAttribute('aria-describedby') || '').split(/\s+/);
        assert.ok(
          afterClear.includes(hintId),
          `${mode} mode must preserve hintId when diagnostics are cleared`
        );
        assert.equal(
          afterClear.some((id) => id.endsWith('-diagnostics')),
          false,
          `${mode} mode must remove diagId`
        );

        // Status region announces mode transitions
        const statusEl = host.querySelector('[role="status"][aria-live="polite"].cl-sql-sr-only');
        assert.ok(statusEl, `${mode} mode must render polite role="status" live region`);

        const tabBefore = fireKey(textarea, { key: 'Tab' });
        assert.equal(tabBefore.defaultPrevented, true, `${mode} mode Tab indents by default`);

        const escOn = fireKey(textarea, { key: 'Escape' });
        assert.equal(escOn.defaultPrevented, true);
        assert.match(statusEl.textContent, /Tab moves focus/i);

        const tabAfter = fireKey(textarea, { key: 'Tab' });
        assert.equal(tabAfter.defaultPrevented, false, `${mode} mode Tab moves focus after Escape`);

        const shiftTabAfter = fireKey(textarea, { key: 'Tab', shiftKey: true });
        assert.equal(
          shiftTabAfter.defaultPrevented,
          false,
          `${mode} mode Shift+Tab moves focus after Escape`
        );

        // Printable key resets back to normal Tab indentation
        fireKey(textarea, { key: 'x' });
        const tabAfterTyping = fireKey(textarea, { key: 'Tab' });
        assert.equal(
          tabAfterTyping.defaultPrevented,
          true,
          `${mode} mode Tab indents again after typing`
        );

        editor.destroy();
      }
    }
  );

  await runTest(
    '[E4] Workbench #cl-fallback-editor and #cl-repl-input expose aria-describedby hints, support Escape->Tab/Shift+Tab, and announce via #cl-statusbar',
    () => {
      localStorageStore.clear();
      const mountEl = doc.createElement('div');
      doc.body.appendChild(mountEl);

      const wb = new CodeLabWorkbench(mountEl, {
        lang: 'js',
        persistState: false,
        terminalEngine: 'dom',
        code: 'console.log(1);'
      });

      // 1. Fallback editor
      const fallbackEl = mountEl.querySelector('#cl-fallback-editor');
      assert.ok(fallbackEl, '#cl-fallback-editor exists');
      const fallbackHintId = fallbackEl.getAttribute('aria-describedby');
      assert.ok(fallbackHintId, '#cl-fallback-editor must have aria-describedby');
      const fallbackHintEl = mountEl.querySelector(`#${fallbackHintId}`);
      assert.ok(fallbackHintEl && /Escape then Tab/i.test(fallbackHintEl.textContent));

      const statusBar = mountEl.querySelector('#cl-statusbar');
      const srStatus = mountEl.querySelector('#cl-status-announcer') || statusBar;
      assert.equal(srStatus.getAttribute('role'), 'status');
      assert.equal(srStatus.getAttribute('aria-live'), 'polite');

      const fbTabDefault = fireKey(fallbackEl, { key: 'Tab' });
      assert.equal(fbTabDefault.defaultPrevented, true, 'fallback editor Tab indents by default');

      const fbEsc = fireKey(fallbackEl, { key: 'Escape' });
      assert.equal(fbEsc.defaultPrevented, true);
      assert.equal(fallbackEl.getAttribute('data-tab-moves-focus'), 'true');
      assert.match(statusBar.textContent, /Tab moves focus/i);

      const fbTabEscape = fireKey(fallbackEl, { key: 'Tab' });
      assert.equal(
        fbTabEscape.defaultPrevented,
        false,
        'fallback editor Tab moves focus after Escape'
      );
      const fbShiftTabEscape = fireKey(fallbackEl, { key: 'Tab', shiftKey: true });
      assert.equal(
        fbShiftTabEscape.defaultPrevented,
        false,
        'fallback editor Shift+Tab moves focus after Escape'
      );

      // Printable input resets
      fireKey(fallbackEl, { key: 'a' });
      assert.equal(fallbackEl.getAttribute('data-tab-moves-focus'), 'false');
      assert.equal(fireKey(fallbackEl, { key: 'Tab' }).defaultPrevented, true);

      // 2. Non-xterm REPL input
      wb.switchDrawerTab('terminal');
      const replInput = mountEl.querySelector('#cl-repl-input');
      assert.ok(replInput, '#cl-repl-input exists');
      const replHintId = replInput.getAttribute('aria-describedby');
      assert.ok(replHintId, '#cl-repl-input must have aria-describedby');
      const replHintEl = mountEl.querySelector(`#${replHintId}`);
      assert.ok(replHintEl && /Escape then Tab/i.test(replHintEl.textContent));

      assert.equal(
        fireKey(replInput, { key: 'Tab' }).defaultPrevented,
        true,
        'REPL Tab completes by default'
      );
      assert.equal(fireKey(replInput, { key: 'Escape' }).defaultPrevented, true);
      assert.equal(replInput.getAttribute('data-tab-moves-focus'), 'true');
      assert.equal(
        fireKey(replInput, { key: 'Tab' }).defaultPrevented,
        false,
        'REPL Tab moves focus after Escape'
      );
      assert.equal(
        fireKey(replInput, { key: 'Tab', shiftKey: true }).defaultPrevented,
        false,
        'REPL Shift+Tab moves focus after Escape'
      );

      // Blur resets
      replInput.dispatchEvent(new DOMEvent('blur'));
      assert.equal(replInput.getAttribute('data-tab-moves-focus'), 'false');
      assert.equal(fireKey(replInput, { key: 'Tab' }).defaultPrevented, true);

      wb.destroy();
    }
  );

  await runTest(
    '[E5] XtermTerminalEngine uses Escape in line mode and Shift+Escape in raw mode while forwarding plain Escape to guest PTY',
    () => {
      const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'codelab-xterm-escape-'));
      const adapterOut = path.join(tmpDir, 'xterm-adapter.cjs');
      execFileSync(
        path.join(loader.ROOT, 'node_modules', '.bin', 'esbuild'),
        [
          'src/workbench/xterm-adapter.ts',
          '--bundle',
          '--format=cjs',
          '--platform=node',
          `--outfile=${adapterOut}`,
          '--log-level=warning'
        ],
        { cwd: loader.ROOT, stdio: 'pipe' }
      );
      const { XtermTerminalEngine } = require(adapterOut);

      const rawData = [];
      const announcements = [];
      const host = doc.createElement('div');
      doc.body.appendChild(host);

      const eng = new XtermTerminalEngine(host, {
        mode: 'line',
        onData: (d) => rawData.push(d),
        onTabEscapeChange: (enabled, message, reason) =>
          announcements.push({ enabled, message, reason })
      });

      const replInput = host.querySelector('#cl-repl-input');
      const hintId = replInput.getAttribute('aria-describedby');
      const hintEl = host.querySelector(`#${hintId}`);
      assert.ok(hintEl && /Press Escape then Tab to move focus/i.test(hintEl.textContent));

      // Line mode: Escape toggles focus-exit
      assert.equal(fireKey(replInput, { key: 'Tab' }).defaultPrevented, true);
      assert.equal(fireKey(replInput, { key: 'Escape' }).defaultPrevented, true);
      assert.equal(fireKey(replInput, { key: 'Tab' }).defaultPrevented, false);
      assert.ok(
        announcements.some((a) => a.enabled === true && /Tab moves focus/i.test(a.message))
      );

      // Switch to raw mode: hint updates to Shift+Escape, plain Escape forwards to guest PTY
      eng.setMode('raw');
      assert.match(hintEl.textContent, /Shift\+Escape then Tab/i);

      fireKey(replInput, { key: 'Escape' });
      assert.equal(
        rawData.includes('\x1b'),
        true,
        'plain Escape in raw mode must forward ESC to guest PTY'
      );
      assert.equal(
        fireKey(replInput, { key: 'Tab' }).defaultPrevented,
        true,
        'plain Escape must not enable Tab-moves-focus in raw mode'
      );

      // Shift+Escape enables Tab-moves-focus in raw mode
      const shiftEsc = fireKey(replInput, { key: 'Escape', shiftKey: true });
      assert.equal(shiftEsc.defaultPrevented, true);
      assert.equal(
        fireKey(replInput, { key: 'Tab' }).defaultPrevented,
        false,
        'Shift+Escape then Tab must move focus in raw mode'
      );
      assert.equal(
        fireKey(replInput, { key: 'Tab', shiftKey: true }).defaultPrevented,
        false,
        'Shift+Escape then Shift+Tab must move focus in raw mode'
      );

      eng.destroy();
      fs.rmSync(tmpDir, { recursive: true, force: true });
    }
  );

  console.log('\n' + '─'.repeat(78));
  if (failures.length > 0) {
    console.error(`Tab Escape Suite FAILED: ${passed} passed, ${failures.length} failed`);
    process.exit(1);
  }
  console.log(`Tab Escape Suite PASSED: ${passed}/${passed} assertions green`);
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});
