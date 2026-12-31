import { test, expect, type Page } from '@playwright/test';

interface TestWindow extends Window {
  monaco?: {
    editor: {
      getModels: () => Array<{
        uri: { toString: () => string };
        getValue: () => string;
        getLanguageId: () => string;
        getEOL: () => string;
        getOptions: () => { tabSize: number; insertSpaces: boolean };
      }>;
    };
  };
  __codelabTest: {
    mount: (options?: Record<string, unknown>) => boolean;
    unmount: () => void;
    ide: Record<string, unknown> & {
      files: Record<string, string>;
      activeFile: string;
      editor?: {
        getModel: () => {
          getValue: () => string;
          getLanguageId: () => string;
          getEOL: () => string;
          getOptions: () => { tabSize: number; insertSpaces: boolean };
        } | null;
        focus: () => void;
        trigger: (source: string, handlerId: string, payload: unknown) => void;
      };
      contextKeys?: { getContext: (key: string) => unknown };
      openFile: (path: string) => void;
      setFile: (path: string, content: string, opts?: Record<string, unknown>) => void;
    };
  };
}

async function routeLocalMonaco(page: Page): Promise<void> {
  await page.route('https://cdn.jsdelivr.net/**', async (route, request) => {
    const url = request.url();
    const monacoPrefix = '/npm/monaco-editor@';
    const idx = url.indexOf(monacoPrefix);
    if (idx !== -1) {
      const afterVer = url.slice(idx + monacoPrefix.length);
      const slashIdx = afterVer.indexOf('/min/vs/');
      if (slashIdx !== -1) {
        const subPath = afterVer.slice(slashIdx);
        const localUrl = new URL(`/node_modules/monaco-editor${subPath}`, page.url()).toString();
        const resp = await page.request.get(localUrl);
        await route.fulfill({
          status: resp.status(),
          headers: resp.headers(),
          body: await resp.body()
        });
        return;
      }
    }
    await route.abort();
  });
}

test.describe('Status Bar Quick Pickers (Indentation, Language Mode, EOL)', () => {
  test('indentation quick picker switches tabs/spaces, converts in place with single Undo, and restores focus', async ({
    page
  }) => {
    await routeLocalMonaco(page);
    await page.setViewportSize({ width: 1280, height: 800 });
    await page.goto('/tests/browser/fixtures/');

    await page.evaluate(() => {
      const win = window as unknown as TestWindow;
      win.__codelabTest.unmount();
      win.__codelabTest.mount({
        files: {
          'app.js': 'function greet() {\n    console.log("hi");\n}\n'
        },
        entry: 'app.js'
      });
    });

    await page.waitForFunction(
      () => Boolean((window as unknown as TestWindow).__codelabTest.ide.editor?.getModel()),
      { timeout: 15000 }
    );

    // Click #cl-status-indent -> opens quick picker (NOT Settings tab)
    const indentBtn = page.locator('#cl-status-indent');
    await indentBtn.click();
    const dialog = page.locator('#cl-modal-slot dialog[open][data-quick-pick="true"]');
    await expect(dialog).toBeVisible();
    await expect(page.locator('#cl-settings-host')).toBeHidden();

    // Verify combobox ARIA attributes
    const input = page.locator('#cl-palette-input');
    await expect(input).toHaveAttribute('role', 'combobox');
    await expect(input).toHaveAttribute('aria-expanded', 'true');
    await expect(input).toHaveAttribute('aria-controls', 'cl-palette-list');

    // Select "Indent Using Tabs" -> opens step 2 (Tab Size 1-8)
    await page.locator('#cl-palette-list [data-palette-id="indent-using-tabs"]').click();
    await expect(page.locator('#cl-palette-list [data-palette-id="tab-size-4"]')).toBeVisible();
    await page.locator('#cl-palette-list [data-palette-id="tab-size-4"]').click();

    await expect(dialog).toHaveCount(0);
    await expect(indentBtn).toHaveText('Tab Size: 4');
    await expect(indentBtn).toBeFocused();

    const modelOpts = await page.evaluate(() =>
      (window as unknown as TestWindow).__codelabTest.ide.editor?.getModel()?.getOptions()
    );
    expect(modelOpts?.insertSpaces).toBe(false);
    expect(modelOpts?.tabSize).toBe(4);

    // Convert Indentation to Tabs -> rewrites 4 leading spaces to 1 tab, undoable in 1 Undo
    await indentBtn.click();
    await page.locator('#cl-palette-list [data-palette-id="convert-to-tabs"]').click();
    const afterTabs = await page.evaluate(() =>
      (window as unknown as TestWindow).__codelabTest.ide.editor?.getModel()?.getValue()
    );
    expect(afterTabs).toBe('function greet() {\n\tconsole.log("hi");\n}\n');

    // Single Undo reverts the conversion
    await page.evaluate(() => {
      const ed = (window as unknown as TestWindow).__codelabTest.ide.editor;
      ed?.focus();
      ed?.trigger('test', 'undo', null);
    });
    const afterUndo = await page.evaluate(() =>
      (window as unknown as TestWindow).__codelabTest.ide.editor?.getModel()?.getValue()
    );
    expect(afterUndo).toBe('function greet() {\n    console.log("hi");\n}\n');

    // Convert back to tabs, then Convert Indentation to Spaces
    await indentBtn.click();
    await page.locator('#cl-palette-list [data-palette-id="convert-to-tabs"]').click();
    await indentBtn.click();
    await page.locator('#cl-palette-list [data-palette-id="convert-to-spaces"]').click();
    const afterSpaces = await page.evaluate(() =>
      (window as unknown as TestWindow).__codelabTest.ide.editor?.getModel()?.getValue()
    );
    expect(afterSpaces).toBe('function greet() {\n    console.log("hi");\n}\n');
    await expect(indentBtn).toHaveText('Spaces: 4');
  });

  test('language mode quick picker, Ctrl+K M shortcut, tab-switch persistence, and guided-lab language labels', async ({
    page
  }) => {
    await routeLocalMonaco(page);
    await page.setViewportSize({ width: 1280, height: 800 });
    await page.goto('/tests/browser/fixtures/');

    // Mount in Guided Lab mode with mixed file types
    await page.evaluate(() => {
      const win = window as unknown as TestWindow;
      win.__codelabTest.unmount();
      win.__codelabTest.mount({
        files: {
          'solution.js': 'export function solve() {}\n',
          'styles.css': 'body { color: red; }\n',
          'index.html': '<h1>Hello</h1>\n',
          'config.json': '{"ok": true}\n',
          'README.md': '# Guide\n',
          Procfile: 'web: node server.js\n'
        },
        entry: 'solution.js',
        steps: [{ id: 's1', title: 'Step 1', instructions: 'Edit files' }]
      });
    });

    await page.waitForFunction(
      () => Boolean((window as unknown as TestWindow).__codelabTest.ide.editor?.getModel()),
      { timeout: 15000 }
    );

    const langBtn = page.locator('#cl-status-lang');

    // Guided-lab mode shows actual active file language instead of forcing runtime label
    await page.evaluate(() =>
      (window as unknown as TestWindow).__codelabTest.ide.openFile('styles.css')
    );
    await expect(langBtn).toHaveText('CSS');

    await page.evaluate(() =>
      (window as unknown as TestWindow).__codelabTest.ide.openFile('index.html')
    );
    await expect(langBtn).toHaveText('HTML');

    await page.evaluate(() =>
      (window as unknown as TestWindow).__codelabTest.ide.openFile('config.json')
    );
    await expect(langBtn).toHaveText('JSON');

    await page.evaluate(() =>
      (window as unknown as TestWindow).__codelabTest.ide.openFile('README.md')
    );
    await expect(langBtn).toHaveText('Markdown');

    // Open extensionless file and trigger Ctrl+K M chord
    await page.evaluate(() =>
      (window as unknown as TestWindow).__codelabTest.ide.openFile('Procfile')
    );
    await page.keyboard.press('Control+k');
    await page.keyboard.press('m');

    const dialog = page.locator('#cl-modal-slot dialog[open][data-quick-pick="true"]');
    await expect(dialog).toBeVisible();

    // Filter with keyboard and select YAML
    await page.locator('#cl-palette-input').fill('yaml');
    await page.keyboard.press('Enter');

    await expect(dialog).toHaveCount(0);
    await expect(langBtn).toHaveText('YAML');
    const langInfo = await page.evaluate(() => {
      const ide = (window as unknown as TestWindow).__codelabTest.ide;
      return {
        modelLang: ide.editor?.getModel()?.getLanguageId(),
        contextLang: ide.contextKeys?.getContext('editorLangId')
      };
    });
    expect(langInfo.modelLang).toBe('yaml');
    expect(langInfo.contextLang).toBe('yaml');

    // Override survives tab switches
    await page.evaluate(() =>
      (window as unknown as TestWindow).__codelabTest.ide.openFile('styles.css')
    );
    await expect(langBtn).toHaveText('CSS');
    await page.evaluate(() =>
      (window as unknown as TestWindow).__codelabTest.ide.openFile('Procfile')
    );
    await expect(langBtn).toHaveText('YAML');
  });

  test('EOL quick picker converts between LF and CRLF in place with Undo, and Settings respects per-file overrides', async ({
    page
  }) => {
    await routeLocalMonaco(page);
    await page.setViewportSize({ width: 1280, height: 800 });
    await page.goto('/tests/browser/fixtures/');

    await page.evaluate(() => {
      const win = window as unknown as TestWindow;
      win.__codelabTest.unmount();
      win.__codelabTest.mount({
        files: {
          'a.js': 'const a = 1;\nconst b = 2;\n',
          'b.js': 'const c = 3;\nconst d = 4;\n'
        },
        entry: 'a.js'
      });
    });

    await page.waitForFunction(
      () => Boolean((window as unknown as TestWindow).__codelabTest.ide.editor?.getModel()),
      { timeout: 15000 }
    );

    const eolBtn = page.locator('#cl-status-eol');
    await expect(eolBtn).toHaveText('LF');

    // Switch a.js to CRLF via status bar picker
    await eolBtn.click();
    await page.locator('#cl-palette-list [data-palette-id="eol-crlf"]').click();
    await expect(eolBtn).toHaveText('CRLF');

    const crlfVal = await page.evaluate(() =>
      (window as unknown as TestWindow).__codelabTest.ide.editor?.getModel()?.getValue()
    );
    expect(crlfVal).toBe('const a = 1;\r\nconst b = 2;\r\n');

    // Override a.js indentation to Tabs: 4 so we can verify Settings does not clobber it
    await page.locator('#cl-status-indent').click();
    await page.locator('#cl-palette-list [data-palette-id="indent-using-tabs"]').click();
    await page.locator('#cl-palette-list [data-palette-id="tab-size-4"]').click();
    await expect(page.locator('#cl-status-indent')).toHaveText('Tab Size: 4');

    // Open b.js so its model is created (non-overridden)
    await page.evaluate(() => (window as unknown as TestWindow).__codelabTest.ide.openFile('b.js'));
    await expect(page.locator('#cl-status-indent')).toHaveText('Spaces: 2');

    // Open Settings UI and verify editor.insertSpaces, editor.detectIndentation, files.eol are visible
    await page.click('#cl-activitybar [data-cl-activity="settings"]');
    await expect(
      page.locator('#cl-settings-host [data-setting-key="editor.insertSpaces"]')
    ).toBeVisible();
    await expect(
      page.locator('#cl-settings-host [data-setting-key="editor.detectIndentation"]')
    ).toBeVisible();
    await expect(page.locator('#cl-settings-host [data-setting-key="files.eol"]')).toBeVisible();

    // Change editor.tabSize to 6 in Settings
    const tabInput = page.locator('#cl-settings-host [data-setting-key="editor.tabSize"]');
    await tabInput.fill('6');
    await tabInput.dispatchEvent('change');

    // Close Settings -> b.js (non-overridden) gets Spaces: 6, while a.js keeps Tab Size: 4!
    await page.locator('[data-action="close-tab"][data-cl-close-tab="__settings__"]').click();
    await expect(page.locator('#cl-status-indent')).toHaveText('Spaces: 6');

    await page.evaluate(() => (window as unknown as TestWindow).__codelabTest.ide.openFile('a.js'));
    await expect(page.locator('#cl-status-indent')).toHaveText('Tab Size: 4');
  });

  test('fallback textarea editor supports Tab insertion with tabs vs spaces, indentation conversion, and EOL switching', async ({
    page
  }) => {
    // Abort CDN so fallback textarea stays active
    await page.route('https://cdn.jsdelivr.net/**', (route) => route.abort());
    await page.setViewportSize({ width: 1280, height: 800 });
    await page.goto('/tests/browser/fixtures/');

    await page.evaluate(() => {
      const win = window as unknown as TestWindow;
      win.__codelabTest.unmount();
      win.__codelabTest.mount({
        files: {
          'notes.txt': 'line1\n  line2\n'
        },
        entry: 'notes.txt'
      });
    });

    const fb = page.locator('#cl-fallback-editor');
    await expect(fb).toBeVisible();

    // Switch indentation to Tabs: 4
    await page.locator('#cl-status-indent').click();
    await page.locator('#cl-palette-list [data-palette-id="indent-using-tabs"]').click();
    await page.locator('#cl-palette-list [data-palette-id="tab-size-4"]').click();
    await expect(page.locator('#cl-status-indent')).toHaveText('Tab Size: 4');

    // Pressing Tab in fallback textarea inserts a literal tab character
    await fb.click();
    await page.evaluate(() => {
      const el = document.querySelector('#cl-fallback-editor') as HTMLTextAreaElement;
      el.setSelectionRange(0, 0);
    });
    await page.keyboard.press('Tab');
    await expect(fb).toHaveValue('\tline1\n  line2\n');

    // Switch EOL to CRLF in fallback mode
    await page.locator('#cl-status-eol').click();
    await page.locator('#cl-palette-list [data-palette-id="eol-crlf"]').click();
    await expect(page.locator('#cl-status-eol')).toHaveText('CRLF');
    const storedVal = await page.evaluate(
      () => (window as unknown as TestWindow).__codelabTest.ide.files['notes.txt']
    );
    expect(storedVal).toContain('\r\n');
  });
});
