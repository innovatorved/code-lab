import { test, expect } from '@playwright/test';

/**
 * Real-browser WCAG 2.2 SC 2.1.2 / SC 3.3.2 / SC 4.1.3 keyboard focus-escape tests.
 *
 * Verifies in real Chromium that keyboard users can escape every Tab-intercepting
 * surface (`#cl-fallback-editor`, `#cl-repl-input`, xterm line mode, xterm raw mode,
 * SQL `inline` mode, and SQL `playground` mode), that every control has a valid
 * `aria-describedby` reference to a non-empty exit instruction, and that polite
 * live-region announcements fire on mode transitions.
 */

test.describe('WCAG 2.2 Keyboard Escape-then-Tab across workbench and SQL surfaces', () => {
  test.beforeEach(async ({ page }) => {
    // Abort Monaco CDN so `#cl-fallback-editor` is active in workbench tests
    await page.route('https://cdn.jsdelivr.net/**', (route) => route.abort());
  });

  test('SQL playground and inline editors link persistent aria-describedby hints, preserve them across diagnostics, and exit via Escape -> Tab / Shift+Tab', async ({
    page
  }) => {
    const pageErrors: string[] = [];
    page.on('pageerror', (err) => pageErrors.push(err.message));

    await page.goto('/tests/browser/fixtures/sql.html');

    // Mount an additional `inline` SQL editor on the same page
    await page.evaluate(() => {
      const wrap = document.createElement('div');
      wrap.innerHTML = `
        <button id="before-inline-btn" type="button">Before Inline</button>
        <div id="sql-inline-host"></div>
        <button id="after-inline-btn" type="button">After Inline</button>
      `;
      document.body.appendChild(wrap);
      (window as any).__sqlInlineEditor = (window as any).CodeLabSql.createSqlEditor(
        document.getElementById('sql-inline-host'),
        {
          mode: 'inline',
          dialect: 'postgres',
          value: 'SELECT 1;'
        }
      );
    });

    for (const { label, selector, editorExpr, afterId } of [
      {
        label: 'playground',
        selector: '#sql-playground .cl-sql-textarea',
        editorExpr: 'window.__sqlEditor',
        afterId: 'next-focusable-input'
      },
      {
        label: 'inline',
        selector: '#sql-inline-host .cl-sql-textarea',
        editorExpr: 'window.__sqlInlineEditor',
        afterId: 'after-inline-btn'
      }
    ]) {
      const textarea = page.locator(selector);
      await expect(textarea).toBeVisible();

      // Verify persistent aria-describedby points to a non-empty instruction
      const hintCheck = await textarea.evaluate((el) => {
        const attr = el.getAttribute('aria-describedby') || '';
        const ids = attr.split(/\s+/).filter(Boolean);
        const texts = ids.map((id) => document.getElementById(id)?.textContent?.trim() || '');
        return { ids, texts };
      });
      expect(hintCheck.ids.length, `${label} mode should have aria-describedby`).toBeGreaterThan(0);
      expect(hintCheck.texts.join(' '), `${label} mode hint text`).toMatch(/Escape then Tab/i);

      // Verify diagnostics add/clear preserves the hint ID
      const diagCheck = await page.evaluate(
        ({ expr, sel, expectedHintId }) => {
          const ed =
            expr === 'window.__sqlEditor'
              ? (window as any).__sqlEditor
              : (window as any).__sqlInlineEditor;
          const ta = document.querySelector(sel) as HTMLTextAreaElement;
          ed.setDiagnostics([{ severity: 'error', message: 'column missing', line: 1 }]);
          const during = (ta.getAttribute('aria-describedby') || '').split(/\s+/).filter(Boolean);
          ed.clearDiagnostics();
          const after = (ta.getAttribute('aria-describedby') || '').split(/\s+/).filter(Boolean);
          return {
            hasHintDuring: during.includes(expectedHintId),
            hasDiagDuring: during.some((id) => id.endsWith('-diagnostics')),
            hasHintAfter: after.includes(expectedHintId),
            hasDiagAfter: after.some((id) => id.endsWith('-diagnostics'))
          };
        },
        { expr: editorExpr, sel: selector, expectedHintId: hintCheck.ids[0] }
      );
      expect(diagCheck).toEqual({
        hasHintDuring: true,
        hasDiagDuring: true,
        hasHintAfter: true,
        hasDiagAfter: false
      });

      // Tab indents by default and keeps focus inside textarea
      await textarea.click();
      await page.keyboard.press('Tab');
      const stillInTextarea = await textarea.evaluate((el) => document.activeElement === el);
      expect(stillInTextarea).toBe(true);

      // Escape enables Tab-moves-focus and updates polite role="status" live region
      await page.keyboard.press('Escape');
      const rootSelector = label === 'playground' ? '#sql-playground' : '#sql-inline-host';
      await expect(
        page.locator(`${rootSelector} [role="status"][aria-live="polite"].cl-sql-sr-only`)
      ).toContainText(/Tab moves focus/i);

      // Tab moves focus cleanly out of the SQL textarea
      await page.keyboard.press('Tab');
      const activeIdAfterTab = await page.evaluate(() => document.activeElement?.id || '');
      expect(activeIdAfterTab).toBe(afterId);

      // Re-focus, press Escape then Shift+Tab to move focus backward out of the SQL textarea
      await textarea.click();
      await page.keyboard.press('Escape');
      await page.keyboard.press('Shift+Tab');
      const stillFocusedAfterShiftTab = await textarea.evaluate(
        (el) => document.activeElement === el
      );
      expect(stillFocusedAfterShiftTab).toBe(false);
    }

    expect(pageErrors).toEqual([]);
  });

  test('Workbench #cl-fallback-editor, #cl-repl-input, xterm line mode, and xterm raw mode escape focus cleanly without trapping', async ({
    page
  }) => {
    const pageErrors: string[] = [];
    page.on('pageerror', (err) => pageErrors.push(err.message));

    await page.goto('/tests/browser/fixtures/');
    await expect(page.locator('.codelab-workbench')).toBeVisible();

    // 1. `#cl-fallback-editor`: verify aria-describedby, default Tab indent, Escape -> Tab / Shift+Tab exit, and status announcement
    const fallbackEditor = page.locator('#cl-fallback-editor');
    await expect(fallbackEditor).toBeVisible();

    const fbHint = await fallbackEditor.evaluate((el) => {
      const id = el.getAttribute('aria-describedby') || '';
      return { id, text: document.getElementById(id)?.textContent?.trim() || '' };
    });
    expect(fbHint.id).toBe('cl-fallback-editor-hint');
    expect(fbHint.text).toMatch(/Escape then Tab/i);

    await fallbackEditor.click();
    await page.keyboard.press('Tab');
    expect(await fallbackEditor.evaluate((el) => document.activeElement === el)).toBe(true);

    await page.keyboard.press('Escape');
    await expect(page.locator('#cl-statusbar')).toContainText(/Tab moves focus/i);

    await page.keyboard.press('Tab');
    expect(await fallbackEditor.evaluate((el) => document.activeElement === el)).toBe(false);

    // Shift+Tab exit from #cl-fallback-editor
    await fallbackEditor.click();
    await page.keyboard.press('Escape');
    await page.keyboard.press('Shift+Tab');
    expect(await fallbackEditor.evaluate((el) => document.activeElement === el)).toBe(false);

    // 2. xterm line mode: verify `.xterm-helper-textarea` aria-describedby and Escape -> Tab / Shift+Tab exit
    await page.evaluate(() => (window as any).__codelabTest.ide.switchDrawerTab('terminal'));
    const xtermTextarea = page.locator('#cl-terminal-surface .xterm-helper-textarea').first();
    await expect(xtermTextarea).toBeAttached();

    const xtermHintLine = await xtermTextarea.evaluate((el) => {
      const ids = (el.getAttribute('aria-describedby') || '').split(/\s+/).filter(Boolean);
      const texts = ids.map((id) => document.getElementById(id)?.textContent?.trim() || '');
      return { ids, texts };
    });
    expect(xtermHintLine.ids.length).toBeGreaterThan(0);
    expect(xtermHintLine.texts.join(' ')).toMatch(/Press Escape then Tab to move focus/i);

    await xtermTextarea.focus();
    await page.keyboard.press('Tab');
    expect(await xtermTextarea.evaluate((el) => document.activeElement === el)).toBe(true);

    await page.keyboard.press('Escape');
    await expect(page.locator('#cl-statusbar')).toContainText(/Tab moves focus/i);
    await page.keyboard.press('Tab');
    const inTerminalAfterLineTab = await page.evaluate(() =>
      Boolean(document.activeElement?.closest('#cl-terminal-surface'))
    );
    expect(inTerminalAfterLineTab).toBe(false);

    await xtermTextarea.focus();
    await page.keyboard.press('Escape');
    await page.keyboard.press('Shift+Tab');
    const inTerminalAfterLineShiftTab = await page.evaluate(() =>
      Boolean(document.activeElement?.closest('#cl-terminal-surface'))
    );
    expect(inTerminalAfterLineShiftTab).toBe(false);

    // 3. xterm raw mode: plain Escape forwards to guest PTY, Shift+Escape enables Tab / Shift+Tab exit
    await page.evaluate(() => {
      const ide = (window as any).__codelabTest.ide;
      const eng = ide._getActiveXtermEngine();
      (window as any).__rawPtyInputs = [];
      eng.onData = (d: string) => (window as any).__rawPtyInputs.push(d);
      eng.setMode('raw');
    });

    const xtermHintRaw = await xtermTextarea.evaluate((el) => {
      const ids = (el.getAttribute('aria-describedby') || '').split(/\s+/).filter(Boolean);
      return ids.map((id) => document.getElementById(id)?.textContent?.trim() || '').join(' ');
    });
    expect(xtermHintRaw).toMatch(/Shift\+Escape then Tab/i);

    await xtermTextarea.focus();
    await page.keyboard.press('Escape');
    const rawInputs = await page.evaluate(() => (window as any).__rawPtyInputs as string[]);
    expect(rawInputs).toContain('\x1b');
    // Plain Escape did NOT enable Tab-moves-focus, so Tab stays in xterm
    await page.keyboard.press('Tab');
    expect(await xtermTextarea.evaluate((el) => document.activeElement === el)).toBe(true);

    // Shift+Escape enables Tab-moves-focus in raw mode
    await page.keyboard.press('Shift+Escape');
    await expect(page.locator('#cl-statusbar')).toContainText(/Tab moves focus/i);
    await page.keyboard.press('Tab');
    const inTerminalAfterRawTab = await page.evaluate(() =>
      Boolean(document.activeElement?.closest('#cl-terminal-surface'))
    );
    expect(inTerminalAfterRawTab).toBe(false);

    // 4. Non-xterm `#cl-repl-input`: mount with `terminalEngine: 'dom'`, verify aria-describedby and Escape -> Tab / Shift+Tab exit
    await page.evaluate(() => {
      (window as any).__codelabTest.unmount();
      (window as any).__codelabTest.mount({
        lang: 'js',
        terminalEngine: 'dom',
        persistState: false,
        code: 'console.log("ok");'
      });
      (window as any).__codelabTest.ide.switchDrawerTab('terminal');
    });

    const replInput = page.locator('#cl-repl-input');
    await expect(replInput).toBeAttached();
    const replHint = await replInput.evaluate((el) => {
      const id = el.getAttribute('aria-describedby') || '';
      return { id, text: document.getElementById(id)?.textContent?.trim() || '' };
    });
    expect(replHint.id).toBe('cl-repl-input-hint');
    expect(replHint.text).toMatch(/Escape then Tab/i);

    await replInput.focus();
    await page.keyboard.press('Tab');
    expect(await replInput.evaluate((el) => document.activeElement === el)).toBe(true);

    await page.keyboard.press('Escape');
    await expect(page.locator('#cl-statusbar')).toContainText(/Tab moves focus/i);
    await page.keyboard.press('Tab');
    const inTerminalAfterReplTab = await page.evaluate(() =>
      Boolean(document.activeElement?.closest('#cl-terminal-surface'))
    );
    expect(inTerminalAfterReplTab).toBe(false);

    await replInput.focus();
    await page.keyboard.press('Escape');
    await page.keyboard.press('Shift+Tab');
    const inTerminalAfterReplShiftTab = await page.evaluate(() =>
      Boolean(document.activeElement?.closest('#cl-terminal-surface'))
    );
    expect(inTerminalAfterReplShiftTab).toBe(false);

    expect(pageErrors).toEqual([]);
  });
});
