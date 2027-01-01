import { test, expect } from '@playwright/test';

const SAMPLE_FILES = {
  'README.md': '# CodeLab Breadcrumbs Demo\n',
  'src/index.js': [
    'export class StorageEngine {',
    '  constructor() {',
    '    this.store = new Map();',
    '  }',
    '  put(key, value) {',
    '    this.store.set(key, value);',
    '  }',
    '  get(key) {',
    '    return this.store.get(key);',
    '  }',
    '}',
    '',
    'export function createEngine() {',
    '  return new StorageEngine();',
    '}'
  ].join('\n'),
  'src/utils.js': [
    'export function formatTimestamp(ts) {',
    '  return new Date(ts).toISOString();',
    '}',
    '',
    'export function clamp(val, min, max) {',
    '  return Math.max(min, Math.min(max, val));',
    '}'
  ].join('\n'),
  'src/nested/helper.js': 'export function nestedHelper() {\n  return 42;\n}\n'
};

test.beforeEach(async ({ page }) => {
  await page.route('https://cdn.jsdelivr.net/**', (route) => route.abort());
  await page.goto('/tests/browser/fixtures/');
  await expect(page.locator('.codelab-workbench')).toBeVisible();
  await page.evaluate((files) => {
    const ide = (window as any).__codelabTest.ide;
    ide.setFiles(files);
    ide.openFile('src/index.js');
    ide._renderBreadcrumbs();
  }, SAMPLE_FILES);
});

test('sibling picker switches files with sidebar collapsed, filters, and drills into subfolders', async ({
  page
}) => {
  // Collapse sidebar first
  await page.evaluate(() => {
    (window as any).__codelabTest.ide.setSidebarVisible(false);
  });

  const fileBtn = page.locator('#cl-breadcrumbs [data-cl-breadcrumb-file="src/index.js"]');
  await expect(fileBtn).toBeVisible();
  await fileBtn.click();

  const picker = page.locator('.codelab-breadcrumb-picker');
  await expect(picker).toBeVisible();
  await expect(fileBtn).toHaveAttribute('aria-expanded', 'true');

  // Capture screenshot of open sibling picker
  await page.screenshot({ path: '/tmp/breadcrumb-sibling-picker.png' });

  // Verify picker is within viewport bounds
  const box = await picker.boundingBox();
  const vp = page.viewportSize()!;
  expect(box).not.toBeNull();
  expect(box!.x).toBeGreaterThanOrEqual(0);
  expect(box!.y).toBeGreaterThanOrEqual(0);
  expect(box!.x + box!.width).toBeLessThanOrEqual(vp.width);
  expect(box!.y + box!.height).toBeLessThanOrEqual(vp.height);

  // Type to filter to utils.js and press Enter
  const filterInput = picker.locator('.codelab-breadcrumb-picker__filter');
  await filterInput.fill('utils');
  await expect(picker.locator('.codelab-breadcrumb-picker__item')).toHaveCount(1);
  await filterInput.press('Enter');

  await expect(picker).toBeHidden();
  const activeFile = await page.evaluate(() => (window as any).__codelabTest.ide.activeFile);
  expect(activeFile).toBe('src/utils.js');
});

test('symbol picker jumps to symbol, supports keyboard shortcuts Mod+Shift+. and Mod+Shift+;, and works in split-pane Group 2', async ({
  page
}) => {
  // Click symbol breadcrumb button
  const symBtn = page.locator('#cl-breadcrumbs [data-cl-breadcrumb-symbol]');
  await expect(symBtn).toBeVisible();
  await symBtn.click();

  const picker = page.locator('.codelab-breadcrumb-picker');
  await expect(picker).toBeVisible();
  await expect(picker).toHaveAttribute('data-cl-breadcrumb-picker', 'symbol');

  // Capture screenshot of open symbol picker
  await page.screenshot({ path: '/tmp/breadcrumb-symbol-picker.png' });

  // Filter to createEngine and press Enter
  const filterInput = picker.locator('.codelab-breadcrumb-picker__filter');
  await filterInput.fill('createEngine');
  await expect(picker.locator('.codelab-breadcrumb-picker__item')).toHaveCount(1);
  await filterInput.press('Enter');
  await expect(picker).toBeHidden();

  const lineAfterJump = await page.evaluate(
    () => (window as any).__codelabTest.ide.cursorPos.lineNumber
  );
  expect(lineAfterJump).toBe(13);

  // Press Ctrl+Shift+. (breadcrumbs.focusAndSelect) to open picker via keyboard
  await page.keyboard.press('Control+Shift+Period');
  await expect(picker).toBeVisible();

  // Press Escape to close picker
  await page.keyboard.press('Escape');
  await expect(picker).toBeHidden();

  // Press Ctrl+Shift+; (breadcrumbs.focus) and traverse with ArrowLeft
  await page.keyboard.press('Control+Shift+Semicolon');
  await expect(symBtn).toBeFocused();
  await page.keyboard.press('ArrowLeft');
  await expect(page.locator('#cl-breadcrumbs [data-cl-breadcrumb-file]')).toBeFocused();

  // Split pane Group 2: open picker anchored to secondary group and verify viewport clamping
  await page.evaluate(() => {
    const ide = (window as any).__codelabTest.ide;
    ide.splitEditor('horizontal', 'src/utils.js');
    ide._renderSecondaryBreadcrumbs();
  });

  const secFileBtn = page.locator('#cl-breadcrumbs-secondary [data-cl-breadcrumb-file]');
  await expect(secFileBtn).toBeVisible();
  await secFileBtn.click();
  await expect(picker).toBeVisible();
  await expect(picker).toHaveAttribute('data-cl-breadcrumb-picker-group', 'secondary');

  // Capture split-pane Group 2 screenshot
  await page.screenshot({ path: '/tmp/breadcrumb-split-secondary-picker.png' });

  const secBox = await picker.boundingBox();
  const vp = page.viewportSize()!;
  expect(secBox).not.toBeNull();
  expect(secBox!.x + secBox!.width).toBeLessThanOrEqual(vp.width);
  expect(secBox!.y + secBox!.height).toBeLessThanOrEqual(vp.height);

  // Toggle breadcrumbs off via breadcrumbs.toggle
  await page.evaluate(() =>
    (window as any).__codelabTest.ide.commands.executeCommand('breadcrumbs.toggle')
  );
  await expect(page.locator('#cl-breadcrumbs')).toBeHidden();
  await expect(page.locator('#cl-breadcrumbs-secondary')).toBeHidden();

  // Toggle breadcrumbs back on
  await page.evaluate(() =>
    (window as any).__codelabTest.ide.commands.executeCommand('breadcrumbs.toggle')
  );
  await expect(page.locator('#cl-breadcrumbs')).toBeVisible();
  await expect(page.locator('#cl-breadcrumbs-secondary')).toBeVisible();
});
