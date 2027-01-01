import { test, expect } from '@playwright/test';

const GUIDED_MULTI_LANG_OPTIONS = {
  labId: 'overlay-a11y-e2e',
  title: 'Overlay Focus & Menu A11y',
  mode: 'guided',
  lang: 'js',
  showLanguageSelector: true,
  persistState: false,
  files: {
    'index.js': 'console.log("hello");\n',
    'helper.js': 'export const add = (a, b) => a + b;\n'
  },
  steps: [
    {
      title: 'Step 1: Verify setup',
      description: 'Inspect the workspace and run the code.',
      file: 'index.js'
    }
  ]
};

test.beforeEach(async ({ page }) => {
  await page.route('https://cdn.jsdelivr.net/**', (route) => route.abort());
});

test('drawer overflow menu (#cl-drawer-overflow-menu) supports keyboard open, roving arrows, Escape, item activation, and valid ARIA', async ({
  page
}) => {
  await page.setViewportSize({ width: 1280, height: 800 });
  await page.goto('/tests/browser/fixtures/');
  await page.evaluate((opts) => {
    const t = (window as any).__codelabTest;
    t.unmount();
    t.mount(opts);
  }, GUIDED_MULTI_LANG_OPTIONS);

  const trigger = page.locator('#cl-drawer-overflow-btn');
  const menu = page.locator('#cl-drawer-overflow-menu');

  await expect(trigger).toBeVisible();
  await expect(menu).toHaveAttribute('role', 'menu');
  await expect(menu).toHaveAttribute('aria-label', 'More Panel Views');

  // Open via keyboard Enter on trigger -> focuses first enabled item
  await trigger.focus();
  await page.keyboard.press('Enter');
  await expect(menu).toBeVisible();
  await expect(trigger).toHaveAttribute('aria-expanded', 'true');

  const items = menu.locator('[role="menuitemradio"], [role="menuitem"]');
  const count = await items.count();
  expect(count).toBeGreaterThanOrEqual(2);
  await expect(items.nth(0)).toBeFocused();
  await expect(items.nth(0)).toHaveAttribute('tabindex', '0');

  // ArrowDown, End, ArrowDown (wrap to first), ArrowUp (wrap to last), Home
  await page.keyboard.press('ArrowDown');
  await expect(items.nth(1)).toBeFocused();
  await page.keyboard.press('End');
  await expect(items.nth(count - 1)).toBeFocused();
  await page.keyboard.press('ArrowDown');
  await expect(items.nth(0)).toBeFocused();
  await page.keyboard.press('ArrowUp');
  await expect(items.nth(count - 1)).toBeFocused();
  await page.keyboard.press('Home');
  await expect(items.nth(0)).toBeFocused();

  // Escape closes menu and restores focus to trigger
  await page.keyboard.press('Escape');
  await expect(menu).toBeHidden();
  await expect(trigger).toHaveAttribute('aria-expanded', 'false');
  await expect(trigger).toBeFocused();

  // Open via ArrowDown on trigger and activate an item with Enter -> closes & restores focus to trigger
  await page.keyboard.press('ArrowDown');
  await expect(menu).toBeVisible();
  await expect(items.nth(0)).toBeFocused();
  await page.keyboard.press('Enter');
  await expect(menu).toBeHidden();
  await expect(trigger).toBeFocused();
});

test('toolbar overflow menu (#cl-toolbar-overflow-menu) exposes valid ARIA menu children, accessible name, and full keyboard navigation', async ({
  page
}) => {
  await page.setViewportSize({ width: 390, height: 844 });
  await page.goto('/tests/browser/fixtures/');
  await page.evaluate((opts) => {
    const t = (window as any).__codelabTest;
    t.unmount();
    t.mount(opts);
  }, GUIDED_MULTI_LANG_OPTIONS);

  const trigger = page.locator('#cl-toolbar-overflow-btn');
  const menu = page.locator('#cl-toolbar-overflow-menu');

  await expect(trigger).toBeVisible();
  await expect(menu).toHaveAttribute('role', 'menu');
  await expect(menu).toHaveAttribute('aria-label', 'More Actions');

  // Open via Space key on trigger
  await trigger.focus();
  await page.keyboard.press('Space');
  await expect(menu).toBeVisible();
  await expect(trigger).toHaveAttribute('aria-expanded', 'true');

  // Verify every direct child of role="menu" is a valid ARIA menu child role
  const invalidDirectChildren = await page.evaluate(() => {
    const m = document.querySelector('#cl-toolbar-overflow-menu');
    if (!m) return ['missing'];
    const allowed = new Set([
      'menuitem',
      'menuitemradio',
      'menuitemcheckbox',
      'group',
      'separator',
      'presentation',
      'none'
    ]);
    return Array.from(m.children)
      .filter((el) => !allowed.has(el.getAttribute('role') || ''))
      .map((el) => `${el.tagName}:${el.className}:${el.getAttribute('role')}`);
  });
  expect(invalidDirectChildren).toEqual([]);

  // Verify language buttons inside overflow menu are role="menuitemradio" with aria-checked
  const langItems = menu.locator('[data-cl-lang]');
  const langCount = await langItems.count();
  expect(langCount).toBeGreaterThanOrEqual(2);
  for (let i = 0; i < langCount; i++) {
    await expect(langItems.nth(i)).toHaveAttribute('role', 'menuitemradio');
    await expect(langItems.nth(i)).toHaveAttribute('aria-checked', /true|false/);
  }

  // Verify focus transfer and ArrowDown/ArrowUp/Home/End navigation
  const allItems = menu.locator('[role="menuitem"], [role="menuitemradio"]');
  const itemCount = await allItems.count();
  expect(itemCount).toBeGreaterThanOrEqual(4);
  await expect(allItems.nth(0)).toBeFocused();

  await page.keyboard.press('ArrowDown');
  await expect(allItems.nth(1)).toBeFocused();
  await page.keyboard.press('End');
  await expect(allItems.nth(itemCount - 1)).toBeFocused();
  await page.keyboard.press('Home');
  await expect(allItems.nth(0)).toBeFocused();

  // Escape closes and restores focus to trigger
  await page.keyboard.press('Escape');
  await expect(menu).toBeHidden();
  await expect(trigger).toBeFocused();

  // Activate an item (Sandbox mode) via keyboard -> closes and restores focus to trigger
  await page.keyboard.press('ArrowDown');
  await expect(menu).toBeVisible();
  await page.keyboard.press('ArrowDown');
  await expect(menu.locator('[data-cl-mode="sandbox"]')).toBeFocused();
  await page.keyboard.press('Enter');
  await expect(menu).toBeHidden();
  await expect(trigger).toBeFocused();
});

test('mobile drawers trap focus, mark background inert, restore focus on close, and release inert on resize to desktop', async ({
  page
}) => {
  await page.setViewportSize({ width: 390, height: 844 });
  await page.goto('/tests/browser/fixtures/');
  await page.evaluate((opts) => {
    const t = (window as any).__codelabTest;
    t.unmount();
    t.mount(opts);
  }, GUIDED_MULTI_LANG_OPTIONS);

  const explorerBtn = page.locator('#cl-activitybar [data-cl-activity="explorer"]');
  const guideBtn = page.locator('#cl-toggle-guide-btn');
  const sidebar = page.locator('#cl-sidebar');
  const guide = page.locator('#cl-guide-pane');
  const mainArea = page.locator('.codelab-main');
  const statusbar = page.locator('#cl-statusbar');

  // 1. Open Primary Side Bar on mobile -> focus moves inside drawer, background becomes inert
  await explorerBtn.focus();
  await page.keyboard.press('Enter');
  await expect(sidebar).toBeVisible();

  const focusInsideSidebar = await page.evaluate(() =>
    Boolean(document.activeElement?.closest('#cl-sidebar'))
  );
  expect(focusInsideSidebar).toBe(true);
  await expect(mainArea).toHaveAttribute('inert', '');
  await expect(statusbar).toHaveAttribute('inert', '');

  // Shift+Tab from first focusable wraps inside #cl-sidebar (never escapes to background)
  await page.keyboard.press('Shift+Tab');
  const stillInsideSidebarAfterShiftTab = await page.evaluate(() =>
    Boolean(document.activeElement?.closest('#cl-sidebar'))
  );
  expect(stillInsideSidebarAfterShiftTab).toBe(true);

  // Escape closes drawer, clears inert, and restores focus to explorerBtn
  await page.keyboard.press('Escape');
  await expect(sidebar).toBeHidden();
  await expect(mainArea).not.toHaveAttribute('inert', '');
  await expect(statusbar).not.toHaveAttribute('inert', '');
  await expect(explorerBtn).toBeFocused();

  // 2. Open Guide drawer -> close via close button -> restores focus to guideBtn
  await guideBtn.focus();
  await page.keyboard.press('Enter');
  await expect(guide).toBeVisible();
  const focusInsideGuide = await page.evaluate(() =>
    Boolean(document.activeElement?.closest('#cl-guide-pane'))
  );
  expect(focusInsideGuide).toBe(true);
  await expect(mainArea).toHaveAttribute('inert', '');

  await page.locator('#cl-guide-pane .codelab-guide__collapse-btn').click();
  await expect(guide).toBeHidden();
  await expect(mainArea).not.toHaveAttribute('inert', '');
  await expect(guideBtn).toBeFocused();

  // 3. Re-open Guide drawer and resize viewport from 390px -> 1280px -> inert cleared immediately
  await guideBtn.click();
  await expect(guide).toBeVisible();
  await expect(mainArea).toHaveAttribute('inert', '');

  await page.setViewportSize({ width: 1280, height: 800 });
  await expect(mainArea).not.toHaveAttribute('inert', '');
  await expect(statusbar).not.toHaveAttribute('inert', '');
});

test('Save Recovery dialog (#cl-save-recovery-popover) moves focus to Retry Save and restores focus to #cl-status-save on Escape', async ({
  page
}) => {
  await page.setViewportSize({ width: 1280, height: 800 });
  await page.goto('/tests/browser/fixtures/');
  await page.evaluate((opts) => {
    const t = (window as any).__codelabTest;
    t.unmount();
    t.mount(opts);
    // Simulate a save failure so #cl-status-save is visible and interactive
    const ide = t.ide;
    ide._reportPersistenceFailure(new Error('QuotaExceededError: simulated storage full'));
  }, GUIDED_MULTI_LANG_OPTIONS);

  const saveBtn = page.locator('#cl-status-save');
  const popover = page.locator('#cl-save-recovery-popover');
  const retryBtn = popover.locator('[data-cl-action="save-recovery-retry"]');

  await expect(saveBtn).toBeVisible();
  await saveBtn.focus();
  await page.keyboard.press('Enter');

  await expect(popover).toBeVisible();
  await expect(popover).toHaveAttribute('role', 'dialog');
  await expect(retryBtn).toBeFocused();

  // Escape dismisses Save Recovery popover and restores focus to #cl-status-save
  await page.keyboard.press('Escape');
  await expect(popover).toHaveCount(0);
  await expect(saveBtn).toHaveAttribute('aria-expanded', 'false');
  await expect(saveBtn).toBeFocused();
});
