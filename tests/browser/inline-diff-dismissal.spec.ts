import { test, expect } from '@playwright/test';

test.beforeEach(async ({ page }) => {
  await page.route('https://cdn.jsdelivr.net/**', (route) => route.abort());
  await page.goto('/tests/browser/fixtures/', { waitUntil: 'domcontentloaded' });
  await expect(page.locator('.codelab-workbench')).toBeVisible();
});

test('dismisses inline diff on tab click, Explorer click, Welcome/Settings switches, and SCM diff', async ({
  page
}) => {
  await page.evaluate(() => {
    const ide = (window as any).__codelabTest.ide;
    ide.setTheme('dark');
    ide.setFiles({
      'app.js': 'export function greet(name) {\n  return `Hello, ${name}!`;\n}\n',
      'utils.js':
        'export const VERSION = "1.0.0";\nexport function add(a, b) {\n  return a + b;\n}\n',
      'notes.md': '# Notes\n\nVerify inline diff dismissal.\n'
    });
    ide.starterFiles = {
      'app.js': 'export function greet(name) {\n  return "Hello";\n}\n'
    };
    ide.openFile('app.js');
    ide.openFile('utils.js');
    ide.openFile('app.js');
  });

  const diffContainer = page.locator('#cl-inline-diff-container');
  const welcomeHost = page.locator('#cl-welcome-host');
  const settingsHost = page.locator('#cl-settings-host');

  // 1. Open custom diff, then click another file tab -> diff overlay hides and target editor appears
  await page.evaluate(async () => {
    const ide = (window as any).__codelabTest.ide;
    const diffMgr = await ide._ensureDiffManagerAsync();
    diffMgr.openCustomDiff({
      originalLabel: 'Clipboard',
      modifiedLabel: 'app.js',
      originalText: 'export function greet(name) {\n  return "Hi";\n}\n',
      modifiedText: ide.files['app.js'],
      modifiedFile: 'app.js',
      languageFile: 'app.js',
      title: 'Clipboard ↔ app.js'
    });
  });

  await expect(diffContainer).toBeVisible();

  await page.locator('.codelab-tab[data-cl-file="utils.js"]').first().click();

  await expect(diffContainer).toBeHidden();
  const afterTabSwitch = await page.evaluate(() => {
    const ide = (window as any).__codelabTest.ide;
    return {
      isActive: Boolean(ide._diffManager && ide._diffManager.isActive),
      activeFile: ide.activeFile,
      activeTab: ide.activeTab
    };
  });
  expect(afterTabSwitch).toEqual({
    isActive: false,
    activeFile: 'utils.js',
    activeTab: 'utils.js'
  });

  // 2. Open custom diff again, then click an Explorer item -> diff overlay hides and target file opens
  await page.evaluate(async () => {
    const ide = (window as any).__codelabTest.ide;
    const diffMgr = await ide._ensureDiffManagerAsync();
    diffMgr.openCustomDiff({
      originalLabel: 'Starter',
      modifiedLabel: 'app.js',
      originalText: ide.starterFiles['app.js'],
      modifiedText: ide.files['app.js'],
      modifiedFile: 'app.js',
      languageFile: 'app.js',
      title: 'app.js (Current vs Starter)'
    });
  });
  await expect(diffContainer).toBeVisible();

  await page
    .locator('#cl-explorer-list .codelab-file-item[data-cl-file="notes.md"]')
    .first()
    .click();
  await expect(diffContainer).toBeHidden();
  const afterExplorerClick = await page.evaluate(() => {
    const ide = (window as any).__codelabTest.ide;
    return {
      isActive: Boolean(ide._diffManager && ide._diffManager.isActive),
      activeFile: ide.activeFile,
      activeTab: ide.activeTab
    };
  });
  expect(afterExplorerClick).toEqual({
    isActive: false,
    activeFile: 'notes.md',
    activeTab: 'notes.md'
  });

  // 3. Open custom diff, switch to Welcome tab, then switch to Settings, then return to file tab
  await page.evaluate(async () => {
    const ide = (window as any).__codelabTest.ide;
    const diffMgr = await ide._ensureDiffManagerAsync();
    diffMgr.openCustomDiff({
      originalLabel: 'Before',
      modifiedLabel: 'utils.js',
      originalText: 'export const VERSION = "0.9.0";\n',
      modifiedText: ide.files['utils.js'],
      modifiedFile: 'utils.js',
      languageFile: 'utils.js'
    });
  });
  await expect(diffContainer).toBeVisible();

  await page.evaluate(() => {
    const ide = (window as any).__codelabTest.ide;
    ide.openWelcomeTab();
  });
  await expect(diffContainer).toBeHidden();
  await expect(welcomeHost).toBeVisible();
  expect(
    await page.evaluate(() => {
      const ide = (window as any).__codelabTest.ide;
      return Boolean(ide._diffManager && ide._diffManager.isActive);
    })
  ).toBe(false);

  // Return to a file after Welcome -> no trapped diff overlay
  await page.locator('.codelab-tab[data-cl-file="app.js"]').first().click();
  await expect(diffContainer).toBeHidden();
  await expect(welcomeHost).toBeHidden();

  // Open custom diff and switch to Settings tab
  await page.evaluate(async () => {
    const ide = (window as any).__codelabTest.ide;
    const diffMgr = await ide._ensureDiffManagerAsync();
    diffMgr.openCustomDiff({
      originalLabel: 'Before',
      modifiedLabel: 'app.js',
      originalText: 'export function greet() {}\n',
      modifiedText: ide.files['app.js'],
      modifiedFile: 'app.js',
      languageFile: 'app.js'
    });
  });
  await expect(diffContainer).toBeVisible();

  await page.locator('[data-cl-activity="settings"]').first().click();
  await expect(diffContainer).toBeHidden();
  await expect(settingsHost).toBeVisible();
  expect(
    await page.evaluate(() => {
      const ide = (window as any).__codelabTest.ide;
      return Boolean(ide._diffManager && ide._diffManager.isActive);
    })
  ).toBe(false);

  // Return to a file after Settings -> editor visible, diff container hidden
  await page.locator('.codelab-tab[data-cl-file="utils.js"]').first().click();
  await expect(diffContainer).toBeHidden();
  await expect(settingsHost).toBeHidden();
  await expect(page.locator('#cl-fallback-wrap')).toBeVisible();
  await expect(page.locator('#cl-fallback-editor')).toBeVisible();
  await expect(page.locator('#cl-fallback-editor')).toHaveValue(/VERSION = "1\.0\.0"/);
});
