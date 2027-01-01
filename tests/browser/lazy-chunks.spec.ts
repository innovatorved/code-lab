import { test, expect } from '@playwright/test';

/**
 * Real-browser regression suite verifying on-demand lazy chunk loading
 * for Settings (`dist/chunks/settings-dialog.js`), Keybindings (`dist/chunks/keybindings-editor.js`),
 * SQL (`dist/code-lab-sql.umd.js`), C++ (`dist/extensions/cpp.js`), and Python (`dist/extensions/python.js`),
 * plus graceful offline fallbacks when a chunk fails to load.
 */

test.describe('Lazy-loaded optional feature chunks', () => {
  test.beforeEach(async ({ page }) => {
    // Keep tests self-contained without external Monaco CDN traffic
    await page.route('https://cdn.jsdelivr.net/**', (route) => route.abort());
  });

  test('initial workbench load defers optional chunks and loads settings-dialog, keybindings-editor, SQL, C++, and Python on demand', async ({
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

    // 1. Initial embed must NOT fetch any optional chunks or inject keybindings styles
    const isRequested = (pattern: RegExp) => requestedUrls.some((u) => pattern.test(u));
    expect(isRequested(/\/chunks\/settings-dialog\.js/)).toBe(false);
    expect(isRequested(/\/chunks\/keybindings-editor\.js/)).toBe(false);
    expect(isRequested(/\/code-lab-sql\.umd\.js/)).toBe(false);
    expect(isRequested(/\/chunks\/sql-studio\.js/)).toBe(false);
    expect(isRequested(/\/extensions\/cpp\.js/)).toBe(false);
    expect(isRequested(/\/extensions\/python\.js/)).toBe(false);
    await expect(page.locator('style#codelab-ui-keybindings-styles')).toHaveCount(0);

    // 2. Opening Settings fetches ONLY dist/chunks/settings-dialog.js on demand
    await page.evaluate(() => (window as any).__codelabTest.ide.openSettings());
    await expect(page.locator('#cl-settings-host [data-role="settings-search"]')).toBeVisible();
    expect(requestedUrls.filter((u) => /\/chunks\/settings-dialog\.js/.test(u)).length).toBe(1);
    expect(requestedUrls.filter((u) => /\/chunks\/keybindings-editor\.js/.test(u)).length).toBe(0);
    await expect(page.locator('style#codelab-ui-settings-styles')).toHaveCount(1);
    await expect(page.locator('style#codelab-ui-keybindings-styles')).toHaveCount(0);

    // 3. Opening Keyboard Shortcuts fetches ONLY dist/chunks/keybindings-editor.js and injects styles once
    await page.evaluate(() => (window as any).__codelabTest.ide.showKeyboardShortcutsReference());
    await expect(page.locator('#cl-modal-slot [data-cl-kb-role="search"]')).toBeVisible();
    expect(requestedUrls.filter((u) => /\/chunks\/settings-dialog\.js/.test(u)).length).toBe(1);
    expect(requestedUrls.filter((u) => /\/chunks\/keybindings-editor\.js/.test(u)).length).toBe(1);
    await expect(page.locator('style#codelab-ui-keybindings-styles')).toHaveCount(1);
    await page.keyboard.press('Escape');
    await expect(page.locator('#cl-modal-slot dialog.codelab-dialog')).toHaveCount(0);

    // Reopening Keyboard Shortcuts reuses the cached chunk and keeps a single style element
    await page.evaluate(() => (window as any).__codelabTest.ide.showKeyboardShortcutsReference());
    await expect(page.locator('#cl-modal-slot [data-cl-kb-role="search"]')).toBeVisible();
    expect(requestedUrls.filter((u) => /\/chunks\/keybindings-editor\.js/.test(u)).length).toBe(1);
    await expect(page.locator('style#codelab-ui-keybindings-styles')).toHaveCount(1);
    await page.keyboard.press('Escape');
    await expect(page.locator('#cl-modal-slot dialog.codelab-dialog')).toHaveCount(0);

    // 4. ensureSqlPack fetches dist/code-lab-sql.umd.js on demand without fetching sql-studio.js
    const formattedSql = await page.evaluate(async () => {
      const pack = await (window as any).CodeLab.ensureSqlPack();
      return pack ? pack.formatSql('select id, name from users where active = true') : null;
    });
    expect(formattedSql).toContain('SELECT');
    expect(requestedUrls.filter((u) => /\/code-lab-sql\.umd\.js/.test(u)).length).toBe(1);
    expect(requestedUrls.filter((u) => /\/chunks\/sql-studio\.js/.test(u)).length).toBe(0);

    // 4b. ensureSqlStudioPack fetches dist/chunks/sql-studio.js on demand and caches it
    const studioLoaded = await page.evaluate(async () => {
      const studio = await (window as any).CodeLab.ensureSqlStudioPack();
      return Boolean(studio && typeof studio.renderSqlSchemaTreeHtml === 'function');
    });
    expect(studioLoaded).toBe(true);
    expect(requestedUrls.filter((u) => /\/chunks\/sql-studio\.js/.test(u)).length).toBe(1);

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

  test('openSettings and showKeyboardShortcutsReference fall back gracefully when dialog chunks are unreachable', async ({
    page
  }) => {
    const pageErrors: string[] = [];
    page.on('pageerror', (err) => pageErrors.push(err.message));

    await page.route('**/chunks/settings-dialog.js*', (route) => route.abort());
    await page.route('**/chunks/keybindings-editor.js*', (route) => route.abort());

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

  test('JS-only mount with deferred python and cpp extensions injects zero extension scripts, lints once at boot, and activates on file/shell triggers', async ({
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

    const bootStats = await page.evaluate(async () => {
      const w = window as any;
      w.__codelabTest.unmount();

      let lintCalls = 0;
      const proto = w.CodeLab.CodeLabWorkbench.prototype;
      const origLint = proto._lintAllWorkspaceFiles;
      proto._lintAllWorkspaceFiles = function (...args: unknown[]) {
        lintCalls++;
        return origLint.apply(this, args);
      };

      const progressEvents: string[] = [];
      const exts = w.CodeLab.extensions;
      try {
        w.__codelabTest.mount({
          labId: 'js-only-deferred-test',
          files: {
            'README.md': '# JS Workspace\n',
            'demo.js': 'console.log("hello");\n'
          },
          entry: 'demo.js',
          extensions: [
            exts.typescript,
            exts.python({ onProgress: () => progressEvents.push('py') }),
            exts.cpp({ onProgress: () => progressEvents.push('cpp') })
          ]
        });
      } finally {
        proto._lintAllWorkspaceFiles = origLint;
      }

      // Wait briefly to confirm no delayed post-boot chunk loads or lint passes occur
      await new Promise((r) => setTimeout(r, 250));
      return {
        lintCalls,
        cppScriptTags: document.querySelectorAll('script[data-codelab-ext-cpp]').length,
        pyScriptTags: document.querySelectorAll('script[data-codelab-ext-python]').length,
        hasDeferredPy: w.__codelabTest.ide._deferredLanguageExtensions.has('py'),
        hasDeferredCpp: w.__codelabTest.ide._deferredLanguageExtensions.has('cpp')
      };
    });

    expect(bootStats.cppScriptTags).toBe(0);
    expect(bootStats.pyScriptTags).toBe(0);
    expect(bootStats.hasDeferredPy).toBe(true);
    expect(bootStats.hasDeferredCpp).toBe(true);
    expect(bootStats.lintCalls).toBe(1);
    expect(requestedUrls.filter((u) => /\/extensions\/cpp\.js/.test(u)).length).toBe(0);
    expect(requestedUrls.filter((u) => /\/extensions\/python\.js/.test(u)).length).toBe(0);

    // Creating/opening a .py file activates ONLY Python on demand
    await page.evaluate(() => {
      (window as any).__codelabTest.ide.createFile('main.py', 'print("hello from python")\n');
    });
    await expect
      .poll(() =>
        page.evaluate(() => {
          const ide = (window as any).__codelabTest.ide;
          return Boolean(
            ide.enabledLanguages.has('py') && typeof ide.pythonCompiler === 'function'
          );
        })
      )
      .toBe(true);
    expect(requestedUrls.filter((u) => /\/extensions\/python\.js/.test(u)).length).toBe(1);
    expect(requestedUrls.filter((u) => /\/extensions\/cpp\.js/.test(u)).length).toBe(0);

    // Running clang++ in the POSIX shell activates C++ on demand (even without opening a .cpp tab)
    await page.evaluate(async () => {
      const ide = (window as any).__codelabTest.ide;
      ide.shell.vfs.writeFileSync('/workspace/main.cpp', 'int main() { return 0; }\n');
      await ide.shell.execute('clang++ main.cpp');
    });
    await expect
      .poll(() =>
        page.evaluate(() => {
          const ide = (window as any).__codelabTest.ide;
          return Boolean(ide.enabledLanguages.has('cpp') && typeof ide.cppCompiler === 'function');
        })
      )
      .toBe(true);
    expect(requestedUrls.filter((u) => /\/extensions\/cpp\.js/.test(u)).length).toBe(1);
    expect(requestedUrls.filter((u) => /\/extensions\/python\.js/.test(u)).length).toBe(1);

    expect(pageErrors).toEqual([]);
  });

  test('Python-initialized mount loads only extensions/python.js and keeps extensions/cpp.js deferred', async ({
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

    await page.evaluate(() => {
      const w = window as any;
      w.__codelabTest.unmount();
      const exts = w.CodeLab.extensions;
      w.__codelabTest.mount({
        labId: 'python-only-mount-test',
        language: 'py',
        entry: 'main.py',
        files: {
          'README.md': '# Python Demo\n',
          'main.py': 'print("ready")\n'
        },
        extensions: [exts.typescript, exts.python({}), exts.cpp({})]
      });
    });

    await expect
      .poll(() =>
        page.evaluate(() => {
          const ide = (window as any).__codelabTest.ide;
          return Boolean(
            ide.enabledLanguages.has('py') && typeof ide.pythonCompiler === 'function'
          );
        })
      )
      .toBe(true);

    expect(requestedUrls.filter((u) => /\/extensions\/python\.js/.test(u)).length).toBe(1);
    expect(requestedUrls.filter((u) => /\/extensions\/cpp\.js/.test(u)).length).toBe(0);
    expect(requestedUrls.filter((u) => /\/chunks\/python-runtime\.js/.test(u)).length).toBe(0);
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
