import { expect, test } from '@playwright/test';

test.describe('Inline Diff Focus Lifecycle (WCAG 2.2 SC 2.4.3 Focus Order)', () => {
  test.use({ serviceWorkers: 'block' });

  test.beforeEach(async ({ page }) => {
    await page.route('https://cdn.jsdelivr.net/**', (route) => route.abort());
  });

  test('openInlineDiff preserves focus on Starter/Solution toggles and restores focus on Close & Escape', async ({
    page
  }) => {
    await page.setViewportSize({ width: 1280, height: 840 });
    await page.goto('/tests/browser/fixtures/');
    await expect(page.locator('.codelab-workbench')).toBeVisible();

    // Mount with a lightweight Monaco diff API mock and starter/solution snapshots so openInlineDiff mounts inline
    await page.evaluate(() => {
      (window as any).__codelabTest.unmount();
      (window as any).monaco = {
        editor: {
          create: (slot: HTMLElement) => {
            slot.innerHTML =
              '<div class="mock-monaco-editor" tabindex="0" style="padding:12px;color:#d4d4d8;">Mock Editor</div>';
            return {
              getValue: () => 'console.log("current");\n',
              setValue: () => {},
              setModel: () => {},
              getModel: () => null,
              focus: () => {
                (slot.querySelector('.mock-monaco-editor') as HTMLElement | null)?.focus();
              },
              layout: () => {},
              updateOptions: () => {},
              onDidChangeModelContent: () => ({ dispose: () => {} }),
              onDidChangeCursorPosition: () => ({ dispose: () => {} }),
              dispose: () => {}
            };
          },
          createDiffEditor: (slot: HTMLElement) => {
            slot.innerHTML =
              '<div class="mock-monaco-diff" style="padding:16px;color:#d4d4d8;font-family:monospace;">Mock Monaco Diff Editor (Current vs Reference)</div>';
            return {
              setModel: () => {},
              updateOptions: () => {},
              dispose: () => {}
            };
          },
          createModel: (value: string) => ({
            getValue: () => value,
            setValue: () => {},
            onDidChangeContent: () => ({ dispose: () => {} }),
            dispose: () => {}
          }),
          setTheme: () => {}
        }
      };
      (window as any).__codelabTest.mount({
        theme: 'dark',
        files: { 'index.js': '// current version\nconsole.log("current");\n' },
        starterFiles: { 'index.js': '// starter version\nconsole.log("starter");\n' },
        solutionFiles: { 'index.js': '// solution version\nconsole.log("solution");\n' }
      });
    });

    await expect(page.locator('.codelab-workbench')).toBeVisible();

    // Focus a visible workbench trigger button before opening inline diff
    const triggerBtn = page.locator('#cl-app-menu-btn');
    await triggerBtn.focus();
    expect(await page.evaluate(() => document.activeElement?.id)).toBe('cl-app-menu-btn');

    await page.evaluate(() => {
      (window as any).__codelabTest.ide.showDiffModal('index.js', 'solution');
    });

    const diffHost = page.locator('#cl-inline-diff-container');
    await expect(diffHost).toBeVisible();

    // Initial focus should move into the inline diff toolbar (first focusable button)
    const initialFocusInfo = await page.evaluate(() => ({
      activeId: document.activeElement?.id || '',
      insideDiff: Boolean(
        document.querySelector('#cl-inline-diff-container')?.contains(document.activeElement)
      )
    }));
    expect(initialFocusInfo.insideDiff).toBe(true);
    expect(initialFocusInfo.activeId).toBe('cl-diff-toggle-starter');

    // Activate #cl-diff-toggle-starter with keyboard Enter -> focus must remain on #cl-diff-toggle-starter
    await page.keyboard.press('Enter');
    const afterStarterToggle = await page.evaluate(() => {
      const el = document.activeElement as HTMLElement | null;
      return {
        id: el?.id || '',
        isActiveClass: Boolean(el?.classList.contains('active')),
        matchesFocusVisible: Boolean(el?.matches(':focus-visible'))
      };
    });
    expect(afterStarterToggle.id).toBe('cl-diff-toggle-starter');
    expect(afterStarterToggle.isActiveClass).toBe(true);
    expect(afterStarterToggle.matchesFocusVisible).toBe(true);

    // Tab to #cl-diff-toggle-solution and activate with Space -> focus must remain on #cl-diff-toggle-solution
    await page.keyboard.press('Tab');
    expect(await page.evaluate(() => document.activeElement?.id)).toBe('cl-diff-toggle-solution');
    await page.keyboard.press('Space');
    const afterSolutionToggle = await page.evaluate(() => {
      const el = document.activeElement as HTMLElement | null;
      return {
        id: el?.id || '',
        isActiveClass: Boolean(el?.classList.contains('active')),
        matchesFocusVisible: Boolean(el?.matches(':focus-visible'))
      };
    });
    expect(afterSolutionToggle.id).toBe('cl-diff-toggle-solution');
    expect(afterSolutionToggle.isActiveClass).toBe(true);
    expect(afterSolutionToggle.matchesFocusVisible).toBe(true);

    await page.screenshot({ path: '/tmp/inline-diff-toggle-focus.png' });

    // Close with Escape -> focus returns to #cl-app-menu-btn (not document.body)
    await page.keyboard.press('Escape');
    await expect(diffHost).toBeHidden();
    const afterEscape = await page.evaluate(() => ({
      id: document.activeElement?.id || '',
      isBody: document.activeElement === document.body
    }));
    expect(afterEscape.isBody).toBe(false);
    expect(afterEscape.id).toBe('cl-app-menu-btn');

    // Re-open and close via #cl-diff-close-btn -> focus returns to #cl-app-menu-btn
    await page.evaluate(() => {
      (window as any).__codelabTest.ide.showDiffModal('index.js', 'solution');
    });
    await expect(diffHost).toBeVisible();
    await page.locator('#cl-diff-close-btn').focus();
    await page.keyboard.press('Enter');
    await expect(diffHost).toBeHidden();
    expect(await page.evaluate(() => document.activeElement?.id)).toBe('cl-app-menu-btn');
  });

  test('SCM inline diff preserves focus on scm-toggle-diff-mode and handles Close, Escape, and detached-trigger fallback', async ({
    page
  }) => {
    await page.setViewportSize({ width: 1280, height: 840 });
    await page.goto('/tests/browser/fixtures/');
    await expect(page.locator('.codelab-workbench')).toBeVisible();

    await page.evaluate(() => {
      (window as any).__codelabTest.unmount();
      (window as any).monaco = {
        editor: {
          create: (slot: HTMLElement) => {
            slot.innerHTML =
              '<div class="mock-monaco-editor" tabindex="0" style="padding:12px;color:#d4d4d8;">Mock Editor</div>';
            return {
              getValue: () => '',
              setValue: () => {},
              setModel: () => {},
              getModel: () => null,
              focus: () => {
                (slot.querySelector('.mock-monaco-editor') as HTMLElement | null)?.focus();
              },
              layout: () => {},
              updateOptions: () => {},
              onDidChangeModelContent: () => ({ dispose: () => {} }),
              onDidChangeCursorPosition: () => ({ dispose: () => {} }),
              dispose: () => {}
            };
          },
          createDiffEditor: (slot: HTMLElement) => {
            slot.innerHTML =
              '<div class="mock-monaco-scm-diff" style="padding:16px;color:#d4d4d8;font-family:monospace;">Mock Monaco SCM Diff</div>';
            return {
              setModel: () => {},
              updateOptions: () => {},
              dispose: () => {}
            };
          },
          createModel: (value: string) => ({
            getValue: () => value,
            setValue: () => {},
            onDidChangeContent: () => ({ dispose: () => {} }),
            dispose: () => {}
          }),
          setTheme: () => {}
        }
      };
      (window as any).__codelabTest.mount({
        theme: 'dark',
        files: { 'app.js': 'const v = 1;\n' }
      });
      (window as any).__codelabTest.ide.openScmView();
    });

    await page.click('#cl-scm-init-btn');
    await expect(page.locator('#cl-scm-branch-select')).toBeVisible();

    await page.evaluate(() => {
      const ide = (window as any).__codelabTest.ide;
      ide.setFile('app.js', 'const v = 1;\n');
      ide.stageAllGitFiles();
      ide.commitGitChanges('init');
      ide.setFile('app.js', 'const v = 2;\nconsole.log(v);\n');
      ide.openScmView();
    });

    const scmFileBtn = page.locator('[data-cl-action="scm-open-file"]').first();
    await expect(scmFileBtn).toBeVisible();
    await scmFileBtn.focus();
    await page.keyboard.press('Enter');

    const diffHost = page.locator('#cl-inline-diff-container');
    await expect(diffHost).toBeVisible();

    // Initial focus should be inside the SCM diff header toolbar
    const insideHeader = await page.evaluate(() =>
      Boolean(document.querySelector('.codelab-scm-diff-header')?.contains(document.activeElement))
    );
    expect(insideHeader).toBe(true);

    // Focus [data-cl-action="scm-toggle-diff-mode"], activate via keyboard, and verify focus stays on toggle in Monaco mode
    const toggleBtn = diffHost.locator('[data-cl-action="scm-toggle-diff-mode"]');
    await expect(toggleBtn).toBeVisible();
    await toggleBtn.focus();
    await page.keyboard.press('Enter');
    expect(
      await page.evaluate(() => document.activeElement?.getAttribute('data-cl-action') || '')
    ).toBe('scm-toggle-diff-mode');

    // Re-render SCM inline diff while toggle button is focused (simulating full innerHTML overwrite in Monaco mode)
    await page.evaluate(() => {
      (window as any).__codelabTest.ide.openScmDiff('app.js');
    });
    expect(
      await page.evaluate(() => document.activeElement?.getAttribute('data-cl-action') || '')
    ).toBe('scm-toggle-diff-mode');

    // Force unified diff fallback path by making createDiffEditor unavailable on re-render while toggle is focused
    await page.evaluate(() => {
      const saved = (window as any).monaco.editor.createDiffEditor;
      (window as any).monaco.editor.createDiffEditor = undefined;
      try {
        (window as any).__codelabTest.ide.openScmDiff('app.js');
      } finally {
        (window as any).monaco.editor.createDiffEditor = saved;
      }
    });
    // In unified mode where toggle button is omitted, focus falls back to the first visible focusable control in the header (not document.body)
    const afterUnifiedFallback = await page.evaluate(() => ({
      isBody: document.activeElement === document.body,
      insideHeader: Boolean(
        document.querySelector('.codelab-scm-diff-header')?.contains(document.activeElement)
      )
    }));
    expect(afterUnifiedFallback.isBody).toBe(false);
    expect(afterUnifiedFallback.insideHeader).toBe(true);

    // Re-render in Monaco mode so toggle is back and take screenshot
    await page.evaluate(() => {
      (window as any).__codelabTest.ide.openScmDiff('app.js');
    });
    await diffHost.locator('[data-cl-action="scm-toggle-diff-mode"]').focus();
    await page.screenshot({ path: '/tmp/scm-diff-focus.png' });

    // Close via [data-cl-action="scm-close-diff"] -> focus returns to SCM trigger button
    const closeBtn = diffHost.locator('[data-cl-action="scm-close-diff"]');
    await closeBtn.focus();
    await page.keyboard.press('Enter');
    await expect(diffHost).toBeHidden();
    const afterCloseAction = await page.evaluate(() => ({
      action: document.activeElement?.getAttribute('data-cl-action') || '',
      isBody: document.activeElement === document.body
    }));
    expect(afterCloseAction.isBody).toBe(false);
    expect(afterCloseAction.action).toBe('scm-open-file');

    // Re-open from SCM trigger, then detach the original trigger by staging the file and press Escape
    await scmFileBtn.focus();
    await page.keyboard.press('Enter');
    await expect(diffHost).toBeVisible();

    await page.evaluate(() => {
      const ide = (window as any).__codelabTest.ide;
      ide.stageGitFile('app.js');
      ide.openScmView();
    });

    await page.keyboard.press('Escape');
    await expect(diffHost).toBeHidden();

    // Focus must fall back inside the workbench (never document.body)
    const afterDetachedEscape = await page.evaluate(() => ({
      isBody: document.activeElement === document.body,
      insideWorkbench: Boolean(
        document.querySelector('.codelab-workbench')?.contains(document.activeElement)
      )
    }));
    expect(afterDetachedEscape.isBody).toBe(false);
    expect(afterDetachedEscape.insideWorkbench).toBe(true);
  });
});
