import { test, expect } from '@playwright/test';

test.beforeEach(async ({ page }) => {
  await page.route('https://cdn.jsdelivr.net/**', (route) => route.abort());
  await page.goto('/tests/browser/fixtures/');
  await page.evaluate(() => {
    const t = (window as any).__codelabTest;
    t.unmount();
    t.mount({
      labId: 'explorer-tree-e2e',
      files: {
        'src/app.js': 'console.log("app");\n',
        'src/utils/math.js': 'export const add = (a, b) => a + b;\n',
        'dest/keep.js': 'export const keep = true;\n',
        'alpha.js': 'export const alpha = 1;\n',
        'beta.js': 'export const beta = 2;\n'
      }
    });
  });
  await expect(page.locator('#cl-explorer-list')).toHaveAttribute('aria-multiselectable', 'true');
});

test('Explorer supports multi-select, cut dimming, copy/paste, root context menu, and batch delete', async ({
  page
}) => {
  const explorer = page.locator('#cl-explorer-list');
  const alphaRow = explorer.locator('.codelab-file-item[data-cl-file="alpha.js"]');
  const betaRow = explorer.locator('.codelab-file-item[data-cl-file="beta.js"]');

  // Multi-select alpha.js and beta.js with Ctrl+Click
  await alphaRow.click();
  await betaRow.click({ modifiers: ['Control'] });
  await expect(alphaRow).toHaveAttribute('aria-selected', 'true');
  await expect(betaRow).toHaveAttribute('aria-selected', 'true');
  await expect(alphaRow).toHaveClass(/is-selected/);
  await expect(betaRow).toHaveClass(/is-selected/);

  // Right-click multi-selection shows batch menu with Compare Selected & Delete 2 Items
  await betaRow.click({ button: 'right' });
  const menu = page.locator('.codelab-context-menu');
  await expect(menu).toBeVisible();
  await expect(menu.locator('[data-ctx-action="explorer-compare-selected"]')).toBeVisible();
  await expect(menu.locator('[data-ctx-action="explorer-delete-selected"]')).toContainText(
    'Delete 2 Items'
  );

  // Cut both files via context menu -> both rows dim visually
  await menu.locator('[data-ctx-action="explorer-cut"]').click();
  await expect(alphaRow).toHaveClass(/is-cut/);
  await expect(betaRow).toHaveClass(/is-cut/);

  // Paste into dest folder via folder context menu
  const destRow = explorer.locator('.codelab-folder-item[data-cl-folder="dest"]');
  await destRow.click({ button: 'right' });
  await expect(menu.locator('[data-ctx-action="explorer-paste"]')).toBeEnabled();
  await menu.locator('[data-ctx-action="explorer-paste"]').click();

  await expect(explorer.locator('.codelab-file-item[data-cl-file="dest/alpha.js"]')).toBeVisible();
  await expect(explorer.locator('.codelab-file-item[data-cl-file="dest/beta.js"]')).toBeVisible();
  await expect(alphaRow).toHaveCount(0);

  // Right-click empty Explorer space opens root menu with New File, New Folder, Paste
  const box = await explorer.boundingBox();
  expect(box).not.toBeNull();
  if (box) {
    await page.mouse.click(box.x + box.width / 2, box.y + box.height - 12, { button: 'right' });
  }
  await expect(menu).toBeVisible();
  await expect(menu.locator('[data-ctx-action="new-file-in-folder"]')).toBeVisible();
  await expect(menu.locator('[data-ctx-action="new-subfolder"]')).toBeVisible();
  await expect(menu.locator('[data-ctx-action="explorer-paste"]')).toBeVisible();
  await page.keyboard.press('Escape');

  // Batch delete via Delete key opens one confirmation dialog
  const destAlpha = explorer.locator('.codelab-file-item[data-cl-file="dest/alpha.js"]');
  const destBeta = explorer.locator('.codelab-file-item[data-cl-file="dest/beta.js"]');
  await destAlpha.click();
  await destBeta.click({ modifiers: ['Control'] });
  await page.keyboard.press('Delete');

  const modal = page.locator('#delete-confirm-modal');
  await expect(modal).toBeVisible();
  await expect(modal.locator('#cl-delete-modal-title')).toContainText('Delete 2 Items?');
  await modal.locator('[data-cl-action="confirm-delete"]').click();
  await expect(destAlpha).toHaveCount(0);
  await expect(destBeta).toHaveCount(0);
});

test('Explorer supports W3C ARIA Tree View keyboard navigation and focus preservation', async ({
  page
}) => {
  const explorer = page.locator('#cl-explorer-list');
  const destToggle = explorer.locator(
    '.codelab-folder-item[data-cl-folder="dest"] .codelab-folder-toggle'
  );
  const srcToggle = explorer.locator(
    '.codelab-folder-item[data-cl-folder="src"] .codelab-folder-toggle'
  );

  await destToggle.focus();
  await expect(destToggle).toBeFocused();

  // ArrowLeft collapses expanded dest folder and preserves focus on dest toggle
  await page.keyboard.press('ArrowLeft');
  await expect(destToggle).toHaveAttribute('aria-expanded', 'false');
  await expect(destToggle).toBeFocused();

  // ArrowRight expands dest folder and preserves focus
  await page.keyboard.press('ArrowRight');
  await expect(destToggle).toHaveAttribute('aria-expanded', 'true');
  await expect(destToggle).toBeFocused();

  // ArrowRight on expanded folder moves focus to first child (dest/keep.js)
  await page.keyboard.press('ArrowRight');
  const destKeep = explorer.locator('.codelab-file-item[data-cl-file="dest/keep.js"]');
  await expect(destKeep).toBeFocused();

  // ArrowDown moves to src folder
  await page.keyboard.press('ArrowDown');
  await expect(srcToggle).toBeFocused();

  // End jumps to last visible row (beta.js), Home jumps to first visible row (dest)
  await page.keyboard.press('End');
  await expect(explorer.locator('.codelab-file-item[data-cl-file="beta.js"]')).toBeFocused();
  await page.keyboard.press('Home');
  await expect(destToggle).toBeFocused();
});
