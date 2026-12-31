import { test, expect } from '@playwright/test';

/**
 * Real-browser regression suite verifying on-demand lazy chunk loading
 * for Settings/Keybindings (`dist/chunks/ui-dialogs.js`), SQL (`dist/code-lab-sql.umd.js`),
 * C++ (`dist/extensions/cpp.js`), and Python (`dist/extensions/python.js`),
 * plus graceful offline fallbacks when a chunk fails to load.
 */

test.describe('Lazy-loaded optional feature chunks', () => {
  test.beforeEach(async ({ page }) => {
    // Keep tests self-contained without external Monaco CDN traffic
    await page.route('https://cdn.jsdelivr.net/**', (route) => route.abort());
  });

  test('initial workbench load defers optional chunks and loads ui-dialogs, SQL, C++, and Python on demand', async ({
    page
  }) => {
    const pageErrors: string[] = [];
    page.on('pageerror', (err) => pageErrors.push(err.message));

    const requestedUrls: string[] = [];
    page.on('request', (req) => {
      requestedUrls.push(req.url());
    });

    await page.goto('/tests/browser/fixtures/');
    await expect(page.locator('.codelab-workbench')).toBeVisible();

    // 1. Initial embed must NOT fetch any optional chunks
    const isRequested = (pattern: RegExp) => requestedUrls.some((u) => pattern.test(u));
    expect(isRequested(/\/chunks\/ui-dialogs\.js/)).toBe(false);
    expect(isRequested(/\/chunks\/diff-editor\.js/)).toBe(false);
    expect(isRequested(/\/code-lab-sql\.umd\.js/)).toBe(false);
    expect(isRequested(/\/extensions\/cpp\.js/)).toBe(false);
    expect(isRequested(/\/extensions\/python\.js/)).toBe(false);

    // 2. Opening Settings fetches dist/chunks/ui-dialogs.js on demand
    await page.evaluate(() => (window as any).__codelabTest.ide.openSettings());
    await expect(page.locator('#cl-settings-host [data-role="settings-search"]')).toBeVisible();
    const uiDialogLoadsAfterSettings = requestedUrls.filter((u) =>
      /\/chunks\/ui-dialogs\.js/.test(u)
    ).length;
    expect(uiDialogLoadsAfterSettings).toBe(1);

    // 3. Opening Keyboard Shortcuts reuses the cached ui-dialogs chunk without re-fetching
    await page.evaluate(() => (window as any).__codelabTest.ide.showKeyboardShortcutsReference());
    await expect(page.locator('#cl-modal-slot [data-cl-kb-role="search"]')).toBeVisible();
    const uiDialogLoadsAfterKb = requestedUrls.filter((u) =>
      /\/chunks\/ui-dialogs\.js/.test(u)
    ).length;
    expect(uiDialogLoadsAfterKb).toBe(1);
    await page.keyboard.press('Escape');
    await expect(page.locator('#cl-modal-slot dialog.codelab-dialog')).toHaveCount(0);

    // 4. ensureSqlPack fetches dist/code-lab-sql.umd.js on demand and caches it
    const formattedSql = await page.evaluate(async () => {
      const pack = await (window as any).CodeLab.ensureSqlPack();
      return pack ? pack.formatSql('select id, name from users where active = true') : null;
    });
    expect(formattedSql).toContain('SELECT');
    expect(requestedUrls.filter((u) => /\/code-lab-sql\.umd\.js/.test(u)).length).toBe(1);

    // 5. CodeLab.extensions.cpp and CodeLab.extensions.python load on demand
    const extResults = await page.evaluate(async () => {
      const ide = (window as any).__codelabTest.ide;
      const cppExt = (window as any).CodeLab.extensions.cpp;
      const pyExt = (window as any).CodeLab.extensions.python;
      await cppExt(ide);
      await pyExt(ide);
      return {
        hasCpp: ide.enabledLanguages.has('cpp'),
        hasPython: ide.enabledLanguages.has('py') || ide.enabledLanguages.has('python')
      };
    });
    expect(extResults.hasCpp).toBe(true);
    expect(extResults.hasPython).toBe(true);
    expect(requestedUrls.filter((u) => /\/extensions\/cpp\.js/.test(u)).length).toBe(1);
    expect(requestedUrls.filter((u) => /\/extensions\/python\.js/.test(u)).length).toBe(1);

    expect(pageErrors).toEqual([]);
  });

  test('openSettings and showKeyboardShortcutsReference fall back gracefully when ui-dialogs chunk is unreachable', async ({
    page
  }) => {
    const pageErrors: string[] = [];
    page.on('pageerror', (err) => pageErrors.push(err.message));

    await page.route('**/chunks/ui-dialogs.js*', (route) => route.abort());

    await page.goto('/tests/browser/fixtures/');
    await expect(page.locator('.codelab-workbench')).toBeVisible();

    // openSettings falls back to opening .codelab/settings.json
    await page.evaluate(() => (window as any).__codelabTest.ide.openSettings());
    await expect
      .poll(() => page.evaluate(() => (window as any).__codelabTest.ide.activeTab))
      .toBe('.codelab/settings.json');

    // showKeyboardShortcutsReference falls back to plain modal dialog
    await page.evaluate(() => (window as any).__codelabTest.ide.showKeyboardShortcutsReference());
    await expect(page.locator('#cl-modal-slot dialog.codelab-dialog')).toBeVisible();
    await expect(page.locator('#cl-modal-slot .cl-ui-muted-note')).toContainText(
      'Keybinding service is unavailable in standalone mode.'
    );

    expect(pageErrors).toEqual([]);
  });

  test('diff-editor and xterm-runtime chunks load on demand and inject deduplicated xterm styles', async ({
    page
  }) => {
    const pageErrors: string[] = [];
    page.on('pageerror', (err) => pageErrors.push(err.message));

    const requestedUrls: string[] = [];
    page.on('request', (req) => {
      requestedUrls.push(req.url());
    });

    await page.goto('/tests/browser/fixtures/');
    await expect(page.locator('.codelab-workbench')).toBeVisible();

    expect(requestedUrls.some((u) => /\/chunks\/diff-editor\.js/.test(u))).toBe(false);

    // Trigger compareFiles -> fetches dist/chunks/diff-editor.js on demand
    await page.evaluate(() => {
      const ide = (window as any).__codelabTest.ide;
      ide.setFile('left.js', 'const a = 1;\n');
      ide.setFile('right.js', 'const a = 2;\n');
      ide.compareFiles('left.js', 'right.js');
    });
    await expect(page.locator('#cl-inline-diff-container')).toBeVisible();
    expect(requestedUrls.filter((u) => /\/chunks\/diff-editor\.js/.test(u)).length).toBe(1);

    // Activate terminal -> fetches dist/chunks/xterm-runtime.js and injects deduplicated #codelab-xterm-styles
    await page.evaluate(() => {
      const ide = (window as any).__codelabTest.ide;
      ide.switchDrawerTab('terminal');
    });
    await expect
      .poll(() => requestedUrls.filter((u) => /\/chunks\/xterm-runtime\.js/.test(u)).length)
      .toBe(1);
    await expect(page.locator('style#codelab-xterm-styles')).toHaveCount(1);
    await expect(page.locator('.codelab-terminal--xterm .xterm')).toBeVisible();

    // Calling ensureXtermStylesInjected again must remain deduplicated
    const styleCount = await page.evaluate(() => {
      (window as any).CodeLabWorkbenchComponents.ensureXtermStylesInjected();
      return document.querySelectorAll('style#codelab-xterm-styles').length;
    });
    expect(styleCount).toBe(1);

    expect(pageErrors).toEqual([]);
  });

  test('terminal falls back cleanly to DOM terminal when xterm-runtime chunk is unreachable', async ({
    page
  }) => {
    const pageErrors: string[] = [];
    page.on('pageerror', (err) => pageErrors.push(err.message));

    await page.route('**/chunks/xterm-runtime.js*', (route) => route.abort());

    await page.goto('/tests/browser/fixtures/');
    await expect(page.locator('.codelab-workbench')).toBeVisible();

    await page.evaluate(() => {
      (window as any).__codelabTest.ide.switchDrawerTab('terminal');
    });

    await expect(page.locator('#cl-terminal-surface')).toBeVisible();
    await expect(page.locator('style#codelab-xterm-styles')).toHaveCount(0);
    expect(pageErrors).toEqual([]);
  });
});
